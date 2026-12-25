defmodule Gobusgo.OneBusAway.VehicleTranslation do
  @source "/gobusgo/processor/oba/vehicles-for-agency"
  @degrees_per_turn 360

  # An orientation is an angle in degrees where 0 is east and 90 is north, so
  # north is this many degrees.
  # https://developer.onebusaway.org/api/where/elements/trip-status — checked 2026-12-25
  @north_orientation_degrees 90

  @moduledoc """
  What a stored `vehicles-for-agency` fetch says in the terms of the
  application: the fetch `Gobusgo.Transit.VehicleRecords` publishes, whose
  records name `#{@source}` as their `source`, and the fetch
  `Gobusgo.Pace` learns from. The situations the response references are
  the alerts of the agency, which `Gobusgo.Transit.AlertRecords` publishes
  under the same `source`. Everything here is pure.

  A vehicle's `position` is the one the trip status estimates, and its
  heading comes from the `orientation` that goes with that position. The
  last reported orientation goes with the last reported location, so no
  heading is read from it. The start of the service day is the trip status's
  `serviceDate`.
  """

  alias Gobusgo.Assert
  alias Gobusgo.OneBusAway.RawVehicleResponse
  alias Gobusgo.OneBusAway.Situations
  alias Gobusgo.Pace.Learning
  alias Gobusgo.Transit.AlertRecords
  alias Gobusgo.Transit.VehicleRecords

  @published_fields [
    :id,
    :active_trip_id,
    :route_id,
    :route_short_name,
    :route_long_name,
    :trip_headsign,
    :position,
    :last_known_location,
    :last_location_update_time_ms,
    :predicted,
    :schedule_deviation_seconds,
    :next_stop_id,
    :next_stop_time_offset_seconds
  ]

  @doc "Returns the fetch whose records publish the vehicles of `parsed`."
  @spec record_fetch(RawVehicleResponse.parsed()) :: VehicleRecords.fetch()
  def record_fetch(%{vehicles: vehicles} = parsed) do
    %{
      agency_id: parsed.agency_id,
      source: @source,
      request_id: parsed.request_id,
      fetched_at: parsed.fetched_at,
      vehicles: Enum.map(vehicles, &record_vehicle/1)
    }
  end

  defp record_vehicle(vehicle) do
    vehicle
    |> Map.take(@published_fields)
    |> Map.put(:heading_degrees, heading_degrees(vehicle.orientation))
    |> Map.put(:service_day_start_ms, vehicle.service_date_ms)
  end

  @doc "Returns the fetch whose record publishes the situations of `parsed` as the agency's alerts."
  @spec alert_fetch(RawVehicleResponse.parsed()) :: AlertRecords.fetch()
  def alert_fetch(%{situations: situations} = parsed) do
    %{
      scope: :agency,
      id: parsed.agency_id,
      source: @source,
      request_id: parsed.request_id,
      fetched_at: parsed.fetched_at,
      alerts: Enum.map(situations, &Situations.alert/1)
    }
  end

  @doc "Returns the fetch the pace table learns from the vehicles of `parsed`."
  @spec pace_fetch(RawVehicleResponse.parsed()) :: Learning.fetch()
  def pace_fetch(%{agency_id: agency_id, vehicles: vehicles}) do
    %{agency_id: agency_id, vehicles: Enum.map(vehicles, &pace_vehicle/1)}
  end

  defp pace_vehicle(vehicle) do
    %{
      id: vehicle.id,
      trip_id: vehicle.active_trip_id,
      route_id: vehicle.route_id,
      service_day_start_ms: vehicle.service_date_ms,
      reported_location: vehicle.last_known_location,
      reported_at_ms: vehicle.last_location_update_time_ms
    }
  end

  @doc """
  Returns `orientation`, an angle in degrees counterclockwise from east, as
  whole degrees clockwise from north, at least 0 and below
  #{@degrees_per_turn}, or `nil` for a vehicle with none supplied. An
  orientation of `0` is east like any other angle.
  """
  @spec heading_degrees(number() | nil) :: 0..359 | nil
  def heading_degrees(nil), do: nil

  def heading_degrees(orientation) when is_number(orientation) do
    clockwise = @north_orientation_degrees - orientation
    turn_count = Float.floor(clockwise / @degrees_per_turn)

    # An angle that rounds up to a full turn is north.
    heading = rem(round(clockwise - turn_count * @degrees_per_turn), @degrees_per_turn)
    Assert.condition(heading >= 0, "heading must be at least 0, got: #{heading}")

    Assert.condition(
      heading < @degrees_per_turn,
      "heading must be below #{@degrees_per_turn}, got: #{heading}"
    )

    heading
  end
end
