defmodule Gobusgo.Transit.SourceNeutralTest do
  # What the application holds and shows names no source, so another source
  # can publish the same records. The tests read the source of every module
  # under lib/. A module outside the OneBusAway integration, or outside the
  # GTFS one, refers to that integration only where the list below allows it,
  # and the list allows nothing the code has stopped using. The modules under
  # lib/gobusgo/transit/ have no exemption and name no source even in prose.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs
  alias Gobusgo.OneBusAway
  alias Gobusgo.Test.ModuleReferences

  # Each integration's namespace, with the directory that holds it.
  @integrations [{OneBusAway, "lib/gobusgo/one_bus_away/"}, {Gtfs, "lib/gobusgo/gtfs/"}]
  @contract "lib/gobusgo/transit/"

  # Each source by the names it goes by, in any case and joined or split. A
  # reference to a source's module spells its name as well.
  @source_name ~r/one[\s_-]?bus[\s_-]?away|gbfs|gtfs|(?<![a-z])oba(?![a-z])/i

  # {file, the modules it may refer to, why}
  @allowed [
    {"lib/gobusgo/application.ex", [OneBusAway.RequestGate, Gtfs.FeedProgress],
     "starts the request gate and what holds the feeds' progress"},
    {"lib/gobusgo/basemap/extract_plan.ex", [OneBusAway.AgencyCoverage],
     "plans the archives from a stored response's coverage"},
    {"lib/gobusgo/basemap/extractor.ex",
     [OneBusAway.AgencyCoverage, OneBusAway.RawAgencyResponse], "reads a stored agency response"},
    {"lib/gobusgo/gbfs/raw_vehicle_status/stored_event.ex", [OneBusAway.StoredEvent],
     "borrows the event of a stored response"},
    {"lib/gobusgo/gbfs/vehicle_status_batch.ex", [OneBusAway.BatchFailure],
     "borrows a processor's failures"},
    {"lib/gobusgo/gbfs/vehicle_status_retention.ex", [OneBusAway.StoredListing],
     "borrows the listing of stored content"},
    {"lib/gobusgo/gbfs/vehicle_types_cycle.ex", [OneBusAway.RouteSchedule],
     "borrows the daily slots"},
    {"lib/gobusgo/pace/seed.ex",
     [
       OneBusAway.RawVehicleResponse,
       OneBusAway.RouteRebuild,
       OneBusAway.RouteScheduleRebuild,
       OneBusAway.VehicleTranslation
     ], "seeds a day from stored responses"},
    {"lib/gobusgo/retention_policy.ex",
     [
       OneBusAway.RawAgencyResponse,
       OneBusAway.RawArrivalResponse,
       OneBusAway.RawRoutePathResponse,
       OneBusAway.RawRouteResponse,
       OneBusAway.RawRouteScheduleResponse,
       OneBusAway.RawVehicleResponse,
       Gtfs.RawFeed
     ], "names where the stored responses are"},
    {"lib/gobusgo/scheduled_sources.ex",
     [
       OneBusAway.RouteRebuild,
       OneBusAway.RouteScheduleRebuild,
       OneBusAway.Sources,
       Gtfs.FeedCycle,
       Gtfs.FeedRebuild,
       Gtfs.Feeds
     ], "plans the sources and the rebuilds"},
    {"lib/gobusgo/start_memory/fixture.ex",
     [
       OneBusAway.RawResponse,
       OneBusAway.RawRoutePathResponse,
       OneBusAway.RawRouteResponse,
       OneBusAway.RawRouteScheduleResponse,
       OneBusAway.RoutePaths,
       OneBusAway.RouteSchedules,
       OneBusAway.Routes
     ], "writes stored responses for a start to read"},
    {"lib/gobusgo_web/components/app_info_panel.ex",
     [OneBusAway.RouteSchedule, OneBusAway.Sources], "states how often the source is asked"},
    {"lib/gobusgo_web/controllers/readiness_controller.ex",
     [OneBusAway.Readiness, Gtfs.Readiness], "answers whether the sources have filled the views"},
    {"lib/gobusgo_web/mcp/stop_holds.ex", [OneBusAway.Sources],
     "holds a stop as long as the source's cadence holds"},
    {"lib/gobusgo_web/mcp/tools/arrivals.ex", [OneBusAway.Sources],
     "waits one interval of the arrival source"}
  ]

  setup_all do
    sources = Map.new(Path.wildcard("lib/**/*.ex"), &{&1, File.read!(&1)})
    %{sources: sources}
  end

  for {namespace, directory} <- @integrations do
    test "a module outside #{directory} refers to it only where the list allows", %{
      sources: sources
    } do
      allowed = Map.new(@allowed, fn {path, modules, _reason} -> {path, modules} end)

      forbidden =
        for {path, source} <- sources,
            not String.starts_with?(path, unquote(directory)),
            module <- ModuleReferences.within(source, unquote(namespace)),
            module not in Map.get(allowed, path, []),
            do: {path, module}

      assert forbidden == []
    end
  end

  test "every module the list allows is one its file refers to", %{sources: sources} do
    stale =
      for {path, modules, _reason} <- @allowed,
          source = Map.get(sources, path, ""),
          referred =
            Enum.flat_map(@integrations, fn {namespace, _directory} ->
              ModuleReferences.within(source, namespace)
            end),
          module <- modules,
          module not in referred,
          do: {path, module}

    assert stale == []
  end

  test "a module of the contract names no source, in code or in prose", %{sources: sources} do
    named =
      for {path, source} <- sources,
          String.starts_with?(path, @contract),
          {line, index} <- source |> String.split("\n") |> Enum.with_index(1),
          line =~ @source_name,
          do: "#{path}:#{index}: #{line}"

    assert named == []
  end

  for name <- [
        "OneBusAway",
        "one_bus_away",
        "One Bus Away",
        "GBFS",
        "Gbfs",
        "GTFS",
        "Gobusgo.Gtfs",
        "raw/gtfs/",
        "OBA",
        "raw/oba/"
      ] do
    test "#{name} names a source" do
      assert "read from #{unquote(name)} here" =~ @source_name
    end
  end

  test "a word that holds the letters of a source's name names none" do
    refute "a global, probable value" =~ @source_name
  end
end
