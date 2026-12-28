defmodule Gobusgo.Gtfs.Schedules do
  @moduledoc """
  The schedule of each route on each service date, from the trips and the
  stop times of a feed, as `Gobusgo.Transit.RouteScheduleRecords` publishes
  them. Everything here is pure.

  A route has a schedule for every date, one with no trips for a date none of
  its trips run on, so the schedule it had before is replaced. A trip is in
  the schedule of the date it starts on, its times past midnight included,
  and in that of each date its service runs on.
  https://gtfs.org/documentation/schedule/reference/#stop_timestxt — checked 2026-12-27
  """

  alias Gobusgo.Gtfs.Identifiers
  alias Gobusgo.Gtfs.ServiceCalendar
  alias Gobusgo.Gtfs.StopTimes
  alias Gobusgo.Transit.CompactSchedule

  @typedoc "What `Gobusgo.Transit.RouteScheduleRecords.build/1` takes beside the fetch."
  @type schedule :: %{
          route_id: String.t(),
          service_date: Date.t(),
          service_day_start_ms: non_neg_integer(),
          trips: [CompactSchedule.fetched_trip()]
        }

  @typedoc "A route by its published identifier, and its trips, none for one that has none."
  @type route :: %{id: String.t(), trips: [StopTimes.trip()]}

  @typedoc "A service day with the services that run on it."
  @type day :: %{
          date: Date.t(),
          start_ms: non_neg_integer(),
          service_ids: MapSet.t(ServiceCalendar.service_id())
        }

  @typedoc """
  `stop_times` holds the times of every trip whose service runs on one of
  `days`.
  """
  @type request :: %{
          feed_id: String.t(),
          routes: [route()],
          stop_times: StopTimes.t(),
          days: [day()]
        }

  @doc """
  The schedule of every route on every day, route by route in the order
  given, each route's in the order of the days, and its trips in the order of
  their identifiers. The stream unpacks the trips of one route and one day at
  a time, when it reaches them.
  """
  @spec stream(request()) :: Enumerable.t(schedule())
  def stream(%{feed_id: feed_id, routes: routes, stop_times: %{stop_ids: stop_ids}, days: days}) do
    stop_ids =
      stop_ids
      |> Tuple.to_list()
      |> Enum.map(&Identifiers.scoped(feed_id, &1))
      |> List.to_tuple()

    context = %{feed_id: feed_id, stop_ids: stop_ids}

    Stream.flat_map(routes, fn route -> Stream.map(days, &schedule(route, &1, context)) end)
  end

  defp schedule(%{id: route_id, trips: trips}, day, context) do
    %{
      route_id: route_id,
      service_date: day.date,
      service_day_start_ms: day.start_ms,
      trips:
        for(trip <- trips, trip.service_id in day.service_ids, do: trip(trip, route_id, context))
    }
  end

  defp trip(trip, route_id, %{feed_id: feed_id} = context) do
    %{
      id: Identifiers.scoped(feed_id, trip.id),
      route_id: route_id,
      headsign: trip.headsign,
      stop_times: StopTimes.stop_times(context, trip)
    }
  end
end
