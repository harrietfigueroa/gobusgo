defmodule Gobusgo.Gtfs.ZipDirectory do
  @moduledoc """
  Reads the directory of a zip archive, the list at its end of what it
  holds, and decides whether the members a caller wants may be expanded.
  Everything here is pure: a caller hands over the bytes and is told where
  the next ones are.

  Only the plain format is read: one disk, no encryption, members stored or
  deflated, and no ZIP64 field, which an archive needs from 4 GiB or 65,535
  members on.

  https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT — checked 2026-12-27
  """

  import Bitwise

  # Section 4.3.16: the record that ends an archive, 22 bytes and a comment.
  @end_signature "PK\x05\x06"
  @end_record_bytes 22
  @comment_bytes_max 0xFFFF

  # Sections 4.3.12 and 4.3.7.
  @member_signature "PK\x01\x02"
  @local_signature "PK\x03\x04"
  @local_header_bytes 30

  # Section 4.4.1.4: a field of all ones says that its value is in a ZIP64
  # record.
  @zip64_u16 0xFFFF
  @zip64_u32 0xFFFFFFFF

  # Section 4.4.4: bit 0 is encryption and bit 6 strong encryption, bit 5
  # patch data, and bit 13 a masked local header.
  @encrypted_flags 0b0000_0000_0100_0001
  @unsupported_flags 0b0010_0000_0010_0000

  # Section 4.4.5.
  @methods %{0 => :stored, 8 => :deflated}

  @typedoc "Where an archive's directory is, and how many members it lists."
  @type location :: %{
          offset: non_neg_integer(),
          byte_count: non_neg_integer(),
          member_count: non_neg_integer()
        }

  @typedoc """
  A member as the directory describes it: `byte_count` is the size it says
  the member expands to, and `crc32` the checksum of those bytes.
  """
  @type member :: %{
          name: String.t(),
          flags: non_neg_integer(),
          method: :stored | :deflated | {:unknown, non_neg_integer()},
          crc32: non_neg_integer(),
          compressed_byte_count: non_neg_integer(),
          byte_count: non_neg_integer(),
          header_offset: non_neg_integer()
        }

  @type bounds :: %{
          member_count_max: pos_integer(),
          member_bytes_max: pos_integer(),
          archive_bytes_max: pos_integer()
        }

  @typedoc """
    * `:not_an_archive` — no record ends the bytes as a zip archive's does,
      which is also how an archive cut short looks.
    * `:unsupported_archive` — it spans disks or needs ZIP64.
    * `:corrupt_directory` — the directory is not what the record says.
    * `{:too_many_members, count}` — it lists more members than the bound.
    * `:unsafe_member_name` — a member's name is empty, absolute, or leads
      out of the directory it would be expanded in.
    * `:repeated_member_name` — two members have one name.
    * `{:encrypted_member, name}` and `{:unsupported_member, name}` — a
      wanted member is encrypted, or is written in a way not read here.
    * `{:member_too_large, name}` — a wanted member says it expands past the
      bound of one member.
    * `:archive_too_large` — the wanted members say they expand past the
      bound of them all together.
  """
  @type error ::
          :not_an_archive
          | :unsupported_archive
          | :corrupt_directory
          | {:too_many_members, pos_integer()}
          | :unsafe_member_name
          | :repeated_member_name
          | {:encrypted_member, String.t()}
          | {:unsupported_member, String.t()}
          | {:member_too_large, String.t()}
          | :archive_too_large

  @doc "The most bytes at an archive's end that `locate/2` needs."
  @spec tail_bytes_max() :: pos_integer()
  def tail_bytes_max, do: @end_record_bytes + @comment_bytes_max

  @doc """
  Finds the directory from `tail`, the archive's last `tail_bytes_max/0`
  bytes or the whole of a shorter one, and the count of the archive's bytes.
  """
  @spec locate(binary(), non_neg_integer()) :: {:ok, location()} | {:error, error()}
  def locate(tail, archive_byte_count) when is_binary(tail) do
    # A comment can hold the signature as well, so the record is the last
    # one whose comment ends where the archive does.
    record =
      tail
      |> :binary.matches(@end_signature)
      |> Enum.reverse()
      |> Enum.find_value(fn {offset, _length} -> end_record(tail, offset) end)

    case record do
      nil -> {:error, :not_an_archive}
      record -> location(record, archive_byte_count)
    end
  end

  defp end_record(tail, offset) do
    case binary_part(tail, offset, byte_size(tail) - offset) do
      <<@end_signature, disk::16-little, directory_disk::16-little, disk_member_count::16-little,
        member_count::16-little, byte_count::32-little, directory_offset::32-little,
        comment_bytes::16-little, comment::binary>>
      when byte_size(comment) == comment_bytes ->
        %{
          disks: {disk, directory_disk},
          disk_member_count: disk_member_count,
          member_count: member_count,
          byte_count: byte_count,
          offset: directory_offset,
          tail_byte_count: @end_record_bytes + comment_bytes
        }

      _other ->
        nil
    end
  end

  defp location(record, archive_byte_count) do
    record_offset = archive_byte_count - record.tail_byte_count
    in_zip64 = record.member_count == @zip64_u16 or record.offset == @zip64_u32

    cond do
      record.disks != {0, 0} or in_zip64 ->
        {:error, :unsupported_archive}

      record.disk_member_count != record.member_count ->
        {:error, :corrupt_directory}

      record.offset + record.byte_count > record_offset ->
        {:error, :corrupt_directory}

      true ->
        {:ok, Map.take(record, [:offset, :byte_count, :member_count])}
    end
  end

  @doc """
  Reads the members out of `directory`, the bytes `locate/2` placed, which
  hold `member_count` of them and nothing else.
  """
  @spec members(binary(), non_neg_integer()) :: {:ok, [member()]} | {:error, error()}
  def members(directory, member_count) when is_binary(directory) do
    read_members(directory, member_count, [])
  end

  defp read_members("", 0, members), do: {:ok, Enum.reverse(members)}

  defp read_members(
         <<@member_signature, _versions::32, flags::16-little, method::16-little, _modified::32,
           crc32::32-little, compressed_byte_count::32-little, byte_count::32-little,
           name_bytes::16-little, extra_bytes::16-little, comment_bytes::16-little, _disk::16,
           _attributes::48, header_offset::32-little, name::binary-size(name_bytes),
           _extra::binary-size(extra_bytes), _comment::binary-size(comment_bytes), rest::binary>>,
         member_count,
         members
       )
       when member_count > 0 do
    member = %{
      name: name,
      flags: flags,
      method: Map.get(@methods, method, {:unknown, method}),
      crc32: crc32,
      compressed_byte_count: compressed_byte_count,
      byte_count: byte_count,
      header_offset: header_offset
    }

    read_members(rest, member_count - 1, [member | members])
  end

  defp read_members(_directory, _member_count, _members), do: {:error, :corrupt_directory}

  @doc """
  Returns the members `names` lists, in the archive's order, once every name
  in the archive is safe and stands once and each of those members can be
  read and says it fits the bounds. A name the archive lacks is left out.
  """
  @spec select([member()], %{names: [String.t()], bounds: bounds()}) ::
          {:ok, [member()]} | {:error, error()}
  def select(members, %{names: wanted_names, bounds: bounds}) do
    names = Enum.map(members, & &1.name)
    wanted = Enum.filter(members, &(&1.name in wanted_names))

    cond do
      not Enum.all?(names, &safe_name?/1) -> {:error, :unsafe_member_name}
      Enum.uniq(names) != names -> {:error, :repeated_member_name}
      true -> check_wanted(wanted, bounds)
    end
  end

  defp check_wanted(wanted, bounds) do
    refused = Enum.find_value(wanted, &member_error(&1, bounds))
    byte_count = wanted |> Enum.map(& &1.byte_count) |> Enum.sum()

    cond do
      refused != nil -> {:error, refused}
      byte_count > bounds.archive_bytes_max -> {:error, :archive_too_large}
      true -> {:ok, wanted}
    end
  end

  defp member_error(%{name: name} = member, %{member_bytes_max: member_bytes_max}) do
    cond do
      (member.flags &&& @encrypted_flags) != 0 -> {:encrypted_member, name}
      not supported?(member) -> {:unsupported_member, name}
      member.byte_count > member_bytes_max -> {:member_too_large, name}
      true -> nil
    end
  end

  defp supported?(%{method: method, flags: flags} = member) do
    offsets = [member.byte_count, member.compressed_byte_count, member.header_offset]

    method in Map.values(@methods) and (flags &&& @unsupported_flags) == 0 and
      @zip64_u32 not in offsets
  end

  # Windows reads a backslash as a separator and a leading letter and colon
  # as a drive.
  defp safe_name?(name) do
    segments = :binary.split(name, "/", [:global])

    name != "" and hd(segments) != "" and ".." not in segments and
      :binary.match(name, ["\\", "\0", ":"]) == :nomatch
  end

  @doc "How many bytes from a member's `header_offset` on `data_offset/2` needs."
  @spec header_byte_count(member()) :: pos_integer()
  def header_byte_count(%{name: name}), do: @local_header_bytes + byte_size(name)

  @doc """
  Returns where a member's data starts, from `header`, the first
  `header_byte_count/1` bytes of the header that stands before the data. That
  header has to name the member the directory names.
  """
  @spec data_offset(binary(), member()) :: {:ok, non_neg_integer()} | :error
  def data_offset(header, %{name: name, header_offset: header_offset}) do
    name_bytes = byte_size(name)

    case header do
      <<@local_signature, _fields::binary-size(22), ^name_bytes::16-little,
        extra_bytes::16-little, ^name::binary>> ->
        {:ok, header_offset + @local_header_bytes + name_bytes + extra_bytes}

      _other ->
        :error
    end
  end
end
