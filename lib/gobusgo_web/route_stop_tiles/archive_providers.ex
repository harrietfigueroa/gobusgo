defmodule GobusgoWeb.RouteStopTiles.ArchiveProviders do
  # The PMTiles header: seven bytes of magic, the version, eight 64-bit
  # little-endian offsets and lengths, of which the third and the fourth are
  # the metadata's, three 64-bit tile counts, and the clustered flag, after
  # which comes the compression of the metadata, 2 for gzip.
  # https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md — checked 2026-12-25
  @magic "PMTiles"
  @version 3
  @root_directory_fields_bytes 2 * 8
  @fields_to_compression_bytes 4 * 8 + 3 * 8 + 1
  @gzip 2

  @moduledoc """
  The providers an archive was built from, as its metadata names them.

  tippecanoe writes no metadata key of the caller's own, so the
  `description` of the archive's metadata holds them, as the text of a JSON
  object with one key, `"providers"`, the list of
  `t:Gobusgo.Credits.FileProvider.t/0`. Everything here is pure.
  """

  alias Gobusgo.CanonicalJson
  alias Gobusgo.Compression
  alias Gobusgo.Credits.FileProvider

  @doc "The description of an archive built from the data of `providers`."
  @spec description([FileProvider.t(), ...]) :: String.t()
  def description([_provider | _rest] = providers),
    do: CanonicalJson.encode(%{"providers" => providers})

  @doc """
  The identifiers of the providers the metadata of `archive` names, in its
  order; `:none_named` for an archive whose description is not one
  `description/1` writes, such as tippecanoe's own default, the name of its
  output file; or `{:error, :archive_corrupt}` for bytes that are no
  PMTiles archive or a list of providers that is not whole.
  """
  @spec ids(binary()) :: {:ok, [String.t(), ...]} | :none_named | {:error, :archive_corrupt}
  def ids(archive) when is_binary(archive) do
    with {:ok, stream} <- metadata_stream(archive),
         {:ok, text} <- Compression.decompress(stream, Compression.content_bytes_max()),
         {:ok, %{} = metadata} <- JSON.decode(text) do
      described_ids(metadata["description"])
    else
      _not_an_archive -> {:error, :archive_corrupt}
    end
  end

  defp metadata_stream(
         <<@magic, @version, _root_directory::binary-size(@root_directory_fields_bytes),
           offset::64-little, length::64-little,
           _fields::binary-size(@fields_to_compression_bytes), @gzip, _rest::binary>> = archive
       )
       when offset + length <= byte_size(archive), do: {:ok, binary_part(archive, offset, length)}

  defp metadata_stream(_archive), do: :error

  defp described_ids(description) when is_binary(description) do
    case JSON.decode(description) do
      {:ok, %{"providers" => providers}} -> provider_ids(providers)
      _other_text -> :none_named
    end
  end

  defp described_ids(_absent), do: :none_named

  defp provider_ids([_provider | _rest] = providers) do
    ids = for %{"id" => id} when is_binary(id) <- providers, do: id
    if length(ids) == length(providers), do: {:ok, ids}, else: {:error, :archive_corrupt}
  end

  defp provider_ids(_not_a_list), do: {:error, :archive_corrupt}
end
