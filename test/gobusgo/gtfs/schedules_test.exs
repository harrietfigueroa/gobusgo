defmodule Gobusgo.Gtfs.SchedulesTest do
  # Verifies the schedule each route is given on each service date, on small
  # feeds written out by hand. Every feed here is `art`, its dates are Sunday
  # the 27th, Monday the 28th, and Tuesday the 29th of December 2026, its
  # services are `Weekday` and `Sunday`, and `Weekday` is removed on the 29th.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs.Schedules
  alias Gobusgo.Gtfs.ServiceCalendar
  alias Gobusgo.Gtfs.ServiceDays
  alias Gobusgo.Gtfs.StopTimes
  alias Gobusgo.Gtfs.Trips

  @sunday ~D[2026-12-27]
  @monday ~D[2026-12-28]
  @tuesday ~D[2026-12-29]
  @service_days ServiceDays.wanted(~U[2026-12-28 17:00:00Z], "America/New_York")

  @calendar """
  service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
  Weekday,1,1,1,1,1,0,0,20261005,20271231
  Sunday,0,0,0,0,0,0,1,20261005,20271231
  """
  @exceptions "service_id,date,exception_type\nWeekday,20261229,2\n"
  @trips_header "trip_id,route_id,service_id,trip_headsign,direction_id,shape_id\n"
  @stop_times_header "trip_id,arrival_time,departure_time,stop_id,stop_sequence,stop_headsign,pickup_type,drop_off_type\n"

  @weekday_trip "300,41,Weekday,Ballston,0,S1\n"
  @weekday_times [
    "300,12:00:00,12:01:00,A,1,Clarendon,0,1\n",
    "300,12:10:00,12:10:00,B,2,Clarendon,1,0\n"
  ]

  defp schedules(trip_rows, stop_time_rows, route_ids \\ ["41"]) do
    chunks = %{
      "calendar.txt" => [@calendar],
      "calendar_dates.txt" => [@exceptions],
      "trips.txt" => [@trips_header | trip_rows],
      "stop_times.txt" => [@stop_times_header | stop_time_rows]
    }

    {:ok, calendar} = ServiceCalendar.read(chunks)
    {:ok, trips} = Trips.read(chunks)

    days =
      for day <- @service_days do
        Map.put(day, :service_ids, ServiceCalendar.active_service_ids(calendar, day.date))
      end

    service_ids = Enum.reduce(days, MapSet.new(), &MapSet.union(&1.service_ids, &2))

    {:ok, stop_times} =
      StopTimes.read(%{chunks: chunks, trips: trips, service_ids: service_ids})

    routes =
      for route_id <- route_ids do
        %{id: "art_" <> route_id, trips: Map.get(stop_times.trips_by_route, route_id, [])}
      end

    %{feed_id: "art", routes: routes, stop_times: stop_times, days: days}
    |> Schedules.stream()
    |> Enum.to_list()
  end

  # The one trip of the date in a feed of one route.
  defp trip_on(schedules, date) do
    %{trips: [trip]} = Enum.find(schedules, &(&1.service_date == date))
    trip
  end

  defp trip_ids(schedules) do
    for schedule <- schedules, into: %{} do
      {{schedule.route_id, schedule.service_date}, Enum.map(schedule.trips, & &1.id)}
    end
  end

  test "every route has a schedule for each date, the earliest first" do
    schedules = schedules([@weekday_trip], @weekday_times, ["41", "42"])

    assert Enum.map(schedules, &{&1.route_id, &1.service_date}) == [
             {"art_41", @sunday},
             {"art_41", @monday},
             {"art_41", @tuesday},
             {"art_42", @sunday},
             {"art_42", @monday},
             {"art_42", @tuesday}
           ]
  end

  test "a schedule holds the trips of its route whose service runs on its date" do
    trip_rows = [@weekday_trip, "301,41,Sunday,,0,\n", "302,42,Weekday,,0,\n"]

    stop_time_rows =
      for id <- ["301", "302"], {stop_id, sequence} <- [{"A", 1}, {"B", 2}] do
        "#{id},12:00:00,12:00:00,#{stop_id},#{sequence},,,\n"
      end

    schedules = schedules(trip_rows, @weekday_times ++ stop_time_rows, ["41", "42"])

    assert trip_ids(schedules) == %{
             {"art_41", @sunday} => ["art_301"],
             {"art_41", @monday} => ["art_300"],
             {"art_41", @tuesday} => [],
             {"art_42", @sunday} => [],
             {"art_42", @monday} => ["art_302"],
             {"art_42", @tuesday} => []
           }
  end

  test "a schedule's times count from the start of its date" do
    schedules = schedules([@weekday_trip], @weekday_times)

    assert Map.new(schedules, &{&1.service_date, &1.service_day_start_ms}) ==
             Map.new(@service_days, &{&1.date, &1.start_ms})
  end

  test "a trip has its route, its headsign, and its stop times" do
    assert [@weekday_trip] |> schedules(@weekday_times) |> trip_on(@monday) == %{
             id: "art_300",
             route_id: "art_41",
             headsign: "Ballston",
             stop_times: [
               %{
                 stop_id: "art_A",
                 arrival_s: 43_200,
                 departure_s: 43_260,
                 arrival_enabled: false,
                 departure_enabled: true
               },
               %{
                 stop_id: "art_B",
                 arrival_s: 43_800,
                 departure_s: 43_800,
                 arrival_enabled: true,
                 departure_enabled: false
               }
             ]
           }
  end

  test "a trip without a headsign has none, whatever its stops say" do
    schedules = schedules(["300,41,Weekday,,0,S1\n"], @weekday_times)
    assert %{headsign: nil} = trip_on(schedules, @monday)
  end

  test "a trip past midnight stays on the date it starts on" do
    stop_time_rows = ["300,23:50:00,23:50:00,A,1,,,\n", "300,25:10:00,25:10:00,B,2,,,\n"]
    schedules = schedules([@weekday_trip], stop_time_rows)

    assert %{stop_times: [_first, %{arrival_s: 90_600}]} = trip_on(schedules, @monday)
    assert %{{"art_41", @tuesday} => []} = trip_ids(schedules)
  end

  test "a loop keeps each visit to a stop" do
    stop_time_rows =
      for {stop_id, sequence} <- [{"A", 1}, {"B", 2}, {"A", 3}] do
        "300,12:0#{sequence}:00,12:0#{sequence}:00,#{stop_id},#{sequence},,,\n"
      end

    %{stop_times: stop_times} = [@weekday_trip] |> schedules(stop_time_rows) |> trip_on(@monday)
    assert Enum.map(stop_times, & &1.stop_id) == ["art_A", "art_B", "art_A"]
  end
end
