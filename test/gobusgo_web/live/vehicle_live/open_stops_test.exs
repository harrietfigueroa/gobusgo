defmodule GobusgoWeb.VehicleLive.OpenStopsTest do
  # Verifies which events a page sends for the stops it has open as its clock
  # moves, in a region with no live arrival source: `updates/2` is called with
  # what the call before it kept, as a page calls it, under a clock the test
  # moves. The views it reads are global, hence the non-async case.
  use ExUnit.Case, async: false

  alias Gobusgo.Region
  alias Gobusgo.Test.Regions
  alias Gobusgo.Test.TransitSeeds
  alias GobusgoWeb.VehicleLive.OpenStops

  @moduletag capture_log: true

  @stop_id "art_7"
  @route_id "art_41"
  # Midnight in Washington DC, between Monday and Tuesday.
  @midnight ~U[2026-12-29 05:00:00Z]
  @monday ~D[2026-12-28]

  setup do
    TransitSeeds.restart_views()
    on_exit(&TransitSeeds.restart_views/0)
    Regions.put(Region.definition(:washington_dc))
    :ok = TransitSeeds.served_stop(@stop_id, [@route_id])
  end

  # Publishes the schedule of each day from Sunday, `day_offset` -1, to
  # Tuesday, 1, with the trips that call at the stop, each by its minutes
  # from midnight.
  defp publish(minutes_by_offset) do
    for day_offset <- -1..1 do
      calls =
        for minutes <- Map.get(minutes_by_offset, day_offset, []) do
          {"trip#{minutes}", @stop_id, DateTime.add(@midnight, minutes, :minute)}
        end

      date = Date.add(@monday, day_offset)
      :ok = TransitSeeds.schedule(%{route_id: @route_id, service_date: date, calls: calls})
    end
  end

  # The events of each check of a page that opens the stop at the first of
  # `minutes`, counted from midnight, and checks it again at the others.
  defp events_at(minutes) do
    {events, _open_stops} =
      Enum.map_reduce(minutes, %{@stop_id => nil}, fn minute, open_stops ->
        now = DateTime.add(@midnight, round(minute * 60), :second)
        request = %{open_stops: open_stops, stop_ids: [@stop_id]}

        %{events: events, open_stops: open_stops} =
          OpenStops.updates(request, clock: fn -> now end)

        {events, open_stops}
      end)

    events
  end

  test "a stop is sent once, and not again as its minutes count down" do
    publish(%{0 => [-10, 15]})

    assert [[%{arrivals: [%{minutes: 50}, %{minutes: 75}]}], [], []] =
             events_at([-60, -59.5, -30])
  end

  test "a stop is sent again once a departure has passed" do
    publish(%{0 => [-10, 15]})

    assert [[_sent], [%{arrivals: [%{trip_id: "trip15"}]}]] = events_at([-11, -9.5])
  end

  test "a stop is not sent again as the minutes of tomorrow's first departure count down" do
    publish(%{1 => [312]})

    assert [[%{schedule: %{kind: :first_tomorrow}}], []] = events_at([-60, -30])
  end

  test "local midnight sends a stop again with its new date, whose rows are the same" do
    publish(%{0 => [15]})

    assert [
             [%{arrivals: [%{trip_id: "trip15"}], schedule: %{date: "2026-12-28"}}],
             [%{arrivals: [%{trip_id: "trip15"}], schedule: %{date: "2026-12-29"}}],
             []
           ] = events_at([-1, 0, 1])
  end

  test "local midnight makes tomorrow's first departure one of today's" do
    publish(%{1 => [312, 330]})

    assert [
             [
               %{
                 arrivals: [],
                 schedule: %{kind: :first_tomorrow, departure: %{trip_id: "trip312"}}
               }
             ],
             [%{arrivals: [%{trip_id: "trip312"}, _next], schedule: %{kind: :departures}}]
           ] = events_at([-1, 0.5])
  end

  test "a day whose service is over after midnight waits for the schedule of the day after it" do
    publish(%{})

    assert [[%{schedule: %{kind: :none_left}}], [%{status: :waiting}]] = events_at([-1, 0.5])
  end
end
