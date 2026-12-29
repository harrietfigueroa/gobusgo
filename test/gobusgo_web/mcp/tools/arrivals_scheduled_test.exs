defmodule GobusgoWeb.Mcp.Tools.ArrivalsScheduledTest do
  # Calls the `arrivals` tool, and `arrivals_board` over it, in a region with
  # no live arrival source, over the application's global views, which the
  # test fills with Gobusgo.Test.TransitSeeds around the time it runs, since
  # the tool reads the real clock. All of it is global state, hence the
  # non-async case.
  use ExUnit.Case, async: false

  @moduletag capture_log: true

  alias Gobusgo.Demand
  alias Gobusgo.Region
  alias Gobusgo.Test.Regions
  alias Gobusgo.Test.TransitSeeds
  alias Gobusgo.Transit.DemandKey
  alias Gobusgo.Transit.RouteScheduleView
  alias GobusgoWeb.Mcp.AnswerCache
  alias GobusgoWeb.Mcp.StopHolds
  alias GobusgoWeb.Mcp.Tools.Arrivals
  alias GobusgoWeb.Mcp.Tools.ArrivalsBoard

  @stop_id "art_7"
  @route_id "art_41"

  setup do
    TransitSeeds.restart_views()

    on_exit(fn ->
      Enum.each(StopHolds.held_stop_ids(), &StopHolds.release/1)
      TransitSeeds.restart_views()
    end)

    Regions.put(Region.definition(:washington_dc))
    :ok = TransitSeeds.colored_routes("art", [{@route_id, "41", "Columbia Pike", "0A5C36"}])
    :ok = TransitSeeds.served_stop(@stop_id, [@route_id])
    now = DateTime.utc_now()
    %{now: now, today: Region.local_date(now, "America/New_York")}
  end

  # Publishes the route's schedules of yesterday, today, and tomorrow, with
  # `calls` on the days they name by their offset from today.
  defp publish(calls_by_offset, %{today: today}) do
    for day_offset <- -1..1 do
      calls = Map.get(calls_by_offset, day_offset, [])
      date = Date.add(today, day_offset)
      :ok = TransitSeeds.schedule(%{route_id: @route_id, service_date: date, calls: calls})
    end
  end

  # A trip that calls at the stop `minutes` and a half from now.
  defp call_in(trip_id, minutes, %{now: now}),
    do: {trip_id, @stop_id, DateTime.add(now, minutes * 60 + 30, :second)}

  defp answer(tool \\ Arrivals, stop_id \\ @stop_id) do
    {:ok, %{"structuredContent" => answer}} = tool.call(%{"stopId" => stop_id})
    answer
  end

  describe "a stop with departures left today" do
    test "answers them as scheduled, with the region's zone and date", context do
      publish(%{0 => [call_in("t1", 12, context)]}, context)

      assert %{"data" => %{"arrivals" => [arrival]} = data} = answer()

      assert Map.delete(data, "arrivals") == %{
               "status" => "arrivals",
               "stopId" => @stop_id,
               "schedule" => %{
                 "kind" => "departures",
                 "timeZone" => "America/New_York",
                 "date" => Date.to_iso8601(context.today)
               }
             }

      assert %{
               "route" => "41",
               "color" => "#0A5C36",
               "headsign" => "to t1",
               "predicted" => false,
               "tripId" => "t1",
               "time" => time,
               "scheduledTime" => time
             } = arrival
    end

    # Yesterday's schedule is read first and is fetched again, so the oldest
    # fetch is neither the first one read nor the last.
    test "names the oldest fetch of the stop's schedules in meta", context do
      publish(%{0 => [call_in("t1", 12, context)]}, context)
      yesterday = Date.add(context.today, -1)
      :ok = TransitSeeds.schedule(%{route_id: @route_id, service_date: yesterday, calls: []})
      oldest = RouteScheduleView.schedule(RouteScheduleView, @route_id, context.today)

      assert answer()["meta"] == %{
               "fetchedAt" => DateTime.to_iso8601(oldest.fetched_at),
               "requestId" => oldest.request_id,
               "count" => 1
             }
    end

    test "holds no stop in the demand registry, since nothing is fetched for it", context do
      publish(%{0 => [call_in("t1", 12, context)]}, context)

      answer()

      assert Demand.items(Demand, DemandKey.arrivals_dataset()) == []
      assert StopHolds.held_stop_ids() == []
    end

    test "answers a new schedule at once", context do
      publish(%{0 => [call_in("old", 12, context)]}, context)
      assert %{"data" => %{"arrivals" => [%{"tripId" => "old"}]}} = answer()

      publish(%{0 => [call_in("new", 12, context)]}, context)

      assert %{"data" => %{"arrivals" => [%{"tripId" => "new"}]}} = answer()
    end
  end

  describe "a stop with none left today" do
    test "names tomorrow's first departure in the shape of an arrival", context do
      noon = DateTime.new!(Date.add(context.today, 1), ~T[17:00:00])
      publish(%{1 => [{"t1", @stop_id, noon}]}, context)

      assert %{"data" => %{"arrivals" => [], "schedule" => schedule}, "meta" => meta} = answer()

      assert %{"kind" => "first_tomorrow", "departure" => departure} = schedule
      assert %{"tripId" => "t1", "predicted" => false, "minutes" => minutes} = departure
      assert is_integer(minutes)
      assert {:ok, time, 0} = DateTime.from_iso8601(departure["time"])
      assert DateTime.compare(time, noon) == :eq
      assert %{"count" => 0, "requestId" => request_id} = meta
      assert is_binary(request_id)
    end

    test "says that tomorrow has none either", context do
      publish(%{}, context)

      assert %{"data" => %{"arrivals" => [], "schedule" => %{"kind" => "none_left"}}} = answer()
    end
  end

  describe "a stop no route serves" do
    test "says so, with a meta that names no fetch" do
      :ok = TransitSeeds.served_stop("vre_station", [])

      assert %{"data" => data, "meta" => meta} = answer(Arrivals, "vre_station")
      assert %{"status" => "arrivals", "schedule" => %{"kind" => "no_route"}} = data
      assert meta == %{"fetchedAt" => nil, "requestId" => nil, "count" => 0}
    end
  end

  describe "a stop whose schedules are not all held" do
    test "answers fetching with the time to ask again" do
      assert %{"data" => data, "meta" => %{"fetchedAt" => nil, "requestId" => nil}} = answer()

      assert data == %{"status" => "fetching", "stopId" => @stop_id, "retryAfterSeconds" => 30}
    end

    test "never says that none is left while one of its routes has no schedule", context do
      :ok = TransitSeeds.served_stop(@stop_id, [@route_id, "art_42"])
      publish(%{}, context)

      assert %{"data" => %{"status" => "fetching"}} = answer()
    end

    test "keeps no answer in the cache" do
      before = AnswerCache.entry_count()

      answer()

      assert AnswerCache.entry_count() == before
    end
  end

  test "a stop the stop view does not hold is unknown" do
    :ok = TransitSeeds.whole_agencies(["art", "fairfax", "vre"])

    assert %{"data" => %{"status" => "unknown_stop"}} = answer(Arrivals, "art_404")
  end

  describe "a stop the stop view does not hold while an agency's stops are not all published" do
    test "answers fetching, so that a board asks again" do
      for tool <- [Arrivals, ArrivalsBoard] do
        assert %{"data" => data} = answer(tool, "art_404")
        assert data == %{"status" => "fetching", "stopId" => "art_404", "retryAfterSeconds" => 30}
      end
    end

    test "is no unknown stop of a list of departures either" do
      time = %{"mode" => "now"}

      {:ok, %{"structuredContent" => %{"data" => data}}} =
        ArrivalsBoard.call(%{"stopId" => "art_404", "when" => time})

      assert data == %{"status" => "scheduled", "stopId" => "art_404"}
    end
  end

  describe "arrivals_board" do
    test "answers what arrivals answers, with the stop's name", context do
      publish(%{0 => [call_in("t1", 12, context)]}, context)

      board = answer(ArrivalsBoard)

      assert board["data"]["stopName"] == "Stop art_7"
      assert %{board | "data" => Map.delete(board["data"], "stopName")} == answer()
    end
  end

  describe "definition/0" do
    defp data_schema(tool),
      do: tool.definition()["outputSchema"]["properties"]["data"]["properties"]

    test "gives a schedule and no status that a held stop alone can have" do
      schema = data_schema(Arrivals)

      assert schema["status"]["enum"] == ["arrivals", "fetching", "unknown_stop"]

      assert schema["schedule"]["properties"]["kind"]["enum"] ==
               ["departures", "first_tomorrow", "none_left", "no_route"]

      assert schema["schedule"]["properties"]["departure"] == schema["arrivals"]["items"]
    end

    test "gives the board the same schedule" do
      assert data_schema(ArrivalsBoard)["schedule"] == data_schema(Arrivals)["schedule"]
    end

    for tool <- [Arrivals, ArrivalsBoard] do
      test "#{inspect(tool)} says in this region alone that the times are scheduled" do
        assert unquote(tool).definition()["description"] =~ "every time is scheduled"

        Regions.put(Region.definition(:puget_sound))

        refute unquote(tool).definition()["description"] =~ "every time is scheduled"
        refute is_map_key(data_schema(unquote(tool)), "schedule")
      end
    end
  end

  describe "a stop with no fetch in Puget Sound" do
    test "answers fetching, whatever schedules are held", context do
      Regions.put(Region.definition(:puget_sound))
      publish(%{0 => [call_in("t1", 12, context)]}, context)

      assert %{"data" => %{"status" => "fetching"} = data} = answer()
      refute is_map_key(data, "schedule")
      assert StopHolds.held_stop_ids() == [@stop_id]
    end
  end
end
