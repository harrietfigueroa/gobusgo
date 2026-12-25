defmodule Gobusgo.Transit.VehicleViewInProcessTest do
  # Publishes the records of one fetch through the publisher the application
  # configures and reads the application's vehicle view back. Each test
  # restarts that view, which is global state, hence the non-async case.
  use ExUnit.Case, async: false

  alias Gobusgo.Transit.VehicleRecords
  alias Gobusgo.Transit.VehicleView
  alias Gobusgo.Publisher

  @moduletag capture_log: true

  setup do
    restart_view()
    on_exit(&restart_view/0)
  end

  defp restart_view do
    :ok = Supervisor.terminate_child(Gobusgo.Supervisor, VehicleView)
    {:ok, _pid} = Supervisor.restart_child(Gobusgo.Supervisor, VehicleView)
  end

  test "records published to the vehicle state topic become the view's current fetch" do
    %{vehicles: vehicles, manifest: manifest} =
      VehicleRecords.build(%{
        agency_id: "1",
        source: "/gobusgo/processor/test/vehicles",
        fetched_at: ~U[2026-10-02 03:15:00Z],
        request_id: "0199c4a2-7e1b-7a3f-9d20-000000000001",
        vehicles: [
          %{
            id: "1_4207",
            active_trip_id: nil,
            route_id: nil,
            route_short_name: nil,
            route_long_name: nil,
            trip_headsign: nil,
            position: nil,
            heading_degrees: nil,
            last_known_location: nil,
            last_location_update_time_ms: nil,
            predicted: nil,
            schedule_deviation_seconds: nil,
            next_stop_id: nil,
            next_stop_time_offset_seconds: nil,
            service_day_start_ms: nil
          }
        ]
      })

    assert Publisher.publish(vehicles ++ [manifest], []) == :ok

    assert [%{agency_id: "1", vehicle_ids: ["1_4207"]}] = VehicleView.current(VehicleView)
  end
end
