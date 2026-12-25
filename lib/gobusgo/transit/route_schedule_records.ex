defmodule Gobusgo.Transit.RouteScheduleRecords do
  alias Gobusgo.CloudEvent

  @topic "transit.schedules.state"
  @key_prefix "schedules/"
  @type_name CloudEvent.type(%{name: "route.schedule.processed", version: 2})

  @moduledoc """
  The published form of one fetch of a route's schedule on one service date:
  one record that holds every trip of the route on that date. Everything
  here is pure, so the record is a function of the fetch alone and a
  repeated build yields the same bytes.

  A route, stop, or trip identifier is opaque and unique within an instance.

  The record goes to the topic `#{@topic}` and holds one
  `Gobusgo.CloudEvent` whose `source` is the one `build/1` is given and
  whose `time` is the fetch time.

    * Key: `#{@key_prefix}<route id>/<service date>`, so the newest record of
      a route and a date replaces its earlier ones.
    * `type`: `#{@type_name}`.
    * `id`: `<requestId>/#{@key_prefix}<route id>/<service date>`.
    * `subject`: the route identifier.
    * `data.routeId`: the route.
    * `data.serviceDate`: the service date, as `YYYY-MM-DD`.
    * `data.serviceDayStartMs`: the instant the stop times count from, in
      milliseconds since the Unix epoch.
    * `data.stopIds`: every stop the trips serve, once, in the order the
      trips first serve them.
    * `data.trips`: each with `id`, `routeId`, and `headsign`, the last two
      `null` where the source has none, and its stop times as five lists of
      one entry per stop time, in the order the trip serves them:
      `stopIndexes` into `data.stopIds`, `arrivalS` and `departureS` in
      whole seconds from `data.serviceDayStartMs`, and `arrivalEnabled` and
      `departureEnabled`, whether riders may leave and board there.
    * `data.fetchedAt`: the fetch time in UTC extended ISO 8601.
    * `data.requestId`: the request identifier of the fetch.

  ## What a fetch guarantees

  A processor gives `build/1` a fetch that meets these rules:

    * Every trip runs on the service date: calendar exceptions are already
      applied, so a trip removed that date is absent and one added is
      there.
    * A trip identifier appears once in a schedule, so a trip that repeats
      at a frequency is one trip, with an identifier of its own, per run.
    * Every stop time has an arrival and a departure, past 86,400 for a trip
      past midnight. Where the source leaves a time out, the processor
      supplies it.
    * Times never run backward along a trip: a stop time departs at or after
      it arrives, and arrives at or after the stop before departs.
    * A trip has a stop time, and at most
      `Gobusgo.Transit.TripPath.stop_time_count_max/0`.
    * The route's identifier, and a trip's `routeId`, is one a filter can
      name (`Gobusgo.Transit.Identifier.filterable?/1`).
    * `serviceDayStartMs` is the same in every schedule of one service date,
      whatever the route, and is the same instant as the `serviceDayStartMs`
      of the vehicles and the arrivals of that date.
    * A trip's `routeId` names the route that owns the trip. The schedule of
      a route may list a trip another route owns, so it can differ from
      `data.routeId`.

  The calendar, the start of the service day, and the route that owns a trip
  are the processor's to keep. `build/1` raises on a fetch that breaks
  another rule, and `decode/1` refuses its record, as it does a negative time
  and a stop index `data.stopIds` does not reach.

  `decode/1` returns the schedule as `Gobusgo.Transit.CompactSchedule`
  packs it, the form a view holds.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Publisher
  alias Gobusgo.RequestId
  alias Gobusgo.Schema
  alias Gobusgo.Transit.CompactSchedule
  alias Gobusgo.Transit.Identifier

  @typedoc """
  One fetch of a route's schedule on one service date, and the CloudEvent
  `source` its record names.
  """
  @type fetch :: %{
          route_id: String.t(),
          service_date: Date.t(),
          source: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          service_day_start_ms: integer(),
          trips: [CompactSchedule.fetched_trip()]
        }

  @typedoc "What one record holds. `id` is the route identifier."
  @type decoded :: %{
          id: String.t(),
          service_date: Date.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          schedule: CompactSchedule.t()
        }

  @typedoc """
    * `:invalid_json` — the value is not JSON.
    * `:schema_mismatch` — the value is not a record `build/1` produces.
    * `:unsupported_type` — the value is an event of another `type`.
  """
  @type decode_error :: :invalid_json | :schema_mismatch | :unsupported_type

  @trip_schema {:map,
                %{
                  "id" => :string,
                  "routeId" => {:nullable, :string},
                  "headsign" => {:nullable, :string},
                  "stopIndexes" => {:list, :integer},
                  "arrivalS" => {:list, :integer},
                  "departureS" => {:list, :integer},
                  "arrivalEnabled" => {:list, :boolean},
                  "departureEnabled" => {:list, :boolean}
                }}

  @data_schema {:map,
                %{
                  "routeId" => :string,
                  "serviceDate" => :string,
                  "serviceDayStartMs" => :integer,
                  "stopIds" => {:list, :string},
                  "trips" => {:list, @trip_schema},
                  "fetchedAt" => :string,
                  "requestId" => :string
                }}

  @doc "The topic the record goes to."
  @spec topic() :: String.t()
  def topic, do: @topic

  @doc """
  Returns the record that publishes `fetch`. Raises
  `Gobusgo.Assert.AssertionError` when the request identifier is not a UUID
  version 7, a route identifier is not filterable, the trips break a rule of
  `t:Gobusgo.Transit.CompactSchedule.pack_error/0`, or a field has another
  type than `t:fetch/0` gives it.
  """
  @spec build(fetch()) :: Publisher.topic_record()
  def build(%{request_id: request_id, fetched_at: %DateTime{} = fetched_at} = fetch) do
    %{route_id: route_id, service_date: %Date{} = service_date, source: source} = fetch
    Assert.condition(RequestId.valid?(request_id), "request identifier must be a UUID version 7")
    service_date_text = Date.to_iso8601(service_date)
    listed = CompactSchedule.list(fetch)

    data = %{
      "routeId" => route_id,
      "serviceDate" => service_date_text,
      "serviceDayStartMs" => listed.service_day_start_ms,
      "stopIds" => listed.stop_ids,
      "trips" => Enum.map(listed.trips, &trip_data/1),
      "fetchedAt" => DateTime.to_iso8601(fetched_at, :extended),
      "requestId" => request_id
    }

    Assert.schema(data, @data_schema)
    Assert.condition(route_ids_filterable?(listed), "every route identifier must be filterable")
    violation = CompactSchedule.violation(listed)
    Assert.condition(violation == nil, "schedule cannot be published: #{inspect(violation)}")
    key = @key_prefix <> route_id <> "/" <> service_date_text

    CloudEvent.record(@topic, %{
      id: request_id <> "/" <> key,
      source: source,
      type: @type_name,
      time: fetched_at,
      subject: route_id,
      partition_key: key,
      data: data
    })
  end

  defp trip_data(trip) do
    %{
      "id" => trip.id,
      "routeId" => trip.route_id,
      "headsign" => trip.headsign,
      "stopIndexes" => trip.stop_indexes,
      "arrivalS" => trip.arrival_s,
      "departureS" => trip.departure_s,
      "arrivalEnabled" => trip.arrival_enabled,
      "departureEnabled" => trip.departure_enabled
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
         %{"routeId" => route_id, "requestId" => request_id} = data,
         true <- RequestId.valid?(request_id),
         {:ok, service_date} <- Date.from_iso8601(data["serviceDate"]),
         {:ok, fetched_at, 0} <- DateTime.from_iso8601(data["fetchedAt"]),
         listed = listed(data),
         true <- route_ids_filterable?(listed),
         {:ok, schedule} <- CompactSchedule.pack(listed) do
      {:ok,
       %{
         id: route_id,
         service_date: service_date,
         request_id: request_id,
         fetched_at: fetched_at,
         schedule: schedule
       }}
    else
      _mismatch -> {:error, :schema_mismatch}
    end
  end

  defp route_ids_filterable?(%{route_id: route_id, trips: trips}) do
    Identifier.filterable?(route_id) and
      Enum.all?(trips, &Identifier.filterable_or_nil?(&1.route_id))
  end

  defp listed(data) do
    %{
      route_id: data["routeId"],
      service_day_start_ms: data["serviceDayStartMs"],
      stop_ids: data["stopIds"],
      trips: Enum.map(data["trips"], &listed_trip/1)
    }
  end

  defp listed_trip(trip) do
    %{
      id: trip["id"],
      route_id: trip["routeId"],
      headsign: trip["headsign"],
      stop_indexes: trip["stopIndexes"],
      arrival_s: trip["arrivalS"],
      departure_s: trip["departureS"],
      arrival_enabled: trip["arrivalEnabled"],
      departure_enabled: trip["departureEnabled"]
    }
  end
end
