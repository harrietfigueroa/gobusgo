defmodule GobusgoWeb.RouteStopTiles.ArchiveProvidersTest do
  # Reads the providers out of the bytes of archives with a metadata each
  # case chooses, and out of bytes that are no archive.
  use ExUnit.Case, async: true

  alias Gobusgo.Test.TileArchive
  alias GobusgoWeb.RouteStopTiles.ArchiveProviders

  @provider %{
    "id" => "fairfax",
    "name" => ~S(A "quoted" © name \ back),
    "credit" => nil,
    "terms" => nil
  }

  defp described(description), do: TileArchive.bytes(%{"description" => description})

  test "reads back the identifiers of the providers a description names, in order" do
    providers = [@provider, %{@provider | "id" => "art"}]

    assert ArchiveProviders.ids(described(ArchiveProviders.description(providers))) ==
             {:ok, ["fairfax", "art"]}
  end

  test "describes the same providers with the same text" do
    reordered = @provider |> Enum.reverse() |> Map.new()

    assert ArchiveProviders.description([@provider]) == ArchiveProviders.description([reordered])
  end

  for {name, metadata} <- [
        {"no description", %{}},
        {"the name of its output file", %{"description" => "/tmp/work/archive.pmtiles"}},
        {"JSON with no providers", %{"description" => "{}"}}
      ] do
    test "names none for an archive described by #{name}" do
      assert ArchiveProviders.ids(TileArchive.bytes(unquote(Macro.escape(metadata)))) ==
               :none_named
    end
  end

  for {name, description} <- [
        {"an empty list", ~s({"providers":[]})},
        {"a provider with no identifier", ~s({"providers":[{"id":"art"},{"name":"Art"}]})},
        {"no list", ~s({"providers":"art"})}
      ] do
    test "refuses providers that are #{name}" do
      assert ArchiveProviders.ids(described(unquote(description))) == {:error, :archive_corrupt}
    end
  end

  test "refuses bytes that are no archive" do
    assert ArchiveProviders.ids("archive") == {:error, :archive_corrupt}
  end

  test "refuses an archive cut short inside its metadata" do
    archive = described(ArchiveProviders.description([@provider]))
    cut = binary_part(archive, 0, byte_size(archive) - 1)

    assert ArchiveProviders.ids(cut) == {:error, :archive_corrupt}
  end
end
