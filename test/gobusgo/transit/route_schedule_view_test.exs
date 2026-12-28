defmodule Gobusgo.Transit.RouteScheduleViewTest do
  # Drives a view started for each test with records RouteScheduleRecords
  # builds from the fetch Gobusgo.Test.ScheduleFetch writes out, and reads
  # what it holds through its readers, the way a reader of the application's
  # view does.
  use ExUnit.Case, async: true

  import ExUnit.CaptureLog

  alias Gobusgo.Test.ScheduleFetch
  alias Gobusgo.Transit.RouteScheduleRecords
  alias Gobusgo.Transit.RouteScheduleView

  @moduletag capture_log: true

  setup context do
    view = Module.concat(__MODULE__, "View#{context.line}")
    start_supervised!({RouteScheduleView, name: view, route_count_max: 8})
    %{view: view}
  end

  defp value(service_date) do
    RouteScheduleRecords.build(ScheduleFetch.fetch(%{service_date: service_date})).value
  end

  test "holds a route's schedule on the service date of its record", %{view: view} do
    :ok = RouteScheduleView.apply_records(view, [value(~D[2026-11-07])])

    assert %{id: "19_41", service_date: ~D[2026-11-07], schedule: %{stop_time_count: 64}} =
             RouteScheduleView.schedule(view, "19_41", ~D[2026-11-07])
  end

  test "gives the request of a held schedule, and nil for a date it does not hold", %{view: view} do
    :ok = RouteScheduleView.apply_records(view, [value(~D[2026-11-07])])
    %{request_id: request_id} = RouteScheduleView.schedule(view, "19_41", ~D[2026-11-07])

    assert RouteScheduleView.request_id(view, "19_41", ~D[2026-11-07]) == request_id
    assert RouteScheduleView.request_id(view, "19_41", ~D[2026-11-08]) == nil
  end

  test "gives no request while the view is not running" do
    assert RouteScheduleView.request_id(__MODULE__.Absent, "19_41", ~D[2026-11-07]) == nil
  end

  test "returns nil for a date it does not hold", %{view: view} do
    :ok = RouteScheduleView.apply_records(view, [value(~D[2026-11-07])])

    assert RouteScheduleView.schedule(view, "19_41", ~D[2026-11-08]) == nil
  end

  test "holds the latest three service dates of a route", %{view: view} do
    values = Enum.map(6..9, &value(Date.new!(2026, 11, &1)))

    :ok = RouteScheduleView.apply_records(view, values)

    assert RouteScheduleView.service_dates(view, "19_41") ==
             [~D[2026-11-07], ~D[2026-11-08], ~D[2026-11-09]]

    assert RouteScheduleView.schedule(view, "19_41", ~D[2026-11-06]) == nil
  end

  test "knows the dates it holds and the dates noted as attempted", %{view: view} do
    :ok = RouteScheduleView.apply_records(view, [value(~D[2026-11-07])])
    :ok = RouteScheduleView.note_attempt(view, %{route_id: "19_41", service_date: ~D[2026-11-08]})
    :ok = RouteScheduleView.note_attempt(view, %{route_id: "1_A", service_date: ~D[2026-11-08]})

    assert RouteScheduleView.known_dates(view) == %{
             "19_41" => [~D[2026-11-07], ~D[2026-11-08]],
             "1_A" => [~D[2026-11-08]]
           }
  end

  test "knows a date once whether it is held, attempted, or both", %{view: view} do
    :ok = RouteScheduleView.apply_records(view, [value(~D[2026-11-07])])
    :ok = RouteScheduleView.note_attempt(view, %{route_id: "19_41", service_date: ~D[2026-11-07]})

    assert RouteScheduleView.known_dates(view) == %{"19_41" => [~D[2026-11-07]]}
  end

  test "counts the routes, schedules, trips, and stop times it holds", %{view: view} do
    :ok = RouteScheduleView.apply_records(view, [value(~D[2026-11-07]), value(~D[2026-11-08])])

    assert RouteScheduleView.counts(view) ==
             %{route_count: 1, schedule_count: 2, trip_count: 4, stop_time_count: 128}
  end

  test "skips a value that is not a record and logs the count", %{view: view} do
    log = capture_log(fn -> :ok = RouteScheduleView.apply_records(view, ["not a record"]) end)

    assert log =~ "Route schedule view skipped invalid records"
    assert RouteScheduleView.counts(view).schedule_count == 0
  end

  test "returns every route's schedule on one service date", %{view: view} do
    :ok = RouteScheduleView.apply_records(view, [value(~D[2026-11-07]), value(~D[2026-11-08])])

    assert [%{id: "19_41", service_date: ~D[2026-11-08]}] =
             RouteScheduleView.schedules_on(view, ~D[2026-11-08])

    assert RouteScheduleView.schedules_on(view, ~D[2026-11-09]) == []
  end

  test "returns the identifier of every route it holds a schedule of on one service date", %{
    view: view
  } do
    :ok = RouteScheduleView.apply_records(view, [value(~D[2026-11-07]), value(~D[2026-11-08])])

    assert RouteScheduleView.route_ids_on(view, ~D[2026-11-08]) == ["19_41"]
    assert RouteScheduleView.route_ids_on(view, ~D[2026-11-09]) == []
  end

  test "returns every service date it holds a schedule of", %{view: view} do
    :ok = RouteScheduleView.apply_records(view, [value(~D[2026-11-08]), value(~D[2026-11-07])])

    assert RouteScheduleView.held_dates(view) == [~D[2026-11-07], ~D[2026-11-08]]
  end

  test "reads as empty while the view is not running" do
    assert RouteScheduleView.schedule(NotRunning, "19_41", ~D[2026-11-07]) == nil
    assert RouteScheduleView.service_dates(NotRunning, "19_41") == []
    assert RouteScheduleView.known_dates(NotRunning) == %{}

    assert RouteScheduleView.counts(NotRunning) ==
             %{route_count: 0, schedule_count: 0, trip_count: 0, stop_time_count: 0}
  end
end
