defmodule Gobusgo.Transit.StopDepartures do
  @departure_count_limit 100
  @ms_per_second 1_000

  @moduledoc """
  A stop's next departures by the schedules of the routes that serve it.
  Everything here is pure, so the answer is a function of the schedules held,
  the date, and the time.

  A departure is one visit of a trip to the stop that a rider can board:

    * A trip's final stop time is none, whatever its flags say, since a
      source can let riders board where a trip ends.
    * A stop time where riders cannot board is none.
    * A trip that serves the stop twice has a departure at each visit.
    * A trip that the schedules of two of the routes list has one under each.

  Its time is the one a live arrival is shown with: the trip's arrival at the
  stop, or its departure from it where riders cannot arrive. That rule says
  nothing of boarding. A departure whose time has passed is left out, so a
  trip that waits at the stop is gone once it has arrived.

  ## Which dates count

  Today is the date in the region's zone. A trip past midnight belongs to the
  service date it starts on, so the departures left today are those of
  today's service date and of the one before it. At 11:50 pm a bus of today's
  service date that calls at 12:15 am is among them, and one of tomorrow's
  service date is not.

  ## What a schedule that is not held does

  A schedule without trips is held, and says that its route does not run on
  its date. Of one that is not held nothing is known, and a list that lacks a
  route misleads a rider, so an answer is given only when no schedule that is
  missing can change it:

    * The departures left, and that none is left, need the schedules of every
      route for today and for yesterday. Yesterday's are needed at every hour,
      since the records put no bound on how long after midnight a trip runs.
    * What tomorrow holds needs every route's schedule for tomorrow as well.
      The departures left today do not, and are given without it.

  Every other answer is `:not_held`, that of a stop with no departure left
  today and a route without tomorrow's schedule among them.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Transit.CompactSchedule
  alias Gobusgo.Transit.RouteScheduleRecords

  @typedoc """
  One departure. `route_id` is the route whose schedule lists the trip,
  `headsign` is `nil` where the source has none, `time_ms` is the instant in
  Unix milliseconds, and `service_date` is the date the trip starts on, the
  day before that of the instant for a trip past midnight.
  """
  @type departure :: %{
          trip_id: String.t(),
          route_id: String.t(),
          headsign: String.t() | nil,
          time_ms: integer(),
          service_date: Date.t()
        }

  @typedoc """
    * `:departures` — the departures left today, the soonest first.
    * `:first_tomorrow` — none is left today, and `departure` is the first of
      tomorrow's service date.
    * `:none_left` — none is left today and tomorrow has none. Today can have
      had some.
    * `:not_held` — a schedule the answer needs is not held.
    * `:no_route` — no route serves the stop.
  """
  @type t ::
          %{kind: :departures, departures: [departure(), ...]}
          | %{kind: :first_tomorrow, departure: departure()}
          | %{kind: :none_left}
          | %{kind: :not_held}
          | %{kind: :no_route}

  @typedoc """
  `route_ids` names every route that serves the stop, once each. `schedules`
  holds what is held of them for `today`, the date in the region's zone at
  `now`, and for the day before and the day after it, in any order.
  """
  @type request :: %{
          stop_id: String.t(),
          route_ids: [String.t()],
          schedules: [RouteScheduleRecords.decoded()],
          today: Date.t(),
          now: DateTime.t(),
          departure_count_max: pos_integer()
        }

  @doc "The most departures `next/1` can be asked for."
  @spec departure_count_limit() :: pos_integer()
  def departure_count_limit, do: @departure_count_limit

  @doc """
  Returns what is known at `request.now` of the next departures, at most
  `request.departure_count_max` of them, which is 1 to
  #{@departure_count_limit}. Departures at one instant are in the order of
  their route, trip, and visit.
  """
  @spec next(request()) :: t()
  def next(%{route_ids: route_ids, departure_count_max: count_max} = request) do
    Assert.condition(
      count_max in 1..@departure_count_limit,
      "departure count must be 1 to #{@departure_count_limit}, got: #{inspect(count_max)}"
    )

    Assert.condition(
      Enum.uniq(route_ids) == route_ids,
      "a stop's routes must be named once each, got: #{inspect(route_ids)}"
    )

    case route_ids do
      [] -> %{kind: :no_route}
      [_route_id | _route_ids] -> today(request)
    end
  end

  defp today(%{today: %Date{} = today} = request) do
    case schedules_on(request, [Date.add(today, -1), today]) do
      :not_held ->
        %{kind: :not_held}

      {:held, schedules} ->
        case soonest(schedules, request, request.departure_count_max) do
          [] -> tomorrow(request)
          departures -> %{kind: :departures, departures: departures}
        end
    end
  end

  defp tomorrow(%{today: today} = request) do
    case schedules_on(request, [Date.add(today, 1)]) do
      :not_held ->
        %{kind: :not_held}

      {:held, schedules} ->
        case soonest(schedules, request, 1) do
          [] -> %{kind: :none_left}
          [departure] -> %{kind: :first_tomorrow, departure: departure}
        end
    end
  end

  # The schedule of every route on every one of `dates`, or that one of them
  # is not held.
  defp schedules_on(%{route_ids: route_ids, schedules: schedules}, dates) do
    wanted = for route_id <- route_ids, date <- dates, into: MapSet.new(), do: {route_id, date}
    held = Map.new(schedules, &{{&1.id, &1.service_date}, &1})
    schedules = held |> Map.take(MapSet.to_list(wanted)) |> Map.values()

    if length(schedules) == MapSet.size(wanted) do
      {:held, schedules}
    else
      :not_held
    end
  end

  defp soonest(schedules, %{stop_id: stop_id, now: %DateTime{} = now}, count_max) do
    scan = %{stop_id: stop_id, now_ms: DateTime.to_unix(now, :millisecond), count_max: count_max}
    {_count, latest_first} = Enum.reduce(schedules, {0, []}, &scan_schedule(&1, &2, scan))
    for {_order, departure} <- Enum.reverse(latest_first), do: departure
  end

  # `kept` is a count and that many departures, each under the key they are
  # ordered by, the latest first, so a later one is refused by one comparison.
  defp scan_schedule(%{schedule: schedule} = fetch, kept, scan) do
    case CompactSchedule.fetch_stop_index(schedule, scan.stop_id) do
      :error ->
        kept

      {:ok, stop_index} ->
        for trip <- schedule.trips,
            visit <- CompactSchedule.visits(trip, stop_index),
            visit.boarding and not visit.final,
            time_ms = schedule.service_day_start_ms + shown_s(visit) * @ms_per_second,
            time_ms >= scan.now_ms,
            reduce: kept do
          kept ->
            departure = %{
              trip_id: trip.id,
              route_id: fetch.id,
              headsign: trip.headsign,
              time_ms: time_ms,
              service_date: fetch.service_date
            }

            keep(kept, {{time_ms, fetch.id, trip.id, visit.sequence}, departure}, scan.count_max)
        end
    end
  end

  defp shown_s(%{alighting: true, arrival_s: arrival_s}), do: arrival_s
  defp shown_s(%{alighting: false, departure_s: departure_s}), do: departure_s

  defp keep({count, latest_first}, entry, count_max) when count < count_max do
    {count + 1, insert(latest_first, entry)}
  end

  defp keep({count, [{latest_order, _latest} | sooner]} = kept, {order, _} = entry, _count_max) do
    if order < latest_order do
      {count, insert(sooner, entry)}
    else
      kept
    end
  end

  defp insert(latest_first, {order, _departure} = entry) do
    {later, sooner} = Enum.split_while(latest_first, fn {other, _departure} -> other > order end)
    later ++ [entry | sooner]
  end
end
