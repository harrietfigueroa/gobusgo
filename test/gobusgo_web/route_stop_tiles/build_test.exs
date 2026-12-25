defmodule GobusgoWeb.RouteStopTiles.BuildTest do
  # Runs builds over literal content with a stand-in for tippecanoe: a shell
  # script that writes an archive whose tile data is its two input files, one
  # after the other. The tile data the local writer stores in the test's
  # directory is therefore the features the build handed tippecanoe, and each
  # test reads what was stored and which archive the process holds as current.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Test.TileArchive
  alias GobusgoWeb.RouteStopTiles
  alias GobusgoWeb.RouteStopTiles.ArchiveProviders
  alias GobusgoWeb.RouteStopTiles.Build

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @onebusaway TransitProviders.entry("onebusaway")
  @fairfax TransitProviders.entry("fairfax")
  @built_at ~U[2026-10-14 15:30:00.000000Z]
  @line %{
    id: "1_100",
    color: "#ff0000",
    short_name: "10",
    long_name: nil,
    agency_name: "Metro",
    polylines: ["_p~iF~ps|U_ulLnnqC"]
  }
  @marker %{
    id: "1_500",
    lat: 47.6,
    lon: -122.3,
    name: "Pine St",
    code: nil,
    direction: "N",
    routes: ["10"],
    route_chips: [%{name: "10", color: "#FDB71A"}],
    agencies: ["Metro"]
  }
  @content %{
    lines: [@line],
    stops: [%{marker: @marker, route_ids: ["1_100"]}]
  }
  @later DateTime.add(@built_at, 60)

  setup %{tmp_dir: tmp_dir} do
    executable = TileArchive.write_stand_in(tmp_dir)

    server =
      start_supervised!(
        {RouteStopTiles,
         name: :"tiles_#{System.unique_integer([:positive])}",
         provider_ids: ["onebusaway"],
         read_options: read_options(tmp_dir)}
      )

    %{executable: executable, server: server}
  end

  defp read_options(tmp_dir),
    do: [backend: Gobusgo.Reader.LocalFile, base_dir: Path.join(tmp_dir, "data")]

  defp run(%{tmp_dir: tmp_dir, executable: executable, server: server}, content, overrides \\ []) do
    [
      server: server,
      providers: [@onebusaway],
      executable: executable,
      now: fn -> @built_at end,
      gather: fn -> content end,
      write_options: [backend: Gobusgo.Writer.LocalFile, base_dir: Path.join(tmp_dir, "data")]
    ]
    |> Keyword.merge(overrides)
    |> Build.run()
  end

  defp stored(%{tmp_dir: tmp_dir}, destination) do
    tmp_dir |> Path.join("data") |> Path.join(destination) |> File.read!()
  end

  defp built_at(destination) do
    {:ok, built_at} = RouteStopTiles.built_at(destination)
    built_at
  end

  test "stores the archive of the lines and stops at the destination of its build", context do
    assert {:ok, %{destination: destination, route_count: 1, stop_count: 1}} =
             run(context, @content)

    assert built_at(destination) == @built_at

    features =
      context
      |> stored(destination)
      |> TileArchive.tile_data()
      |> String.split("\n", trim: true)
      |> Enum.map(&JSON.decode!/1)

    assert Enum.map(features, & &1["geometry"]["type"]) == ["MultiLineString", "Point"]
  end

  test "stores the archive for a reader to keep for a year as immutable", context do
    bucket = Gobusgo.Test.FakeS3.start()
    write_options = [backend: Gobusgo.Writer.S3] ++ Gobusgo.Test.FakeS3.options(bucket)

    {:ok, %{destination: destination}} =
      run(context, @content, write_options: write_options)

    assert Gobusgo.Test.FakeS3.cache_control(bucket, destination) ==
             "public, max-age=31536000, immutable"
  end

  test "makes the archive it stores the current one", context do
    {:ok, %{destination: destination}} = run(context, @content)

    assert RouteStopTiles.current_destination(context.server) == destination
  end

  test "names the providers it was built from in the archive's metadata", context do
    {:ok, %{destination: destination}} =
      run(context, @content, providers: [@onebusaway, @fairfax])

    assert ArchiveProviders.ids(stored(context, destination)) == {:ok, ["onebusaway", "fairfax"]}
  end

  for {name, providers} <- [
        {"a provider is added", [@onebusaway, @fairfax]},
        {"a provider's terms change",
         [
           put_in(@onebusaway.links.usage_agreement, %{
             name: "New terms",
             url: "https://terms.example.test"
           })
         ]}
      ] do
    test "builds the same features again when #{name}", context do
      {:ok, _build} = run(context, @content)
      providers = unquote(Macro.escape(providers))

      assert {:ok, %{destination: destination}} =
               run(context, @content, providers: providers, now: fn -> @later end)

      assert built_at(destination) == @later
    end
  end

  test "stores no archive whose metadata does not name the providers", context do
    nameless = Path.join(context.tmp_dir, "nameless.pmtiles")
    File.write!(nameless, TileArchive.bytes(%{"description" => "archive.pmtiles"}))

    File.write!(context.executable, """
    #!/bin/sh
    cp "#{nameless}" "${1#--output=}"
    """)

    assert run(context, @content) == {:error, :providers_not_named}
    assert RouteStopTiles.current_destination(context.server) == nil
  end

  test "raises for features of no provider", context do
    assert_raise AssertionError, fn -> run(context, @content, providers: []) end
  end

  test "builds nothing for the content of the current archive", context do
    {:ok, _build} = run(context, @content)

    assert run(context, @content, now: fn -> @later end) == {:ok, :unchanged}
  end

  test "builds nothing for the content of a current archive younger than its renewal age",
       context do
    {:ok, _build} = run(context, @content)
    renewal_at = DateTime.add(@built_at, Build.renewal_age_seconds())

    assert run(context, @content, now: fn -> DateTime.add(renewal_at, -1) end) ==
             {:ok, :unchanged}
  end

  test "builds again for the content of a current archive at its renewal age", context do
    {:ok, _build} = run(context, @content)
    renewal_at = DateTime.add(@built_at, Build.renewal_age_seconds())

    assert {:ok, %{destination: destination}} =
             run(context, @content, now: fn -> renewal_at end)

    assert built_at(destination) == renewal_at
  end

  test "builds nothing after a start for the content of the archive it discovers", context do
    {:ok, _build} = run(context, @content)

    restarted =
      start_supervised!(
        {RouteStopTiles,
         name: :restarted_tiles,
         provider_ids: ["onebusaway"],
         read_options: read_options(context.tmp_dir)},
        id: :restarted_tiles
      )

    assert run(%{context | server: restarted}, @content, now: fn -> @later end) ==
             {:ok, :unchanged}
  end

  test "renews the current archive at least a day before retention can delete it" do
    retention_seconds = Gobusgo.RetentionPolicy.route_stop_tiles_day_count() * 86_400

    assert Build.renewal_age_seconds() <= retention_seconds - 86_400
  end

  for {name, change} <- [
        {"a line's path",
         quote(do: put_in(@content, [:lines], [%{@line | polylines: ["_p~iF~ps|U_ulLnnqD"]}]))},
        {"a route's name", quote(do: put_in(@content, [:lines], [%{@line | short_name: "11"}]))},
        {"a route's agency name",
         quote(do: put_in(@content, [:lines], [%{@line | agency_name: "King County Metro"}]))},
        {"a stop's name",
         quote(
           do:
             put_in(@content, [:stops], [
               %{marker: %{@marker | name: "Pike St"}, route_ids: ["1_100"]}
             ])
         )},
        {"a stop's routes",
         quote(
           do: put_in(@content, [:stops], [%{marker: @marker, route_ids: ["1_100", "1_200"]}])
         )}
      ] do
    test "builds again when #{name} changes", context do
      {:ok, _build} = run(context, @content)

      assert {:ok, %{destination: destination}} =
               run(context, unquote(change), now: fn -> @later end)

      assert built_at(destination) == @later
    end
  end

  test "builds nothing while the views hold no line", context do
    assert run(context, %{lines: [], stops: []}) == {:ok, :empty}
    assert RouteStopTiles.current_destination(context.server) == nil
  end

  test "leaves out and counts a route whose polyline does not decode", context do
    content = %{@content | lines: [%{@line | polylines: ["_p~iF~ps|U_ulL"]}]}

    assert {:ok, %{route_count: 0, route_skipped_count: 1}} = run(context, content)
  end

  test "keeps the current archive when tippecanoe fails", context do
    {:ok, %{destination: destination}} = run(context, @content)
    File.write!(context.executable, "#!/bin/sh\necho broken\nexit 2\n")
    content = put_in(@content, [:lines], [%{@line | short_name: "11"}])

    assert run(context, content, now: fn -> @later end) ==
             {:error, {:tippecanoe, {:exit_status, 2, "broken\n"}}}

    assert RouteStopTiles.current_destination(context.server) == destination
  end

  test "returns :executable_missing when tippecanoe is not installed", context do
    assert run(context, @content, executable: nil) == {:error, :executable_missing}
  end

  test "leaves no working directory behind", context do
    before = Path.wildcard(Path.join(System.tmp_dir!(), "gobusgo-route-stop-tiles-*"))
    {:ok, _build} = run(context, @content)

    assert Path.wildcard(Path.join(System.tmp_dir!(), "gobusgo-route-stop-tiles-*")) -- before ==
             []
  end

  test "a process started over stored archives holds the newest", context do
    {:ok, _build} = run(context, @content)
    content = put_in(@content, [:lines], [%{@line | short_name: "11"}])

    {:ok, %{destination: newest}} =
      run(context, content, now: fn -> DateTime.add(@built_at, 86_400) end)

    restarted =
      start_supervised!(
        {RouteStopTiles,
         name: :restarted,
         provider_ids: ["onebusaway"],
         read_options: read_options(context.tmp_dir)},
        id: :restarted
      )

    assert RouteStopTiles.current_destination(restarted) == newest
  end
end
