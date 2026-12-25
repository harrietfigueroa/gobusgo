defmodule Gobusgo.Transit.StopRecords do
  alias Gobusgo.CloudEvent

  @topic "transit.stops.state"
  @key_prefix "route-stops/"
  @type_name CloudEvent.type(%{name: "route.stops.processed", version: 2})

  @moduledoc """
  The published form of one fetch of a route's stops: one record that holds
  every stop the route serves and the parent stops of those stops.
  Everything here is pure, so the record is a function of the fetch alone
  and a repeated build yields the same bytes.

  A stop identifier is opaque and unique within an instance, across routes.

  The record goes to the topic `#{@topic}` and holds one
  `Gobusgo.CloudEvent` whose `source` is the one `build/1` is given and
  whose `time` is the fetch time.

    * Key: `#{@key_prefix}<route id>`, so a route's newest record replaces
      its earlier ones.
    * `type`: `#{@type_name}`.
    * `id`: `<requestId>/#{@key_prefix}<route id>`.
    * `subject`: the route identifier.
    * `data.routeId`: the route.
    * `data.stops`: the stops the route serves, in the order they were
      given.
    * `data.parentStops`: the stops no route serves directly that group
      stops of `data.stops`, such as the station of a platform, in the order
      they were given.
    * `data.fetchedAt`: the fetch time in UTC extended ISO 8601.
    * `data.requestId`: the request identifier of the fetch.

  A stop identifier appears once in `data.stops` and `data.parentStops`
  together. A stop of either list holds:

    * `id`, `name`, and its position as `lat` and `lon` in degrees.
    * `code`: the code riders know the stop by, or `null` when the source
      did not supply one.
    * `direction`: the compass direction vehicles travel in at the stop, one
      of `N`, `NE`, `E`, `SE`, `S`, `SW`, `W`, and `NW`, or `null` when the
      source did not supply one.
    * `routeIds`: the identifier of every route that serves the stop
      directly, once each, in the order to list them, each one a filter can
      name (`Gobusgo.Transit.Identifier.filterable?/1`). A stop of
      `data.stops` names `data.routeId` and every other route that serves
      it, since a stop several routes serve takes its values whole from one
      route's record. A parent stop names none.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Publisher
  alias Gobusgo.RequestId
  alias Gobusgo.Schema
  alias Gobusgo.Transit.Identifier

  @typedoc "A stop of a fetch, its fields those of a record's stop."
  @type fetched_stop :: %{
          id: String.t(),
          name: String.t(),
          lat: number(),
          lon: number(),
          code: String.t() | nil,
          direction: String.t() | nil,
          route_ids: [String.t()]
        }

  @typedoc "One fetch of a route's stops, and the CloudEvent `source` its record names."
  @type fetch :: %{
          route_id: String.t(),
          source: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          stops: [fetched_stop()],
          parent_stops: [fetched_stop()]
        }

  @typedoc "A stop as a record holds it: the JSON value, limited to the fields this module documents."
  @type stop :: %{String.t() => term()}

  @typedoc "What one record holds. `id` is the route identifier."
  @type decoded :: %{
          id: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          stops: [stop()],
          parent_stops: [stop()]
        }

  @typedoc """
    * `:invalid_json` — the value is not JSON.
    * `:schema_mismatch` — the value is not a record `build/1` produces.
    * `:unsupported_type` — the value is an event of another `type`.
  """
  @type decode_error :: :invalid_json | :schema_mismatch | :unsupported_type

  @stop_fields ["id", "name", "lat", "lon", "code", "direction", "routeIds"]

  @stop_schema {:map,
                %{
                  "id" => :string,
                  "name" => :string,
                  "lat" => :number,
                  "lon" => :number,
                  "code" => {:nullable, :string},
                  "direction" => {:nullable, :string},
                  "routeIds" => {:list, :string}
                }}

  @data_schema {:map,
                %{
                  "routeId" => :string,
                  "stops" => {:list, @stop_schema},
                  "parentStops" => {:list, @stop_schema},
                  "fetchedAt" => :string,
                  "requestId" => :string
                }}

  @doc "The topic the record goes to."
  @spec topic() :: String.t()
  def topic, do: @topic

  @doc """
  Returns the record that publishes `fetch`. Raises
  `Gobusgo.Assert.AssertionError` when the request identifier is not a UUID
  version 7, a route identifier is not filterable, a stop identifier is
  empty or repeats, a stop does not name the route or names a route twice, a
  parent stop names a route, or a field has another type than `t:fetch/0`
  gives it. It takes a `direction` as it is.
  """
  @spec build(fetch()) :: Publisher.topic_record()
  def build(%{request_id: request_id, fetched_at: %DateTime{} = fetched_at} = fetch) do
    %{route_id: route_id, source: source} = fetch
    Assert.condition(RequestId.valid?(request_id), "request identifier must be a UUID version 7")

    data = %{
      "routeId" => route_id,
      "stops" => Enum.map(fetch.stops, &stop_data/1),
      "parentStops" => Enum.map(fetch.parent_stops, &stop_data/1),
      "fetchedAt" => DateTime.to_iso8601(fetched_at, :extended),
      "requestId" => request_id
    }

    Assert.schema(data, @data_schema)
    violation = violation(data)
    Assert.condition(violation == nil, "stops cannot be published: #{violation}")
    key = @key_prefix <> route_id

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

  defp stop_data(stop) do
    %{
      "id" => stop.id,
      "name" => stop.name,
      "lat" => stop.lat,
      "lon" => stop.lon,
      "code" => stop.code,
      "direction" => stop.direction,
      "routeIds" => stop.route_ids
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
         nil <- violation(data),
         true <- RequestId.valid?(request_id),
         {:ok, fetched_at, 0} <- DateTime.from_iso8601(data["fetchedAt"]) do
      {:ok,
       %{
         id: route_id,
         request_id: request_id,
         fetched_at: fetched_at,
         stops: Enum.map(data["stops"], &Map.take(&1, @stop_fields)),
         parent_stops: Enum.map(data["parentStops"], &Map.take(&1, @stop_fields))
       }}
    else
      _mismatch -> {:error, :schema_mismatch}
    end
  end

  # The first rule the schema cannot express that `data` breaks, or `nil`.
  defp violation(%{"routeId" => route_id, "stops" => stops, "parentStops" => parent_stops}) do
    stop_ids = Enum.map(stops ++ parent_stops, & &1["id"])

    cond do
      not Identifier.filterable?(route_id) ->
        "the route identifier is not filterable"

      Enum.member?(stop_ids, "") ->
        "a stop identifier is empty"

      length(Enum.uniq(stop_ids)) != length(stop_ids) ->
        "a stop identifier repeats"

      not Enum.all?(stops, &serving_routes?(&1["routeIds"], route_id)) ->
        "a stop does not name the route, or names a route twice or one that is not filterable"

      not Enum.all?(parent_stops, &(&1["routeIds"] == [])) ->
        "a parent stop names a route"

      true ->
        nil
    end
  end

  @doc """
  Whether `route_ids` can be the routes that serve a stop of the route
  `route_id`: each filterable, none twice, and the route itself among them.
  """
  @spec serving_routes?([String.t()], String.t()) :: boolean()
  def serving_routes?(route_ids, route_id) when is_list(route_ids) and is_binary(route_id) do
    if Enum.member?(route_ids, route_id) do
      route_ids == Enum.uniq(route_ids) and Enum.all?(route_ids, &Identifier.filterable?/1)
    else
      false
    end
  end
end
