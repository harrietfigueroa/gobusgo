defmodule GobusgoWeb.RouteStopTiles.PugetSoundTest do
  # Pins the features the route and stop tile build hands tippecanoe: fixed
  # stored responses go through the processors into the global views, a build
  # runs with a stand-in that stores its two inputs, routes and then stops,
  # as the archive, and the lines are compared byte for byte with a file under
  # test/fixtures/puget_sound/expected/. The views are global state, hence the
  # non-async case.
  #
  # `mix test --only write_expected` writes the file from what the build hands
  # over now; read its diff before committing it.
  use ExUnit.Case, async: false

  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Test.PugetSound
  alias Gobusgo.Test.TileArchive
  alias GobusgoWeb.RouteStopTiles
  alias GobusgoWeb.RouteStopTiles.Build

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @expected_name "tile_features.geojsonl"

  setup do
    PugetSound.fill_timetable_views()
  end

  test "hands tippecanoe the same features", context do
    assert lines(features(context)) == lines(PugetSound.read_expected(@expected_name))
  end

  @tag :write_expected
  test "writes the expected file", context do
    PugetSound.write_expected(@expected_name, features(context))
  end

  defp lines(text), do: String.split(text, "\n")

  defp features(%{tmp_dir: tmp_dir}) do
    executable = TileArchive.write_stand_in(tmp_dir)
    base_dir = Path.join(tmp_dir, "data")

    server =
      start_supervised!(
        {RouteStopTiles,
         name: __MODULE__.Tiles,
         provider_ids: ["onebusaway"],
         read_options: [backend: Gobusgo.Reader.LocalFile, base_dir: base_dir]}
      )

    {:ok, %{destination: destination}} =
      Build.run(
        server: server,
        providers: [TransitProviders.entry("onebusaway")],
        executable: executable,
        now: &PugetSound.now/0,
        write_options: [backend: Gobusgo.Writer.LocalFile, base_dir: base_dir]
      )

    TileArchive.tile_data(File.read!(Path.join(base_dir, destination)))
  end
end
