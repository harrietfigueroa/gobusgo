defmodule GobusgoWeb.TransitQueryTest do
  # Reads the application's global views, which the test fills with
  # Gobusgo.Test.TransitSeeds and restarts around each case, hence the
  # non-async case. Each case states what it seeds and what the query
  # answers; the vehicle page's own tests cover the same computations
  # through the page.
  use ExUnit.Case, async: false

  @moduletag capture_log: true

  alias Gobusgo.Region
  alias Gobusgo.Test.Regions
  alias Gobusgo.Test.TransitSeeds
  alias GobusgoWeb.TransitQuery

  setup do
    TransitSeeds.restart_views()
    on_exit(&TransitSeeds.restart_views/0)
  end

  defp seed_names do
    :ok = TransitSeeds.agencies([{"40", "Sound Transit"}, {"1", "Metro Transit"}])

    :ok =
      TransitSeeds.routes("1", [
        {"1_100", "8", "Seattle Center - Capitol Hill"},
        {"1_200", "40", "Northgate - Ballard"}
      ])
  end

  describe "agencies/0" do
    test "is empty before the agency view has a fetch" do
      assert TransitQuery.agencies() == []
    end

    test "gives each agency its identifier, name, and address in the view's order" do
      seed_names()

      assert TransitQuery.agencies() == [
               %{id: "1", name: "Metro Transit", url: "https://agency-1.example.test"},
               %{id: "40", name: "Sound Transit", url: "https://agency-40.example.test"}
             ]
    end
  end

  describe "find/1" do
    test "is unavailable before the agency view has a fetch" do
      assert TransitQuery.find("metro") == :unavailable
    end

    test "answers the agencies and routes the filter bar suggests for the same text" do
      seed_names()
      bar = TransitQuery.filter_bar(filter_bar_input("40"))

      assert {:ok, found} = TransitQuery.find("40")

      assert found.agencies ++ found.routes == bar.suggestions
      assert found.rest_count == bar.rest_count
    end

    test "splits the suggestions by their field" do
      seed_names()

      assert {:ok, %{agencies: [%{field: "agency", id: "1"}], routes: []}} =
               TransitQuery.find("metro")

      assert {:ok, %{agencies: [], routes: [%{field: "route", id: "1_100"}]}} =
               TransitQuery.find("8")
    end

    test "names the agency fetch it draws on" do
      seed_names()

      assert {:ok, %{fetch: %{request_id: request_id, fetched_at: %DateTime{}}}} =
               TransitQuery.find("metro")

      assert is_binary(request_id)
    end

    test "finds a stop by a part of its name, those that start with the text first" do
      seed_names()

      :ok =
        TransitSeeds.stops("1_100", [
          {"1_3", "Capitol Hill Station", "300"},
          {"1_1", "Broadway and Pine", nil},
          {"1_2", "Pine Street", "200"}
        ])

      assert {:ok, %{stops: stops}} = TransitQuery.find("pine")
      assert Enum.map(stops, & &1.id) == ["1_2", "1_1"]
    end

    test "finds a stop by its code" do
      seed_names()
      :ok = TransitSeeds.stops("1_100", [{"1_3", "Capitol Hill Station", "300"}])

      assert {:ok, %{stops: [%{id: "1_3", code: "300", direction: "N", lat: 47.6}]}} =
               TransitQuery.find("300")
    end

    test "finds no stop for a code that is only part of another code" do
      seed_names()
      :ok = TransitSeeds.stops("1_100", [{"1_3", "Capitol Hill Station", "300"}])

      assert {:ok, %{stops: []}} = TransitQuery.find("30")
    end

    test "finds nothing for blank text" do
      seed_names()
      :ok = TransitSeeds.stops("1_100", [{"1_3", "Capitol Hill Station", "300"}])

      assert {:ok, %{agencies: [], routes: [], stops: [], stop_rest_count: 0}} =
               TransitQuery.find("   ")
    end

    test "holds at most the stop bound and counts the rest" do
      seed_names()
      stop_count = TransitQuery.stop_count_max() + 5
      stops = for number <- 1..stop_count, do: {"1_s#{number}", "Stop #{number}", nil}
      :ok = TransitSeeds.stops("1_100", stops)

      assert {:ok, %{stops: kept, stop_rest_count: 5}} = TransitQuery.find("stop")
      assert length(kept) == TransitQuery.stop_count_max()
    end
  end

  describe "find_version/0" do
    test "changes when a feed's fetch older than another feed's switches" do
      now = DateTime.utc_now()
      :ok = TransitSeeds.agency_fetch(%{feed_id: "a", fetched_at: now, agencies: [{"1", "One"}]})
      before = TransitQuery.find_version()

      :ok =
        TransitSeeds.agency_fetch(%{
          feed_id: "b",
          fetched_at: DateTime.add(now, -1, :minute),
          agencies: [{"2", "Two"}]
        })

      assert TransitQuery.find_version() != before
    end

    test "changes when a newer fetch of the agencies arrives" do
      seed_names()
      before = TransitQuery.find_version()

      :ok = TransitSeeds.agencies([{"1", "Metro Transit"}])

      assert TransitQuery.find_version() != before
    end

    test "changes when a newer fetch of the stops arrives" do
      seed_names()
      :ok = TransitSeeds.stops("1_100", [{"1_3", "Capitol Hill Station", nil}])
      before = TransitQuery.find_version()

      :ok = TransitSeeds.stops("1_100", [{"1_3", "Capitol Hill Station", nil}])

      assert TransitQuery.find_version() != before
    end

    test "holds while no fetch arrives" do
      seed_names()

      assert TransitQuery.find_version() == TransitQuery.find_version()
    end
  end

  describe "vehicles/1" do
    test "is unavailable while the vehicle view holds no fetch" do
      assert TransitQuery.vehicles(%{}) == :unavailable
    end

    test "gives the markers of every agency under no filter, in agency order" do
      :ok = TransitSeeds.vehicles("40", [{"40_x", "40_500"}])
      :ok = TransitSeeds.vehicles("1", [{"1_a", "1_100"}, {"1_b", nil}])

      assert {:ok, %{markers: markers, fetches: fetches}} = TransitQuery.vehicles(%{})

      assert Enum.map(markers, fn {agency_id, marker} -> {agency_id, marker.vehicle_id} end) ==
               [{"1", "1_a"}, {"1", "1_b"}, {"40", "40_x"}]

      assert Enum.map(fetches, & &1.agency_id) == ["1", "40"]
    end

    test "keeps the vehicles of the agencies and routes the filter names" do
      :ok = TransitSeeds.vehicles("1", [{"1_a", "1_100"}, {"1_b", "1_200"}, {"1_c", nil}])
      :ok = TransitSeeds.vehicles("40", [{"40_x", "40_500"}])

      assert {:ok, %{markers: [{"1", %{vehicle_id: "1_a"}}], fetches: [%{agency_id: "1"}]}} =
               TransitQuery.vehicles(%{"agency" => ["1"], "route" => ["1_100"]})
    end

    test "answers no marker and no fetch for a filter that keeps no agency with a fetch" do
      :ok = TransitSeeds.vehicles("1", [{"1_a", "1_100"}])

      assert {:ok, %{markers: [], fetches: []}} = TransitQuery.vehicles(%{"agency" => ["95"]})
    end
  end

  describe "stop_answer/1" do
    test "waits for a stop with no fetch" do
      assert %{shown: %{stop_id: "1_1", status: :waiting}, fetch: nil} =
               TransitQuery.stop_answer("1_1")
    end

    test "shows the arrivals of the stop's fetch, soonest first, with the fetch" do
      :ok = TransitSeeds.arrivals("1_1", [{"late", 20}, {"soon", 5}])

      assert %{
               shown: %{status: :arrivals, arrivals: [%{trip_id: "soon"}, %{trip_id: "late"}]},
               fetch: %{request_id: request_id}
             } = TransitQuery.stop_answer("1_1")

      assert is_binary(request_id)
    end

    test "is the answer stop_arrivals/1 gives" do
      :ok = TransitSeeds.arrivals("1_1", [{"soon", 5}])

      assert %{shown: shown} = TransitQuery.stop_answer("1_1")
      assert TransitQuery.stop_arrivals("1_1") == shown
    end

    test "colors each arrival's route, whichever agency lists it" do
      :ok = TransitSeeds.colored_routes("1", [{"1_100210", "36", nil, "FDB71A"}])
      :ok = TransitSeeds.colored_routes("40", [{"RED", "Red", nil, "BF0D3E"}])

      :ok =
        TransitSeeds.route_arrivals("1_1", [
          {"RED", "red-trip", 5},
          {"1_100210", "bus-trip", 10},
          {"unlisted", "other-trip", 15}
        ])

      assert %{arrivals: arrivals} = TransitQuery.stop_arrivals("1_1")

      assert Enum.map(arrivals, &{&1.trip_id, &1.color}) == [
               {"red-trip", "#BF0D3E"},
               {"bus-trip", "#FDB71A"},
               {"other-trip", nil}
             ]
    end
  end

  describe "stop_answer/2 in a region with no live arrival source" do
    # 11 pm on Monday, 2026-12-28, in Washington DC.
    @monday ~D[2026-12-28]
    @monday_11_pm ~U[2026-12-29 04:00:00Z]

    setup do
      Regions.put(Region.definition(:washington_dc))
      :ok = TransitSeeds.colored_routes("art", [{"art_41", "41", "Columbia Pike", "0A5C36"}])
      :ok = TransitSeeds.served_stop("art_7", ["art_41"])
    end

    # Publishes the schedules of `route_id` of the day before Monday, of
    # Monday, and of the day after it, each with the instants its trips call
    # at the stop, or none of a day that is `:absent`.
    defp publish(route_id, instants_by_day) do
      for {instants, day_offset} <- Enum.zip(instants_by_day, -1..1), instants != :absent do
        calls = for at <- instants, do: {"#{route_id}-#{DateTime.to_iso8601(at)}", "art_7", at}
        date = Date.add(@monday, day_offset)
        :ok = TransitSeeds.schedule(%{route_id: route_id, service_date: date, calls: calls})
      end
    end

    defp answer(now \\ @monday_11_pm), do: TransitQuery.stop_answer("art_7", clock: fn -> now end)

    defp instants(%{arrivals: arrivals}),
      do: Enum.map(arrivals, &DateTime.from_unix!(&1.time_ms, :millisecond))

    test "lists the departures left today, one after midnight included, by the route view's names" do
      publish("art_41", [[], [~U[2026-12-29 04:10:00Z], ~U[2026-12-29 05:15:00Z]], []])

      assert %{shown: %{schedule: %{kind: :departures, date: "2026-12-28"}} = shown} = answer()

      assert instants(shown) == [~U[2026-12-29 04:10:00.000Z], ~U[2026-12-29 05:15:00.000Z]]

      assert [%{route: "41", color: "#0A5C36", minutes: 10, predicted: false} | _] =
               shown.arrivals
    end

    test "lists at most the arrivals a page shows" do
      count_max = GobusgoWeb.StopArrivals.arrival_count_max()

      instants =
        for minute <- 1..(count_max + 1), do: DateTime.add(@monday_11_pm, minute, :minute)

      publish("art_41", [[], instants, []])

      assert %{shown: %{arrivals: arrivals}} = answer()
      assert length(arrivals) == count_max
    end

    test "names tomorrow's first departure where none is left today" do
      publish("art_41", [[], [~U[2026-12-29 03:00:00Z]], [~U[2026-12-29 10:12:00Z]]])
      time_ms = DateTime.to_unix(~U[2026-12-29 10:12:00Z], :millisecond)

      assert %{shown: %{arrivals: [], schedule: schedule}} = answer()
      assert %{kind: :first_tomorrow, departure: %{time_ms: ^time_ms, route: "41"}} = schedule
    end

    test "says that none is left where tomorrow has none either" do
      publish("art_41", [[], [], []])

      assert %{shown: %{arrivals: [], schedule: %{kind: :none_left}}} = answer()
    end

    test "says that no route serves a station" do
      :ok = TransitSeeds.served_stop("vre_station", [])

      assert %{shown: %{schedule: %{kind: :no_route}}, fetch: nil} =
               TransitQuery.stop_answer("vre_station")
    end

    test "waits for a stop the stop view does not hold until every agency's stops are published" do
      :ok = TransitSeeds.whole_agencies(["art", "fairfax"])

      assert TransitQuery.stop_answer("art_404") == %{
               shown: %{stop_id: "art_404", status: :waiting},
               fetch: nil
             }
    end

    test "waits for such a stop while a route of an agency has no path" do
      :ok = TransitSeeds.whole_agencies(["fairfax", "vre"])

      assert %{shown: %{status: :waiting}} = TransitQuery.stop_answer("art_404")
    end

    test "refuses a stop the stop view does not hold once every agency's stops are published" do
      :ok = TransitSeeds.whole_agencies(["art", "fairfax", "vre"])

      assert TransitQuery.stop_answer("art_404") == %{
               shown: %{stop_id: "art_404", status: :refused},
               fetch: nil
             }
    end

    # The order a start publishes two routes of one stop in, a schedule at a
    # time: the first runs no more today or tomorrow, the second runs
    # tomorrow alone.
    test "waits until every schedule that can change it is held, and never says that none is left" do
      :ok = TransitSeeds.served_stop("art_7", ["art_41", "art_42"])
      schedules = for route_id <- ["art_41", "art_42"], offset <- -1..1, do: {route_id, offset}

      answers =
        for {route_id, day_offset} <- schedules do
          calls =
            case {route_id, day_offset} do
              {"art_42", 1} -> [{"first", "art_7", ~U[2026-12-29 10:12:00Z]}]
              _no_service -> []
            end

          before = answer()
          date = Date.add(@monday, day_offset)
          :ok = TransitSeeds.schedule(%{route_id: route_id, service_date: date, calls: calls})
          before
        end

      waiting = %{shown: %{stop_id: "art_7", status: :waiting}, fetch: nil}
      assert Enum.uniq(answers) == [waiting]
      assert %{shown: %{schedule: %{kind: :first_tomorrow}}} = answer()
    end

    # Yesterday's schedule is read first and is fetched again, so the oldest
    # fetch is neither the first one read nor the last.
    test "names the oldest fetch of the stop's schedules" do
      publish("art_41", [[], [~U[2026-12-29 04:10:00Z]], []])
      yesterday = Date.add(@monday, -1)
      :ok = TransitSeeds.schedule(%{route_id: "art_41", service_date: yesterday, calls: []})
      schedule_view = Gobusgo.Transit.RouteScheduleView

      oldest = Gobusgo.Transit.RouteScheduleView.schedule(schedule_view, "art_41", @monday)

      assert answer().fetch == Map.take(oldest, [:request_id, :fetched_at])
    end

    test "goes by the date in the region's zone, past midnight by the next one" do
      publish("art_41", [[], [~U[2026-12-29 05:15:00Z]], [~U[2026-12-29 10:12:00Z]]])

      assert %{shown: %{schedule: %{date: "2026-12-29"}} = shown} =
               answer(~U[2026-12-29 05:01:00Z])

      assert instants(shown) == [~U[2026-12-29 05:15:00.000Z], ~U[2026-12-29 10:12:00.000Z]]
    end
  end

  describe "stop_answer/2 in Puget Sound" do
    test "waits for a stop with no fetch, whatever schedules are held of it" do
      today = Region.local_date(DateTime.utc_now(), "America/Los_Angeles")
      :ok = TransitSeeds.served_stop("1_1", ["1_100"])

      for day_offset <- -1..1 do
        date = Date.add(today, day_offset)
        :ok = TransitSeeds.schedule(%{route_id: "1_100", service_date: date, calls: []})
      end

      assert TransitQuery.stop_answer("1_1") == %{
               shown: %{stop_id: "1_1", status: :waiting},
               fetch: nil
             }
    end

    test "names no schedule beside its arrivals" do
      :ok = TransitSeeds.arrivals("1_1", [{"soon", 5}])

      refute is_map_key(TransitQuery.stop_answer("1_1").shown, :schedule)
    end
  end

  # Reads each version at 11 pm on Monday in the region, which is Tuesday in
  # UTC, so the days whose schedules count tell the region's date from UTC's.
  describe "arrivals_version/2 in a region with no live arrival source" do
    setup do
      Regions.put(Region.definition(:washington_dc))
      :ok = TransitSeeds.served_stop("art_7", ["art_41"])
      publish_empty(["art_41"], -1..1)
    end

    # Publishes an empty schedule of each route on each day counted from Monday.
    defp publish_empty(route_ids, day_offsets) do
      for route_id <- route_ids, day_offset <- day_offsets do
        date = Date.add(@monday, day_offset)
        :ok = TransitSeeds.schedule(%{route_id: route_id, service_date: date, calls: []})
      end

      :ok
    end

    defp version, do: TransitQuery.arrivals_version("art_7", clock: fn -> @monday_11_pm end)

    test "holds while no fetch arrives" do
      assert version() == version()
    end

    for {day, day_offset} <- [yesterday: -1, today: 0, tomorrow: 1] do
      test "changes when a newer fetch of the stop's schedule of #{day} arrives" do
        before = version()

        publish_empty(["art_41"], [unquote(day_offset)])

        assert version() != before
      end
    end

    test "changes when a further route serves the stop" do
      before = version()

      :ok = TransitSeeds.served_stop("art_7", ["art_41", "art_42"])

      assert version() != before
    end

    test "holds when the schedule of a route that does not serve the stop arrives" do
      before = version()

      publish_empty(["art_99"], -1..1)

      assert version() == before
    end
  end

  describe "arrivals_version/1" do
    test "changes when the stop's fetch changes and holds otherwise" do
      :ok = TransitSeeds.arrivals("1_1", [{"soon", 5}])
      before = TransitQuery.arrivals_version("1_1")
      assert TransitQuery.arrivals_version("1_1") == before

      :ok = TransitSeeds.arrivals("1_1", [{"soon", 5}])

      assert TransitQuery.arrivals_version("1_1") != before
    end

    test "changes when a newer fetch of the routes, which gives the colors, arrives" do
      :ok = TransitSeeds.arrivals("1_1", [{"soon", 5}])
      :ok = TransitSeeds.routes("1", [{"1_100210", "36", nil}])
      before = TransitQuery.arrivals_version("1_1")

      :ok = TransitSeeds.colored_routes("1", [{"1_100210", "36", nil, "FDB71A"}])

      assert TransitQuery.arrivals_version("1_1") != before
    end
  end

  describe "stop_presence/1" do
    test "holds a stop of the stop view only" do
      :ok = TransitSeeds.stops("1_100", [{"1_3", "Capitol Hill Station", nil}])

      assert TransitQuery.stop_presence("1_3") == :held
      assert TransitQuery.stop_presence("1_4") == :unknown
    end
  end

  defp filter_bar_input(query) do
    %{
      filter: %{},
      query: query,
      agencies: TransitQuery.agencies(),
      route_fetches: TransitQuery.route_fetches()
    }
  end
end
