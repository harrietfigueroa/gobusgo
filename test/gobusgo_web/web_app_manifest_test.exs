defmodule GobusgoWeb.WebAppManifestTest do
  # Writes the web app manifest for each region, a pure function of the
  # region, and compares it with Puget Sound's manifest as it was checked in
  # under priv/static, kept as test/fixtures/web_app/puget_sound.webmanifest:
  # Puget Sound's is that file byte for byte, and every region's differs
  # from it in the description alone.
  use ExUnit.Case, async: true

  alias Gobusgo.Region
  alias GobusgoWeb.WebAppManifest

  @puget_sound_path Path.expand("../fixtures/web_app/puget_sound.webmanifest", __DIR__)

  defp checked_in, do: @puget_sound_path |> File.read!() |> JSON.decode!()

  test "writes Puget Sound's manifest byte for byte as the file it was checked in as" do
    assert WebAppManifest.content(Region.definition(:puget_sound)) ==
             File.read!(@puget_sound_path)
  end

  for {region_name, description} <- [
        puget_sound:
          "Puget Sound buses, trains, and ferries on a map, with arrivals at each stop.",
        washington_dc: "Washington DC buses and trains on a map, with arrivals at each stop."
      ] do
    test "describes the #{region_name} region's modes" do
      content = WebAppManifest.content(Region.definition(unquote(region_name)))

      assert %{"description" => unquote(description)} = JSON.decode!(content)
    end
  end

  for region_name <- Region.names() do
    test "writes the #{region_name} region's manifest with every field but the description as checked in" do
      manifest =
        unquote(region_name) |> Region.definition() |> WebAppManifest.content() |> JSON.decode!()

      assert Map.delete(manifest, "description") == Map.delete(checked_in(), "description")
    end
  end
end
