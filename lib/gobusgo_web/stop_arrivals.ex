defmodule GobusgoWeb.StopArrivals do
  @arrival_count_max 8
  @ms_per_second 1_000
  @ms_per_minute 60_000

  @moduledoc """
  What a map page shows of the arrivals at one stop: `arrivals/1` from the
  stop's fetch in the arrivals view and the vehicles the vehicle view holds
  now, and `scheduled/1`, for a region with no live arrival source, from the
  schedules' next departures. Everything here is pure, so what a page shows
  is a function of those and the time it is.

  An arrival's time is its arrival at the stop, or its departure where
  riders cannot arrive on it, which is a trip's first stop. The time is the
  source's prediction when the fetch holds one and the schedule otherwise.

  A prediction is moved by the change in its vehicle's schedule deviation
  since the fetch (decided in GOB-158): a vehicle that is two minutes later
  now than it was at the fetch arrives two minutes later. That needs the
  vehicle's deviation on the arrival's trip at the fetch and the vehicle
  serving the same trip now; an arrival that lacks either keeps its time.

  An arrival's headsign is the source's, without the route's short name
  where the headsign starts with it: "578 Puyallup" on route 578 is
  "Puyallup".

  An arrival whose time has passed is left out. The source lists a trip
  twice when it matches two vehicles to it, and the sooner of the two is
  shown. At most #{@arrival_count_max} arrivals are shown, the soonest
  first.

  A schedule's departures become the same rows, none of them predicted, and
  the answer says by its `schedule` that it comes from the schedules and
  what they hold for the rest of today and for tomorrow.
  """

  alias Gobusgo.Transit.ArrivalRecords
  alias Gobusgo.Transit.StopDepartures
  alias Gobusgo.Transit.VehicleView

  @typedoc """
  One arrival a page shows. `route` is the route's short name, or its long
  name when it has no short name, and `color` the route's CSS color, or
  `nil` for a route with none. `headsign` is the trip's, without a
  leading short name of the route. `minutes` is the whole minutes until the
  arrival at the time the line was made, `time_ms` the arrival's time in
  Unix milliseconds, from which a page counts the minutes down itself, and
  `predicted` says whether the time is a prediction or the schedule.
  `trip_id` is the arrival's trip and `scheduled_ms` its scheduled time in
  Unix milliseconds, the arrival's, or the departure's where the stop is
  only departed from, so a page can tell which trip an arrival is and how
  late it runs. `vehicle_id` is the identifier of the vehicle that serves a
  predicted arrival, which a page follows on the map, and `nil` for an arrival
  that holds only its schedule or names no vehicle.
  """
  @type line :: %{
          route: String.t() | nil,
          color: String.t() | nil,
          headsign: String.t() | nil,
          minutes: non_neg_integer(),
          time_ms: integer(),
          predicted: boolean(),
          trip_id: String.t() | nil,
          vehicle_id: String.t() | nil,
          scheduled_ms: integer()
        }

  @typedoc """
  What the schedules hold for a stop on `date`, today in the region's
  `time_zone`, as an ISO 8601 date.

    * `:departures` — departures are left today, and the answer's
      `arrivals` holds them. It is empty for every other kind.
    * `:first_tomorrow` — none is left today, and `departure` is
      tomorrow's first.
    * `:none_left` — none is left today and tomorrow has none.
    * `:no_route` — no route serves the stop.
  """
  @type schedule ::
          %{
            kind: :departures | :none_left | :no_route,
            time_zone: Calendar.time_zone(),
            date: String.t()
          }
          | %{
              kind: :first_tomorrow,
              time_zone: Calendar.time_zone(),
              date: String.t(),
              departure: line()
            }

  @typedoc """
  What a page shows for a stop: that its arrivals are awaited, that the stop
  is not known, the arrivals of a fetch that is `age_minutes` old, or what
  the schedules hold.
  """
  @type t ::
          %{stop_id: String.t(), status: :waiting | :refused}
          | %{
              stop_id: String.t(),
              status: :arrivals,
              age_minutes: non_neg_integer(),
              arrivals: [line()]
            }
          | %{
              stop_id: String.t(),
              status: :arrivals,
              arrivals: [line()],
              schedule: schedule()
            }

  @doc "The most arrivals shown for one stop."
  @spec arrival_count_max() :: pos_integer()
  def arrival_count_max, do: @arrival_count_max

  @doc "What a page shows for a stop whose fetch, or whose schedules, are still awaited."
  @spec waiting(String.t()) :: t()
  def waiting(stop_id) when is_binary(stop_id), do: %{stop_id: stop_id, status: :waiting}

  @doc "What a page shows for a stop that is not known."
  @spec refused(String.t()) :: t()
  def refused(stop_id) when is_binary(stop_id), do: %{stop_id: stop_id, status: :refused}

  @doc """
  Returns the vehicles whose deviation now can move an arrival of `fetch`:
  each vehicle of an arrival that holds a prediction and the vehicle's
  deviation at the fetch, once, sorted.
  """
  @spec vehicle_ids(ArrivalRecords.decoded()) :: [String.t()]
  def vehicle_ids(%{arrivals: arrivals}) when is_list(arrivals) do
    vehicle_ids =
      for %{"vehicleId" => vehicle_id} = arrival <- arrivals,
          is_binary(vehicle_id),
          is_integer(arrival["vehicleScheduleDeviationSeconds"]) do
        vehicle_id
      end

    vehicle_ids |> Enum.uniq() |> Enum.sort()
  end

  @doc """
  Returns what a page shows at `now` for `fetch`, a stop's fetch in the
  arrivals view. `vehicles` holds, by identifier, the vehicles of
  `vehicle_ids/1` that the vehicle view holds now, and `route_colors` the
  CSS color of each route, by identifier, that the route view gives one.
  """
  @spec arrivals(%{
          fetch: ArrivalRecords.decoded(),
          vehicles: %{String.t() => VehicleView.State.vehicle()},
          route_colors: %{String.t() => String.t()},
          now: DateTime.t()
        }) :: t()
  def arrivals(%{
        fetch: %{id: stop_id} = fetch,
        vehicles: vehicles,
        route_colors: route_colors,
        now: %DateTime{} = now
      })
      when is_binary(stop_id) and is_map(vehicles) and is_map(route_colors) do
    now_ms = DateTime.to_unix(now, :millisecond)
    fetched_at_ms = DateTime.to_unix(fetch.fetched_at, :millisecond)

    lines =
      fetch.arrivals
      |> Enum.map(&timed(&1, vehicles, route_colors))
      |> Enum.filter(fn %{time_ms: time_ms} -> time_ms >= now_ms end)
      |> Enum.sort_by(& &1.time_ms)
      |> Enum.uniq_by(& &1.key)
      |> Enum.take(@arrival_count_max)
      |> Enum.map(&line(&1, now_ms))

    %{
      stop_id: stop_id,
      status: :arrivals,
      age_minutes: div(max(now_ms - fetched_at_ms, 0), @ms_per_minute),
      arrivals: lines
    }
  end

  @doc """
  Returns what a page shows at `now` for the stop `stop_id` by `next`, the
  stop's next departures at that time, and `waiting/1` where a schedule they
  need is not held. `routes` holds the route view's routes and
  `route_colors` their CSS colors, both by identifier; a route that `routes`
  lacks has no name. `today` is the date in `time_zone` at `now`.
  """
  @spec scheduled(%{
          stop_id: String.t(),
          next: StopDepartures.t(),
          routes: %{String.t() => map()},
          route_colors: %{String.t() => String.t()},
          time_zone: Calendar.time_zone(),
          today: Date.t(),
          now: DateTime.t()
        }) :: t()
  def scheduled(%{stop_id: stop_id, next: %{kind: :not_held}}), do: waiting(stop_id)

  def scheduled(%{stop_id: stop_id, next: next, today: %Date{} = today} = request)
      when is_binary(stop_id) do
    schedule = %{
      kind: next.kind,
      time_zone: request.time_zone,
      date: Date.to_iso8601(today)
    }

    {departures, schedule} =
      case next do
        %{kind: :departures, departures: departures} ->
          {departures, schedule}

        %{kind: :first_tomorrow, departure: departure} ->
          {[], Map.put(schedule, :departure, scheduled_line(departure, request))}

        %{kind: kind} when kind in [:none_left, :no_route] ->
          {[], schedule}
      end

    %{
      stop_id: stop_id,
      status: :arrivals,
      arrivals: Enum.map(departures, &scheduled_line(&1, request)),
      schedule: schedule
    }
  end

  defp scheduled_line(%{route_id: route_id, time_ms: time_ms} = departure, request) do
    route = Map.get(request.routes, route_id, %{})

    named = %{
      "routeShortName" => route["shortName"],
      "routeLongName" => route["longName"],
      "tripHeadsign" => departure.headsign
    }

    timed = %{
      trip_id: departure.trip_id,
      vehicle_id: nil,
      scheduled_ms: time_ms,
      time_ms: time_ms,
      predicted: false,
      route: route_name(named),
      color: Map.get(request.route_colors, route_id),
      headsign: headsign(named)
    }

    line(timed, DateTime.to_unix(request.now, :millisecond))
  end

  defp timed(arrival, vehicles, route_colors) do
    {scheduled_ms, predicted_ms} = times(arrival)

    time_ms =
      case predicted_ms do
        nil -> scheduled_ms
        predicted_ms -> predicted_ms + deviation_change_ms(arrival, vehicles)
      end

    %{
      key: {arrival["tripId"], arrival["serviceDayStartMs"], arrival["stopSequence"]},
      trip_id: arrival["tripId"],
      vehicle_id: live_vehicle_id(arrival, predicted_ms),
      scheduled_ms: scheduled_ms,
      time_ms: time_ms,
      predicted: predicted_ms != nil,
      route: route_name(arrival),
      color: Map.get(route_colors, arrival["routeId"]),
      headsign: headsign(arrival)
    }
  end

  # Some agencies start a headsign with the route's short name, as in
  # "578 Puyallup" on route 578, which a page shows beside the headsign.
  defp headsign(%{"routeShortName" => short_name, "tripHeadsign" => headsign})
       when is_binary(short_name) and is_binary(headsign) do
    case String.split(headsign, " ", parts: 2) do
      [^short_name, destination] ->
        case String.trim(destination) do
          "" -> headsign
          destination -> destination
        end

      _other ->
        headsign
    end
  end

  defp headsign(%{"tripHeadsign" => headsign}), do: headsign

  defp times(%{"arrivalEnabled" => true} = arrival) do
    {arrival["scheduledArrivalTimeMs"], arrival["predictedArrivalTimeMs"]}
  end

  defp times(%{"arrivalEnabled" => false} = arrival) do
    {arrival["scheduledDepartureTimeMs"], arrival["predictedDepartureTimeMs"]}
  end

  # How much later the arrival's vehicle is now than it was at the fetch,
  # and zero for an arrival whose vehicle's deviation is not known at both
  # times on the arrival's trip.
  defp deviation_change_ms(%{"vehicleScheduleDeviationSeconds" => nil}, _vehicles), do: 0

  defp deviation_change_ms(%{"vehicleScheduleDeviationSeconds" => fetched} = arrival, vehicles)
       when is_integer(fetched) do
    case Map.get(vehicles, arrival["vehicleId"]) do
      %{"activeTripId" => trip_id, "scheduleDeviationSeconds" => current}
      when is_integer(current) ->
        case trip_id == arrival["tripId"] do
          true -> (current - fetched) * @ms_per_second
          false -> 0
        end

      _other ->
        0
    end
  end

  defp route_name(%{"routeShortName" => short_name, "routeLongName" => long_name}) do
    case short_name do
      nil -> long_name
      short_name when is_binary(short_name) -> short_name
    end
  end

  defp line(%{time_ms: time_ms} = timed, now_ms) do
    %{
      route: timed.route,
      color: timed.color,
      headsign: timed.headsign,
      minutes: div(time_ms - now_ms, @ms_per_minute),
      time_ms: time_ms,
      predicted: timed.predicted,
      trip_id: timed.trip_id,
      vehicle_id: timed.vehicle_id,
      scheduled_ms: timed.scheduled_ms
    }
  end

  # A scheduled arrival has no live vehicle to follow, whatever vehicle the
  # feed names beside it.
  defp live_vehicle_id(%{"vehicleId" => vehicle_id}, predicted_ms)
       when is_binary(vehicle_id) and vehicle_id != "" and predicted_ms != nil, do: vehicle_id

  defp live_vehicle_id(_arrival, _predicted_ms), do: nil
end
