defmodule GobusgoWeb.VehicleLiveScheduledDeparturesTest do
  # Mounts the vehicle page with Phoenix.LiveViewTest in a region with no
  # live arrival source, over the application's views, which the test fills
  # with Gobusgo.Test.TransitSeeds, and reads the events that carry a stop's
  # departures. The page reads the real clock, so the schedules are written
  # around the time the test runs, and the test sends the page the message
  # its timer would. That a timer runs shows in no event before 30 seconds
  # are over, so those cases read it from the page's process. All of it is
  # global state, hence the non-async case.
  use ExUnit.Case, async: false

  import Phoenix.ConnTest
  import Phoenix.LiveViewTest

  alias Gobusgo.Demand
  alias Gobusgo.Region
  alias Gobusgo.Test.AppEnv
  alias Gobusgo.Test.Regions
  alias Gobusgo.Test.TransitSeeds
  alias Gobusgo.Transit.DemandKey
  alias GobusgoWeb.VehicleLive.OpenStops

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @endpoint GobusgoWeb.Endpoint
  @event "stop-arrivals:arrivals"
  @push_wait_ms 50
  @stop_id "art_7"
  @route_id "art_41"
  @bounds %{"south" => 38.0, "west" => -78.0, "north" => 39.0, "east" => -76.0}
  @manifest %{
    "snapshot" => "20261225",
    "archives" => [%{"name" => "basemap-20261225-01.pmtiles", "bounds" => @bounds}],
    "agencies" => []
  }

  setup %{tmp_dir: tmp_dir} do
    AppEnv.put(:basemap, dir: tmp_dir)
    File.write!(Path.join(tmp_dir, "manifest.json"), JSON.encode!(@manifest))
    TransitSeeds.restart_views()
    on_exit(&TransitSeeds.restart_views/0)
    Regions.put(Region.definition(:washington_dc))
    :ok = TransitSeeds.colored_routes("art", [{@route_id, "41", "Columbia Pike", "0A5C36"}])
    :ok = TransitSeeds.served_stop(@stop_id, [@route_id])
    now = DateTime.utc_now()
    %{now: now, today: Region.local_date(now, "America/New_York")}
  end

  # Publishes the route's schedules of yesterday, today, and tomorrow, with
  # `calls` on the days they name by their offset from today.
  defp publish(calls_by_offset, %{today: today}, route_id \\ @route_id) do
    for day_offset <- -1..1 do
      calls = Map.get(calls_by_offset, day_offset, [])
      date = Date.add(today, day_offset)
      :ok = TransitSeeds.schedule(%{route_id: route_id, service_date: date, calls: calls})
    end
  end

  # A trip that calls at the stop `minutes` and a half from now.
  defp call_in(trip_id, minutes, %{now: now}),
    do: {trip_id, @stop_id, DateTime.add(now, minutes * 60 + 30, :second)}

  defp noon(date), do: DateTime.new!(date, ~T[17:00:00])

  defp open_page do
    {:ok, view, _html} = live(build_conn(), "/vehicles")
    view
  end

  defp hook(view, event, stop_id),
    do: view |> element("#stop-markers") |> render_hook(event, %{"stop_id" => stop_id})

  defp open_stop(view, stop_id \\ @stop_id), do: hook(view, "stop-arrivals:open", stop_id)
  defp close_stop(view, stop_id \\ @stop_id), do: hook(view, "stop-arrivals:close", stop_id)

  defp check(view), do: send(view.pid, :open_stops_check)

  # The milliseconds left of the page's timer, or `:none` where none runs.
  defp timer_ms(view) do
    case :sys.get_state(view.pid).socket.assigns.open_stops_timer do
      nil -> :none
      timer -> Process.read_timer(timer)
    end
  end

  defp timer(view), do: :sys.get_state(view.pid).socket.assigns.open_stops_timer

  describe "opening a stop" do
    test "is answered with its scheduled departures and the region's date", context do
      publish(%{0 => [call_in("t1", 12, context)]}, context)
      date = Date.to_iso8601(context.today)
      view = open_page()

      open_stop(view)

      assert_push_event(view, @event, payload)

      assert %{
               stop_id: @stop_id,
               status: :arrivals,
               arrivals: [
                 %{
                   route: "41",
                   color: "#0A5C36",
                   headsign: "to t1",
                   minutes: 12,
                   predicted: false,
                   vehicle_id: nil
                 }
               ],
               schedule: %{kind: :departures, time_zone: "America/New_York", date: ^date}
             } = payload

      refute is_map_key(payload, :age_minutes)
    end

    test "is answered with tomorrow's first departure where none is left today", context do
      tomorrow = Date.add(context.today, 1)
      publish(%{1 => [{"t1", @stop_id, noon(tomorrow)}]}, context)
      view = open_page()

      open_stop(view)

      assert_push_event(view, @event, %{
        arrivals: [],
        schedule: %{kind: :first_tomorrow, departure: %{trip_id: "t1", predicted: false}}
      })
    end

    test "is told that none is left today or tomorrow", context do
      publish(%{}, context)
      view = open_page()

      open_stop(view)

      assert_push_event(view, @event, %{arrivals: [], schedule: %{kind: :none_left}})
    end

    test "is told that no route serves a station" do
      :ok = TransitSeeds.served_stop("vre_station", [])
      view = open_page()

      open_stop(view, "vre_station")

      assert_push_event(view, @event, %{stop_id: "vre_station", schedule: %{kind: :no_route}})
    end

    test "sends JSON of the shape the browser reads", context do
      publish(%{0 => [call_in("t1", 12, context)]}, context)
      view = open_page()

      open_stop(view)

      assert_push_event(view, @event, payload)

      assert %{
               "stop_id" => @stop_id,
               "status" => "arrivals",
               "arrivals" => [%{"time_ms" => time_ms, "predicted" => false, "vehicle_id" => nil}],
               "schedule" => %{"kind" => "departures", "time_zone" => "America/New_York"}
             } = payload |> JSON.encode!() |> JSON.decode!()

      assert is_integer(time_ms)
    end

    test "holds the stop in the demand registry, at most the stops one page has open", context do
      open_count_max = OpenStops.open_count_max()
      publish(%{}, context)
      stop_ids = for index <- 1..(open_count_max + 1), do: "art_#{100 + index}"
      # Each stop is another route's, so that no fetch takes another's place.
      for stop_id <- stop_ids, do: :ok = TransitSeeds.served_stop(stop_id, ["route-#{stop_id}"])
      view = open_page()

      for stop_id <- stop_ids, do: open_stop(view, stop_id)

      beyond = List.last(stop_ids)
      assert_push_event(view, @event, %{stop_id: ^beyond, status: :busy})
      open_stop_ids = Demand.items(Demand, DemandKey.arrivals_dataset())
      assert Enum.sort(open_stop_ids) == Enum.take(stop_ids, open_count_max)
    end
  end

  describe "a stop opened at a start" do
    test "waits before the stop view holds it, and is sent at the next check once it does",
         context do
      publish(%{0 => [{"t1", "art_9", DateTime.add(context.now, 750, :second)}]}, context)
      view = open_page()
      open_stop(view, "art_9")
      assert_push_event(view, @event, %{stop_id: "art_9", status: :waiting})

      :ok = TransitSeeds.served_stop("art_9", [@route_id])
      check(view)

      assert_push_event(view, @event, %{stop_id: "art_9", arrivals: [%{trip_id: "t1"}]})
    end

    test "is refused at the next check once every agency's stops are published without it" do
      view = open_page()
      open_stop(view, "art_404")
      assert_push_event(view, @event, %{stop_id: "art_404", status: :waiting})

      :ok = TransitSeeds.whole_agencies(["art", "fairfax", "vre"])
      check(view)

      assert_push_event(view, @event, %{stop_id: "art_404", status: :refused})
    end

    test "waits while no schedule is held, and is sent at the next check once they are",
         context do
      view = open_page()
      open_stop(view)
      assert_push_event(view, @event, %{status: :waiting})

      publish(%{0 => [call_in("t1", 12, context)]}, context)
      check(view)

      assert_push_event(view, @event, %{status: :arrivals, arrivals: [%{trip_id: "t1"}]})
    end

    test "waits while one of its routes has no schedule, though the other has none left",
         context do
      :ok = TransitSeeds.served_stop(@stop_id, [@route_id, "art_42"])
      publish(%{}, context)
      view = open_page()

      open_stop(view)
      assert_push_event(view, @event, %{status: :waiting})
      check(view)
      refute_push_event(view, @event, %{}, @push_wait_ms)

      publish(%{0 => [call_in("t2", 20, context)]}, context, "art_42")
      check(view)
      assert_push_event(view, @event, %{arrivals: [%{trip_id: "t2"}]})
    end
  end

  describe "an open stop" do
    setup context do
      publish(%{0 => [call_in("t1", 12, context)]}, context)
      view = open_page()
      open_stop(view)
      assert_push_event(view, @event, %{arrivals: [%{trip_id: "t1"}]})
      %{view: view}
    end

    test "is refused at the next check once no agency has it", %{view: view} do
      :ok = TransitSeeds.whole_agencies(["art", "fairfax", "vre"])
      :ok = TransitSeeds.served_stop("art_8", [@route_id])

      check(view)

      assert_push_event(view, @event, %{stop_id: @stop_id, status: :refused})
    end

    test "is not sent again by a check that finds it as it was", %{view: view} do
      check(view)

      refute_push_event(view, @event, %{}, @push_wait_ms)
    end

    test "is sent again by a check once its schedule has changed", %{view: view} = context do
      publish(%{0 => [call_in("moved", 14, context)]}, context)

      check(view)

      assert_push_event(view, @event, %{arrivals: [%{trip_id: "moved", minutes: 14}]})
    end

    test "is sent again when it is opened again", %{view: view} do
      open_stop(view)

      assert_push_event(view, @event, %{arrivals: [%{trip_id: "t1"}]})
    end

    test "is sent no more once it is closed", %{view: view} = context do
      close_stop(view)
      publish(%{0 => [call_in("moved", 14, context)]}, context)

      check(view)

      refute_push_event(view, @event, %{}, @push_wait_ms)
    end
  end

  describe "the page's timer" do
    setup context do
      publish(%{}, context)
      :ok = TransitSeeds.served_stop("art_8", ["art_42"])
      %{view: open_page()}
    end

    test "runs for 30 seconds at most from the first stop opened", %{view: view} do
      assert timer_ms(view) == :none

      open_stop(view)

      assert timer_ms(view) in 1..30_000
    end

    test "is one, however many stops are opened", %{view: view} do
      open_stop(view)
      opening_timer = timer(view)

      open_stop(view, "art_8")

      assert timer(view) == opening_timer
    end

    test "is a new one after a check, running for 30 seconds at most", %{view: view} do
      open_stop(view)
      opening_timer = timer(view)

      check(view)

      refute timer(view) == opening_timer
      assert timer_ms(view) in 1..30_000
    end

    test "ends with the last open stop, not with one before it", %{view: view} do
      open_stop(view)
      open_stop(view, "art_8")

      close_stop(view)
      assert timer_ms(view) in 1..30_000

      close_stop(view, "art_8")
      assert timer_ms(view) == :none
    end

    test "does not start again at a check that finds no open stop", %{view: view} do
      check(view)

      assert timer_ms(view) == :none
    end
  end

  describe "a stop no agency has, once every agency's stops are published" do
    setup do
      TransitSeeds.whole_agencies(["art", "fairfax", "vre"])
    end

    test "is refused and stays closed" do
      view = open_page()

      open_stop(view, "art_404")

      assert_push_event(view, @event, payload)
      assert payload == %{stop_id: "art_404", status: :refused}
      assert Demand.items(Demand, DemandKey.arrivals_dataset()) == []
      assert timer_ms(view) == :none
    end
  end

  describe "a stop opened in Puget Sound" do
    setup do
      Regions.put(Region.definition(:puget_sound))
    end

    test "waits for a live fetch, whatever schedules are held, and starts no timer", context do
      publish(%{0 => [call_in("t1", 12, context)]}, context)
      view = open_page()

      open_stop(view)

      assert_push_event(view, @event, payload)
      assert payload == %{stop_id: @stop_id, status: :waiting}
      assert timer_ms(view) == :none
    end

    test "is refused where the stop view does not hold it, whatever is published" do
      view = open_page()

      open_stop(view, "art_404")

      assert_push_event(view, @event, %{stop_id: "art_404", status: :refused})
      assert Demand.items(Demand, DemandKey.arrivals_dataset()) == []
    end
  end
end
