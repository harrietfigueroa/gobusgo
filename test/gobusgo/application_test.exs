defmodule Gobusgo.ApplicationTest do
  # Verifies the application boots: its supervisor and the children the
  # supervisor starts are alive, in the order they depend on each other, and
  # every topic a dataset publishes to reaches a subscriber in the application.
  use ExUnit.Case, async: true

  alias Gobusgo.OneBusAway.RawAgencyResponse
  alias Gobusgo.OneBusAway.RawArrivalResponse
  alias Gobusgo.OneBusAway.RawRouteScheduleResponse
  alias Gobusgo.OneBusAway.RawVehicleResponse
  alias Gobusgo.OneBusAway.RouteDatasets
  alias Gobusgo.Transit.AgencyRecords
  alias Gobusgo.Transit.AlertRecords
  alias Gobusgo.Transit.ArrivalRecords
  alias Gobusgo.Transit.RoutePathRecords
  alias Gobusgo.Transit.RouteRecords
  alias Gobusgo.Transit.RouteScheduleRecords
  alias Gobusgo.Transit.StopRecords
  alias Gobusgo.Transit.VehicleRecords

  defp subscribers do
    :gobusgo
    |> Application.fetch_env!(Gobusgo.Publisher.InProcess)
    |> Keyword.fetch!(:subscribers)
  end

  # Every topic a dataset publishes to, named by the module that owns it.
  for module <- [
        RawAgencyResponse.StoredEvent,
        RawVehicleResponse.StoredEvent,
        RouteDatasets,
        RawArrivalResponse.StoredEvent,
        RawRouteScheduleResponse.StoredEvent,
        AgencyRecords,
        VehicleRecords,
        RouteRecords,
        RoutePathRecords,
        StopRecords,
        ArrivalRecords,
        RouteScheduleRecords,
        AlertRecords
      ] do
    test "the topic of #{inspect(module)} has a subscriber" do
      assert Map.has_key?(subscribers(), unquote(module).topic())
    end
  end

  test "the agency state topic hands its records to the agency view" do
    assert subscribers()["transit.agencies.state"] ==
             {Gobusgo.Transit.AgencyView, :apply_records, [Gobusgo.Transit.AgencyView]}
  end

  test "the route state topic hands its records to the route view" do
    assert subscribers()["transit.routes.state"] ==
             {Gobusgo.Transit.FetchView, :apply_records, [Gobusgo.Transit.RouteView]}
  end

  test "the route path state topic hands its records to the route path view" do
    assert subscribers()["transit.route-paths.state"] ==
             {Gobusgo.Transit.FetchView, :apply_records, [Gobusgo.Transit.RoutePathView]}
  end

  test "the stop state topic hands its records to the stop view" do
    assert subscribers()["transit.stops.state"] ==
             {Gobusgo.Transit.StopView, :apply_records, [Gobusgo.Transit.StopView]}
  end

  test "the vehicle state topic hands its records to the vehicle view" do
    assert subscribers()["transit.vehicles.state"] ==
             {Gobusgo.Transit.VehicleView, :apply_records, [Gobusgo.Transit.VehicleView]}
  end

  test "the arrivals state topic hands its records to the arrivals view" do
    assert subscribers()["transit.arrivals.state"] ==
             {Gobusgo.Transit.FetchView, :apply_records, [Gobusgo.Transit.ArrivalView]}
  end

  test "the schedule state topic hands its records to the route schedule view" do
    assert subscribers()["transit.schedules.state"] ==
             {Gobusgo.Transit.RouteScheduleView, :apply_records,
              [Gobusgo.Transit.RouteScheduleView]}
  end

  test "the alert state topic hands its records to both alert views" do
    assert subscribers()["transit.alerts.state"] ==
             {Gobusgo.Transit.FetchView, :apply_records_to_each,
              [[Gobusgo.Transit.AgencyAlertView, Gobusgo.Transit.StopAlertView]]}
  end

  test "the supervision tree is running" do
    assert is_pid(Process.whereis(Gobusgo.Supervisor))
  end

  test "the supervisor runs the publish-subscribe server, the views, the trip path cache and its builders, the ingestion processes, the tile archive's holder, the MCP answer cache and stop holds, and the HTTP endpoint" do
    children = Supervisor.which_children(Gobusgo.Supervisor)

    # which_children/1 lists the children last started first.
    assert Enum.reverse(for {id, pid, _type, _modules} <- children, is_pid(pid), do: id) == [
             Phoenix.PubSub.Supervisor,
             Gobusgo.Transit.AgencyView,
             Gobusgo.Transit.VehicleView,
             Gobusgo.Transit.RouteView,
             Gobusgo.Transit.RoutePathView,
             Gobusgo.Transit.StopView,
             Gobusgo.Transit.RouteScheduleView,
             Gobusgo.Transit.ArrivalView,
             Gobusgo.Transit.AgencyAlertView,
             Gobusgo.Transit.StopAlertView,
             Gobusgo.Gbfs.VehicleStatusView,
             Gobusgo.Gbfs.VehicleTypeView,
             Gobusgo.Gbfs.VehicleTiles,
             Gobusgo.Gtfs.FeedProgress,
             Gobusgo.Demand,
             Gobusgo.OneBusAway.RequestGate,
             Gobusgo.IngestionTaskSupervisor,
             GobusgoWeb.RouteStopTiles,
             Gobusgo.Routing.Snapshots,
             Gobusgo.Addresses,
             GobusgoWeb.Mcp.AnswerCache,
             GobusgoWeb.Mcp.StopHolds,
             GobusgoWeb.Endpoint,
             Gobusgo.SchedulerSupervisor
           ]
  end

  test "no high score is kept under test" do
    assert Gobusgo.Config.high_scores() == {:ok, %{kept: false}}
  end

  test "no source and no cleanup is scheduled under test" do
    assert Supervisor.which_children(Gobusgo.SchedulerSupervisor) == []
  end
end
