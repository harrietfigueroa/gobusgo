defmodule Gobusgo.Gtfs.ZipReader do
  @read_bytes 64 * 1024
  @directory_bytes_max 1024 * 1024

  @moduledoc """
  Expands the members a caller names out of a zip archive nobody has vouched
  for, from a file or from memory, into files of a directory it is given.

  The names, the count of members, and the sizes the archive states are
  checked before anything is expanded (`Gobusgo.Gtfs.ZipDirectory`). An
  archive can state any size, so the bytes are counted as they are inflated
  and a member is refused at the first piece past the size it states: what is
  written stays within the bounds the stated sizes were held to. A member
  whose bytes come to another count or checksum than stated is refused as
  well.

  A file is named by the caller's own text and never by the archive's. A
  refused archive leaves the files it had already filled, which the caller
  removes with the directory.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Gtfs.ZipDirectory

  # A window of 2^15 bytes, negative for deflate data without a header, as a
  # zip member holds it.
  # https://zlib.net/manual.html (inflateInit2) — checked 2026-12-27
  @raw_window_bits -15

  @type archive :: {:file, Path.t()} | {:memory, binary()}

  @type request :: %{
          archive: archive(),
          names: [String.t()],
          bounds: ZipDirectory.bounds(),
          directory: Path.t()
        }

  @typedoc """
    * `{:corrupt_member, name}` — the member's bytes are cut short, do not
      inflate, or are not those the directory describes.
    * `{:understated_member, name}` — the member expands past the size the
      archive states for it.
    * `{:unreadable_archive, reason}` — the file system did not give the
      archive's bytes.
    * `{:unwritable_file, reason}` — the file system did not take a member's.
  """
  @type error ::
          ZipDirectory.error()
          | {:corrupt_member, String.t()}
          | {:understated_member, String.t()}
          | {:unreadable_archive, atom()}
          | {:unwritable_file, atom()}

  @doc """
  Expands the members `names` lists into `directory`, which exists and holds
  none of them, and returns the path of each by its name. A name the archive
  lacks has no path.
  """
  @spec expand(request()) :: {:ok, %{String.t() => Path.t()}} | {:error, error()}
  def expand(%{archive: archive, names: names, bounds: bounds, directory: directory}) do
    Assert.condition(Enum.all?(names, &(Path.basename(&1) == &1)), "a wanted name is a file name")

    with_source(archive, fn source ->
      with {:ok, members} <- members(source, bounds.member_count_max),
           {:ok, wanted} <- ZipDirectory.select(members, %{names: names, bounds: bounds}) do
        expand_members(source, wanted, directory)
      end
    end)
  end

  defp with_source({:memory, content}, fun) when is_binary(content) do
    fun.(%{content: content, byte_count: byte_size(content)})
  end

  defp with_source({:file, path}, fun) do
    with {:ok, device} <- unreadable(:file.open(path, [:read, :raw, :binary])) do
      try do
        with {:ok, byte_count} <- unreadable(:file.position(device, :eof)) do
          fun.(%{device: device, byte_count: byte_count})
        end
      after
        :file.close(device)
      end
    end
  end

  defp unreadable({:ok, _value} = result), do: result
  defp unreadable({:error, reason}), do: {:error, {:unreadable_archive, reason}}

  # Returns `:short` where the archive ends before the bytes asked for.
  defp read(%{byte_count: byte_count}, offset, length) when offset + length > byte_count do
    :short
  end

  defp read(_source, _offset, 0), do: {:ok, ""}

  defp read(%{content: content}, offset, length) do
    {:ok, binary_part(content, offset, length)}
  end

  defp read(%{device: device}, offset, length) do
    case :file.pread(device, offset, length) do
      {:ok, bytes} when byte_size(bytes) == length -> {:ok, bytes}
      {:ok, _fewer_bytes} -> :short
      :eof -> :short
      {:error, reason} -> {:error, {:unreadable_archive, reason}}
    end
  end

  defp members(source, member_count_max) do
    tail_bytes = min(source.byte_count, ZipDirectory.tail_bytes_max())

    with {:ok, tail} <- read(source, source.byte_count - tail_bytes, tail_bytes),
         {:ok, location} <- ZipDirectory.locate(tail, source.byte_count),
         :ok <- check_location(location, member_count_max),
         {:ok, directory} <- read(source, location.offset, location.byte_count) do
      ZipDirectory.members(directory, location.member_count)
    else
      :short -> {:error, :corrupt_directory}
      {:error, _reason} = error -> error
    end
  end

  defp check_location(%{member_count: member_count, byte_count: byte_count}, member_count_max) do
    cond do
      member_count > member_count_max -> {:error, {:too_many_members, member_count}}
      byte_count > @directory_bytes_max -> {:error, :corrupt_directory}
      true -> :ok
    end
  end

  defp expand_members(source, members, directory) do
    Enum.reduce_while(members, {:ok, %{}}, fn %{name: name} = member, {:ok, paths} ->
      path = Path.join(directory, name)

      case expand_member(source, member, path) do
        :ok -> {:cont, {:ok, Map.put(paths, name, path)}}
        :corrupt -> {:halt, {:error, {:corrupt_member, name}}}
        :understated -> {:halt, {:error, {:understated_member, name}}}
        {:error, _reason} = error -> {:halt, error}
      end
    end)
  end

  defp expand_member(source, member, path) do
    with {:ok, header} <-
           read(source, member.header_offset, ZipDirectory.header_byte_count(member)),
         {:ok, data_offset} <- ZipDirectory.data_offset(header, member),
         {:ok, file} <- open_output(path) do
      data = %{source: source, offset: data_offset, bytes_left: member.compressed_byte_count}
      output = %{file: file, byte_count: 0, byte_count_max: member.byte_count, crc32: 0}

      try do
        member.method |> copy(data, output) |> check_output(member)
      after
        :file.close(file)
      end
    else
      :short -> :corrupt
      :error -> :corrupt
      {:error, _reason} = error -> error
    end
  end

  defp open_output(path) do
    case :file.open(path, [:write, :exclusive, :raw, :binary]) do
      {:ok, file} -> {:ok, file}
      {:error, reason} -> {:error, {:unwritable_file, reason}}
    end
  end

  defp check_output({:ok, output}, member) do
    if output.byte_count == member.byte_count and output.crc32 == member.crc32 do
      :ok
    else
      :corrupt
    end
  end

  defp check_output(:short, _member), do: :corrupt
  defp check_output(refused, _member), do: refused

  defp copy(:stored, data, output), do: copy_data(data, output, &write/2)

  defp copy(:deflated, data, output) do
    stream = :zlib.open()

    try do
      # `:error` has data after the end of the stream raise.
      # https://www.erlang.org/doc/apps/erts/zlib.html#inflateInit/3 — checked 2026-12-27
      :ok = :zlib.inflateInit(stream, @raw_window_bits, :error)

      # A step without output takes at least a byte of the piece.
      inflate = fn bytes, output ->
        step = :zlib.safeInflate(stream, bytes)
        inflate(stream, step, %{output: output, empty_steps_left: byte_size(bytes)})
      end

      with {:ok, output} <- copy_data(data, output, inflate) do
        # Raises `:data_error` when the stream has not ended.
        :ok = :zlib.inflateEnd(stream)
        {:ok, output}
      end
    rescue
      # zlib raises `:data_error` for data that does not inflate; any other
      # error is not this input's.
      error in ErlangError ->
        case error.original do
          :data_error -> :corrupt
          _other -> reraise error, __STACKTRACE__
        end
    after
      :zlib.close(stream)
    end
  end

  defp copy_data(%{bytes_left: 0}, output, _put), do: {:ok, output}

  defp copy_data(%{source: source, offset: offset, bytes_left: bytes_left} = data, output, put) do
    length = min(bytes_left, @read_bytes)

    with {:ok, bytes} <- read(source, offset, length),
         {:ok, output} <- put.(bytes, output) do
      copy_data(%{data | offset: offset + length, bytes_left: bytes_left - length}, output, put)
    end
  end

  # Inflates the rest of one piece of the data. The size stated bounds the
  # steps that yield output. One can yield none and not be the last, since
  # deflate data can hold any number of empty blocks, so those are counted.
  # https://www.rfc-editor.org/rfc/rfc1951#section-3.2.4 — checked 2026-12-28
  defp inflate(stream, {step, bytes}, %{output: output, empty_steps_left: empty_steps_left}) do
    with {:ok, written} <- write(bytes, output) do
      empty? = written.byte_count == output.byte_count
      empty_steps_left = if empty?, do: empty_steps_left - 1, else: empty_steps_left

      cond do
        step == :finished ->
          {:ok, written}

        empty_steps_left < 0 ->
          :corrupt

        true ->
          progress = %{output: written, empty_steps_left: empty_steps_left}
          inflate(stream, :zlib.safeInflate(stream, []), progress)
      end
    end
  end

  defp write(bytes, output) do
    byte_count = output.byte_count + IO.iodata_length(bytes)

    if byte_count <= output.byte_count_max do
      case :file.write(output.file, bytes) do
        :ok ->
          {:ok, %{output | byte_count: byte_count, crc32: :erlang.crc32(output.crc32, bytes)}}

        {:error, reason} ->
          {:error, {:unwritable_file, reason}}
      end
    else
      :understated
    end
  end
end
