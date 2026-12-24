defmodule Gobusgo.OneBusAway.AgencyFeedTest do
  # Fills the application's agency view with OneBusAway's own feed and with
  # another feed, and runs each reader with its default agencies: what a
  # cycle requests is read from the paths a Req.Test stub receives, and it
  # names only the agencies of OneBusAway's feed. The view is global state,
  # hence the non-async case.
  use ExUnit.Case, async: false

  alias Gobusgo.OneBusAway.AgencyBatch
  alias Gobusgo.OneBusAway.Readiness
  alias Gobusgo.OneBusAway.RouteBatch
  alias Gobusgo.OneBusAway.RouteCycle
  alias Gobusgo.OneBusAway.RoutePathBatch
  alias Gobusgo.OneBusAway.RouteScheduleCycle
  alias Gobusgo.OneBusAway.RouteScheduleView
  alias Gobusgo.OneBusAway.VehicleCycle
  alias Gobusgo.Test.RouteViewSeeds
  alias Gobusgo.Test.TransitSeeds
  alias Gobusgo.Transit.FetchView

  @moduletag capture_log: true

  @stub_name __MODULE__
  @gate Module.concat(__MODULE__, Gate)
  @tasks Module.concat(__MODULE__, Tasks)
  @route_view Module.concat(__MODULE__, RouteView)
  @route_path_view Module.concat(__MODULE__, RoutePathView)
  @schedule_view Module.concat(__MODULE__, ScheduleView)
  @settings %Gobusgo.Config.OneBusAway{
    base_url: "https://oba.example.test",
    api_key: "test-key-3f9a1c07be52"
  }
  @fetched_at ~U[2026-10-02 03:15:00Z]

  setup do
    TransitSeeds.restart_views()
    on_exit(&TransitSeeds.restart_views/0)
    start_supervised!({Gobusgo.OneBusAway.RequestGate, name: @gate, refill_interval_ms: 1})
    start_supervised!({Task.Supervisor, name: @tasks})

    for {view, records} <- [
          {@route_view, RouteBatch.Records},
          {@route_path_view, RoutePathBatch.Records}
        ] do
      start_supervised!(
        {FetchView, name: view, pubsub: Gobusgo.PubSub, records: records, id_count_max: 8}
      )
    end

    start_supervised!({RouteScheduleView, name: @schedule_view, route_count_max: 8})

    test_process = self()

    Req.Test.stub(@stub_name, fn conn ->
      send(test_process, {:requested, conn.request_path})
      Plug.Conn.send_resp(conn, 500, "")
    end)

    seed_feed(AgencyBatch.feed_id(), "40")
    seed_feed("another-feed", "77")
  end

  defp seed_feed(feed_id, agency_id) do
    TransitSeeds.agency_fetch(%{
      feed_id: feed_id,
      fetched_at: @fetched_at,
      agencies: [{agency_id, "Agency #{agency_id}"}]
    })
  end

  defp seed_routes do
    for agency_id <- ["40", "77"] do
      RouteViewSeeds.routes(@route_view, %{
        agency_id: agency_id,
        route_ids: [agency_id <> "_A"],
        fetched_at: @fetched_at
      })
    end
  end

  defp options(options) do
    options ++
      [
        task_supervisor: @tasks,
        record_options: [fetch_options: [plug: {Req.Test, @stub_name}, gate: @gate]]
      ]
  end

  # The file names requested, once each and sorted: the agency or the route.
  defp requested(names \\ []) do
    receive do
      {:requested, path} -> requested([Path.basename(path, ".json") | names])
    after
      0 -> names |> Enum.uniq() |> Enum.sort()
    end
  end

  test "the vehicle cycle requests no agency that only another feed names" do
    VehicleCycle.run(@settings, options([]))

    assert requested() == ["40"]
  end

  test "the route cycle requests no agency that only another feed names" do
    options =
      options(route_view: @route_view, route_path_view: @route_path_view, request_interval_ms: 0)

    RouteCycle.run(@settings, options)

    assert requested() == ["40"]
  end

  test "the route schedule cycle requests no route of an agency that only another feed names" do
    seed_routes()

    options =
      options(route_view: @route_view, schedule_view: @schedule_view, request_interval_ms: 0)

    RouteScheduleCycle.run(@settings, options)

    assert requested() == ["40_A"]
  end

  test "readiness waits for no route item of an agency that only another feed names" do
    views = [route_view: @route_view, route_path_view: @route_path_view]

    assert Readiness.read(views) == {:filling, {:route_items_unattempted, 1}}
  end

  test "readiness waits for the feed's own fetch while another feed has one" do
    TransitSeeds.restart_views()
    seed_feed("another-feed", "77")

    assert Readiness.read([]) == {:filling, :agency_fetch_absent}
  end
end
