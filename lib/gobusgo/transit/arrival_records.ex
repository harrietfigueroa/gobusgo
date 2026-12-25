defmodule Gobusgo.Transit.ArrivalRecords do
  alias Gobusgo.CloudEvent

  @topic "transit.arrivals.state"
  @key_prefix "arrivals/"
  @type_name CloudEvent.type(%{name: "stop.arrivals.processed", version: 2})
  @horizon_minutes 35
  @ms_per_minute 60_000

  @moduledoc """
  The published form of one fetch of the arrivals at a stop: one record that
  holds every arrival of the fetch. Everything here is pure, so the record
  is a function of the fetch alone and a repeated build yields the same
  bytes.

  The record goes to the topic `#{@topic}` and holds one
  `Gobusgo.CloudEvent` whose `source` is the one `build/1` is given and
  whose `time` is the fetch time.

    * Key: `#{@key_prefix}<stop id>`, so a stop's newest record replaces its
      earlier ones.
    * `type`: `#{@type_name}`.
    * `id`: `<requestId>/#{@key_prefix}<stop id>`.
    * `subject`: the stop identifier.
    * `data.stopId`: the stop.
    * `data.arrivals`: the arrivals in the order the fetch gives them, each
      with the fields below.
    * `data.fetchedAt`: the fetch time in UTC extended ISO 8601.
    * `data.requestId`: the request identifier of the fetch.

  ## Arrival

  An arrival is one trip's call at the stop. It always holds every one of
  these keys. The three names, the predicted times, `vehicleId`, and
  `vehicleScheduleDeviationSeconds` can be `null`, and no other field can.
  Times are milliseconds since the Unix epoch.

    * `tripId`: the trip.
    * `serviceDayStartMs`: the instant the trip's scheduled times count
      from. It is the same instant as `serviceDayStartMs` in the schedule
      record of the trip's service date
      (`Gobusgo.Transit.RouteScheduleRecords`).
    * `stopSequence`: a whole number that tells apart the calls of a trip
      that serves the stop more than once.
    * `routeId`: the route of the trip, one a filter can name
      (`Gobusgo.Transit.Identifier.filterable?/1`).
    * `routeShortName`: the short name of that route, such as a route
      number, or `null` for a route with none.
    * `routeLongName`: the long name of that route, or `null` for a route
      with none.
    * `tripHeadsign`: the destination the trip shows to riders, or `null`
      for a trip with none.
    * `arrivalEnabled`: whether riders can arrive at the stop on the trip.
      It is `false` at a trip's first stop, where the departure times are
      the ones that matter to a rider.
    * `scheduledArrivalTimeMs`, `scheduledDepartureTimeMs`: the times the
      schedule gives.
    * `predictedArrivalTimeMs`, `predictedDepartureTimeMs`: the times
      expected from real-time data, each `null` when nothing real-time
      backs it.
    * `vehicleId`: the vehicle matched to the trip, or `null` when none is.
    * `vehicleScheduleDeviationSeconds`: how far that vehicle was from this
      trip's schedule at the fetch, in whole seconds, measured as
      `scheduleDeviationSeconds` is in `Gobusgo.Transit.VehicleRecords`. A
      positive value is late and a negative one early. It is `null` unless
      the vehicle was on this trip at the fetch: a vehicle can be matched to
      a trip while it still serves an earlier one.

  ## What a fetch guarantees

  A processor gives `build/1` a fetch that meets these rules:

    * A fetch reaches #{@horizon_minutes} minutes ahead: it holds the
      arrivals still to come that are scheduled up to that long after the
      fetch time. An arrival that runs late can come later than that. A
      fetch can also hold arrivals that are already past.
    * A prediction is one a rider can be shown. The processor decides when a
      predicted time is too far from the schedule to publish, and gives
      `null` for it.
    * Every arrival has both scheduled times. Where the source leaves one
      out, the processor supplies it.

  Nothing identifies an arrival within a fetch: a trip matched to two
  vehicles is listed once for each, with the same `tripId`,
  `serviceDayStartMs`, and `stopSequence`.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Publisher
  alias Gobusgo.RequestId
  alias Gobusgo.Schema
  alias Gobusgo.Transit.Identifier

  @typedoc "One trip's call at the stop."
  @type arrival :: %{
          trip_id: String.t(),
          service_day_start_ms: non_neg_integer(),
          stop_sequence: non_neg_integer(),
          route_id: String.t(),
          route_short_name: String.t() | nil,
          route_long_name: String.t() | nil,
          trip_headsign: String.t() | nil,
          arrival_enabled: boolean(),
          scheduled_arrival_time_ms: pos_integer(),
          scheduled_departure_time_ms: pos_integer(),
          predicted_arrival_time_ms: pos_integer() | nil,
          predicted_departure_time_ms: pos_integer() | nil,
          vehicle_id: String.t() | nil,
          vehicle_schedule_deviation_seconds: integer() | nil
        }

  @typedoc "One fetch of the arrivals at a stop, and the CloudEvent `source` its record names."
  @type fetch :: %{
          stop_id: String.t(),
          source: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          arrivals: [arrival()]
        }

  @typedoc """
  What one record holds. `id` is the stop identifier, and `arrivals` are the
  JSON values of `data.arrivals`, limited to the fields this module
  documents.
  """
  @type decoded :: %{
          id: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          arrivals: [%{String.t() => term()}]
        }

  @typedoc """
    * `:invalid_json` — the value is not JSON.
    * `:schema_mismatch` — the value is not a record `build/1` produces.
    * `:unsupported_type` — the value is an event of another `type`.
  """
  @type decode_error :: :invalid_json | :schema_mismatch | :unsupported_type

  @arrival_schema {:map,
                   %{
                     "tripId" => :string,
                     "serviceDayStartMs" => :integer,
                     "stopSequence" => :integer,
                     "routeId" => :string,
                     "routeShortName" => {:nullable, :string},
                     "routeLongName" => {:nullable, :string},
                     "tripHeadsign" => {:nullable, :string},
                     "arrivalEnabled" => :boolean,
                     "scheduledArrivalTimeMs" => :integer,
                     "scheduledDepartureTimeMs" => :integer,
                     "predictedArrivalTimeMs" => {:nullable, :integer},
                     "predictedDepartureTimeMs" => {:nullable, :integer},
                     "vehicleId" => {:nullable, :string},
                     "vehicleScheduleDeviationSeconds" => {:nullable, :integer}
                   }}

  @arrival_fields @arrival_schema |> elem(1) |> Map.keys()

  @data_schema {:map,
                %{
                  "stopId" => :string,
                  "arrivals" => {:list, @arrival_schema},
                  "fetchedAt" => :string,
                  "requestId" => :string
                }}

  @doc "The topic the record goes to."
  @spec topic() :: String.t()
  def topic, do: @topic

  @doc "How long after its fetch time a fetch reaches, by the schedule."
  @spec horizon_ms() :: pos_integer()
  def horizon_ms, do: @horizon_minutes * @ms_per_minute

  @doc """
  Returns the record that publishes `fetch`. Raises
  `Gobusgo.Assert.AssertionError` when the request identifier is not a UUID
  version 7, the stop identifier is empty, the route identifier of an
  arrival is not filterable, or a field of an arrival has another type than
  `t:arrival/0` gives it.
  """
  @spec build(fetch()) :: Publisher.topic_record()
  def build(%{request_id: request_id, fetched_at: %DateTime{} = fetched_at} = fetch) do
    %{stop_id: stop_id, source: source, arrivals: arrivals} = fetch
    Assert.condition(RequestId.valid?(request_id), "request identifier must be a UUID version 7")
    Assert.condition(is_binary(stop_id), "stop identifier must be a string")
    Assert.condition(stop_id != "", "stop identifier must be non-empty")
    key = @key_prefix <> stop_id

    data = %{
      "stopId" => stop_id,
      "arrivals" => Enum.map(arrivals, &arrival_data/1),
      "fetchedAt" => DateTime.to_iso8601(fetched_at, :extended),
      "requestId" => request_id
    }

    Assert.schema(data, @data_schema)
    Assert.condition(route_ids_filterable?(data), "every route identifier must be filterable")

    CloudEvent.record(@topic, %{
      id: request_id <> "/" <> key,
      source: source,
      type: @type_name,
      time: fetched_at,
      subject: stop_id,
      partition_key: key,
      data: data
    })
  end

  defp arrival_data(arrival) do
    %{
      "tripId" => arrival.trip_id,
      "serviceDayStartMs" => arrival.service_day_start_ms,
      "stopSequence" => arrival.stop_sequence,
      "routeId" => arrival.route_id,
      "routeShortName" => arrival.route_short_name,
      "routeLongName" => arrival.route_long_name,
      "tripHeadsign" => arrival.trip_headsign,
      "arrivalEnabled" => arrival.arrival_enabled,
      "scheduledArrivalTimeMs" => arrival.scheduled_arrival_time_ms,
      "scheduledDepartureTimeMs" => arrival.scheduled_departure_time_ms,
      "predictedArrivalTimeMs" => arrival.predicted_arrival_time_ms,
      "predictedDepartureTimeMs" => arrival.predicted_departure_time_ms,
      "vehicleId" => arrival.vehicle_id,
      "vehicleScheduleDeviationSeconds" => arrival.vehicle_schedule_deviation_seconds
    }
  end

  @doc """
  Returns what `value`, the value of a record `build/1` produces, holds. The
  first rule the value breaks returns as a value.
  """
  @spec decode(binary()) :: {:ok, decoded()} | {:error, decode_error()}
  def decode(value) when is_binary(value) do
    with {:ok, %{type: type, data: data}} <- CloudEvent.decode(value) do
      case type do
        @type_name -> decode_data(data)
        _other -> {:error, :unsupported_type}
      end
    end
  end

  defp decode_data(data) do
    with nil <- Schema.mismatch(data, @data_schema),
         %{"stopId" => stop_id, "requestId" => request_id} = data,
         true <- stop_id != "",
         true <- route_ids_filterable?(data),
         true <- RequestId.valid?(request_id),
         {:ok, fetched_at, 0} <- DateTime.from_iso8601(data["fetchedAt"]) do
      {:ok,
       %{
         id: stop_id,
         request_id: request_id,
         fetched_at: fetched_at,
         arrivals: Enum.map(data["arrivals"], &Map.take(&1, @arrival_fields))
       }}
    else
      _mismatch -> {:error, :schema_mismatch}
    end
  end

  defp route_ids_filterable?(%{"arrivals" => arrivals}) do
    Enum.all?(arrivals, &Identifier.filterable?(&1["routeId"]))
  end
end
