defmodule Gobusgo.Test.ZipFixture do
  @moduledoc """
  Builds zip archives by hand, the broken ones included: each field of a
  member can be given another value than its content has. Everything here is
  pure.
  """

  @deflated 8
  @raw_window_bits -15
  @memory_level 8

  @doc """
  Returns an archive of `members`, each a `{name, content}` or a map with
  `:name` and `:content` and any of `:method` (0 or 8, deflated without it),
  `:flags`, `:crc32`, `:byte_count` (the size stated), `:data` (the bytes
  stored in place of the encoded content), and `:local_name` (the name in
  the header before the data).

  `overrides` replaces fields of the record that ends the archive:
  `:member_count`, `:disk`, `:directory_byte_count`, `:directory_offset`,
  and `:comment`.
  """
  @spec archive([{String.t(), binary()} | map()], map()) :: binary()
  def archive(members, overrides \\ %{}) do
    {data, directory} =
      members
      |> Enum.map(&member/1)
      |> Enum.reduce({"", ""}, fn member, {data, directory} ->
        {data <> local_header(member) <> member.data,
         directory <> directory_entry(member, byte_size(data))}
      end)

    data <> directory <> end_record(members, data, directory, overrides)
  end

  defp member({name, content}), do: member(%{name: name, content: content})

  defp member(%{name: name, content: content} = given) do
    method = Map.get(given, :method, @deflated)

    Map.merge(
      %{
        method: method,
        flags: 0,
        crc32: :erlang.crc32(content),
        byte_count: byte_size(content),
        data: if(method == @deflated, do: deflate(content), else: content),
        local_name: name
      },
      given
    )
  end

  @doc "The content as raw deflate data."
  @spec deflate(iodata()) :: binary()
  def deflate(content) do
    stream = :zlib.open()

    :ok =
      :zlib.deflateInit(
        stream,
        :default,
        :deflated,
        @raw_window_bits,
        @memory_level,
        :default
      )

    deflated = :zlib.deflate(stream, content, :finish)
    :zlib.close(stream)
    IO.iodata_to_binary(deflated)
  end

  defp local_header(member) do
    <<"PK\x03\x04", 20::16-little, member.flags::16-little, member.method::16-little, 0::32,
      member.crc32::32-little, byte_size(member.data)::32-little, member.byte_count::32-little,
      byte_size(member.local_name)::16-little, 0::16, member.local_name::binary>>
  end

  defp directory_entry(member, offset) do
    <<"PK\x01\x02", 20::16-little, 20::16-little, member.flags::16-little,
      member.method::16-little, 0::32, member.crc32::32-little, byte_size(member.data)::32-little,
      member.byte_count::32-little, byte_size(member.name)::16-little, 0::16, 0::16, 0::16, 0::48,
      offset::32-little, member.name::binary>>
  end

  defp end_record(members, data, directory, overrides) do
    disk = Map.get(overrides, :disk, 0)
    member_count = Map.get(overrides, :member_count, length(members))
    byte_count = Map.get(overrides, :directory_byte_count, byte_size(directory))
    offset = Map.get(overrides, :directory_offset, byte_size(data))
    comment = Map.get(overrides, :comment, "")

    <<"PK\x05\x06", disk::16-little, disk::16-little, member_count::16-little,
      member_count::16-little, byte_count::32-little, offset::32-little,
      byte_size(comment)::16-little, comment::binary>>
  end
end
