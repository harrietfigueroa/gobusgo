defmodule Gobusgo.OneBusAway.ArrivalTranslation do
  @source "/gobusgo/processor/oba/arrivals-and-departures-for-stop"

  @moduledoc """
  What a stored `arrivals-and-departures-for-stop` fetch says in the terms
  of the application: the fetch `Gobusgo.Transit.ArrivalRecords` publishes,
  whose record names `#{@source}` as its `source`. The situations the
  response references are the alerts of the stop, which
  `Gobusgo.Transit.AlertRecords` publishes under the same `source`.
  Everything here is pure.

  The start of the service day is the arrival's `serviceDate`. The
  predictions and the vehicle's deviation are those
  `Gobusgo.OneBusAway.Arrivals` keeps, less the deviation of an arrival that
  names no vehicle, for which the source can send a trip status with a
  deviation of `0`.
  """

  alias Gobusgo.OneBusAway.RawArrivalResponse
  alias Gobusgo.OneBusAway.Situations
  alias Gobusgo.Transit.AlertRecords
  alias Gobusgo.Transit.ArrivalRecords

  @published_fields [
    :trip_id,
    :stop_sequence,
    :route_id,
    :route_short_name,
    :route_long_name,
    :trip_headsign,
    :arrival_enabled,
    :scheduled_arrival_time_ms,
    :scheduled_departure_time_ms,
    :predicted_arrival_time_ms,
    :predicted_departure_time_ms,
    :vehicle_id
  ]

  @doc "Returns the fetch whose record publishes the arrivals of `parsed`."
  @spec record_fetch(RawArrivalResponse.parsed()) :: ArrivalRecords.fetch()
  def record_fetch(%{arrivals: arrivals} = parsed) do
    %{
      stop_id: parsed.stop_id,
      source: @source,
      request_id: parsed.request_id,
      fetched_at: parsed.fetched_at,
      arrivals: Enum.map(arrivals, &record_arrival/1)
    }
  end

  defp record_arrival(arrival) do
    arrival
    |> Map.take(@published_fields)
    |> Map.put(:service_day_start_ms, arrival.service_date_ms)
    |> Map.put(:vehicle_schedule_deviation_seconds, vehicle_deviation_seconds(arrival))
  end

  defp vehicle_deviation_seconds(%{vehicle_id: nil}), do: nil

  defp vehicle_deviation_seconds(%{vehicle_schedule_deviation_seconds: deviation_seconds}) do
    deviation_seconds
  end

  @doc "Returns the fetch whose record publishes the situations of `parsed` as the stop's alerts."
  @spec alert_fetch(RawArrivalResponse.parsed()) :: AlertRecords.fetch()
  def alert_fetch(%{situations: situations} = parsed) do
    %{
      scope: :stop,
      id: parsed.stop_id,
      source: @source,
      request_id: parsed.request_id,
      fetched_at: parsed.fetched_at,
      alerts: Enum.map(situations, &Situations.alert/1)
    }
  end
end
