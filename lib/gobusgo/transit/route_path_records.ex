defmodule Gobusgo.Transit.RoutePathRecords do
  alias Gobusgo.CloudEvent
  alias Gobusgo.Transit.TripPath

  @topic "transit.route-paths.state"
  @key_prefix "route-paths/"
  @type_name CloudEvent.type(%{name: "route.path.processed", version: 2})
  @polyline_count_max TripPath.polyline_count_max()

  @moduledoc """
  The published form of one fetch of a route's paths: one record that holds
  the lines of the route and of each direction it runs in. Everything here
  is pure, so the record is a function of the fetch alone and a repeated
  build yields the same bytes.

  The record goes to the topic `#{@topic}` and holds one
  `Gobusgo.CloudEvent` whose `source` is the one `build/1` is given and
  whose `time` is the fetch time.

    * Key: `#{@key_prefix}<route id>`, so a route's newest record replaces
      its earlier ones.
    * `type`: `#{@type_name}`.
    * `id`: `<requestId>/#{@key_prefix}<route id>`.
    * `subject`: the route identifier.
    * `data.routeId`: the route.
    * `data.polylines`: the lines of the whole route, each with `points` in
      the encoded polyline format.
    * `data.directions`: the directions in the order they were given, each
      with `id`, `name`, where the direction goes, `stopIds` in the order
      the route serves them, and its own `polylines`. `id` and `name` are
      `null` when the source did not supply them.
    * `data.fetchedAt`: the fetch time in UTC extended ISO 8601.
    * `data.requestId`: the request identifier of the fetch.

  The order of the lines is part of the record: a trip is matched against
  them in the order `encoded_polylines/1` returns. Every line decodes
  (`Gobusgo.Polyline.valid?/1`), and a record holds at most
  #{@polyline_count_max}, those of the directions included. The route
  identifier is one a filter can name
  (`Gobusgo.Transit.Identifier.filterable?/1`).
  """

  alias Gobusgo.Assert
  alias Gobusgo.Polyline
  alias Gobusgo.Publisher
  alias Gobusgo.RequestId
  alias Gobusgo.Schema
  alias Gobusgo.Transit.Identifier

  @typedoc "One line, in the encoded polyline format."
  @type polyline :: %{points: String.t()}

  @type direction :: %{
          id: String.t() | nil,
          name: String.t() | nil,
          stop_ids: [String.t()],
          polylines: [polyline()]
        }

  @typedoc "One fetch of a route's paths, and the CloudEvent `source` its record names."
  @type fetch :: %{
          route_id: String.t(),
          source: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          polylines: [polyline()],
          directions: [direction()]
        }

  @typedoc """
  What one record holds. `id` is the route identifier, and `polylines` and
  `directions` are the JSON values of `data`, limited to the fields this
  module documents.
  """
  @type decoded :: %{
          id: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          polylines: [%{String.t() => term()}],
          directions: [%{String.t() => term()}]
        }

  @typedoc """
    * `:invalid_json` — the value is not JSON.
    * `:schema_mismatch` — the value is not a record `build/1` produces.
    * `:unsupported_type` — the value is an event of another `type`.
  """
  @type decode_error :: :invalid_json | :schema_mismatch | :unsupported_type

  @polyline_fields ["points"]
  @direction_fields ["id", "name", "stopIds", "polylines"]

  @polyline_schema {:map, %{"points" => :string}}

  @data_schema {:map,
                %{
                  "routeId" => :string,
                  "polylines" => {:list, @polyline_schema},
                  "directions" =>
                    {:list,
                     {:map,
                      %{
                        "id" => {:nullable, :string},
                        "name" => {:nullable, :string},
                        "stopIds" => {:list, :string},
                        "polylines" => {:list, @polyline_schema}
                      }}},
                  "fetchedAt" => :string,
                  "requestId" => :string
                }}

  @doc "The topic the record goes to."
  @spec topic() :: String.t()
  def topic, do: @topic

  @doc """
  Returns the record that publishes `fetch`. Raises
  `Gobusgo.Assert.AssertionError` when the request identifier is not a UUID
  version 7, the route identifier is not filterable, the lines exceed
  #{@polyline_count_max}, a line does not decode, or a field has another
  type than `t:fetch/0` gives it.
  """
  @spec build(fetch()) :: Publisher.topic_record()
  def build(%{request_id: request_id, fetched_at: %DateTime{} = fetched_at} = fetch) do
    %{route_id: route_id, source: source} = fetch
    Assert.condition(RequestId.valid?(request_id), "request identifier must be a UUID version 7")

    data = %{
      "routeId" => route_id,
      "polylines" => Enum.map(fetch.polylines, &polyline_data/1),
      "directions" => Enum.map(fetch.directions, &direction_data/1),
      "fetchedAt" => DateTime.to_iso8601(fetched_at, :extended),
      "requestId" => request_id
    }

    Assert.schema(data, @data_schema)
    violation = violation(data)
    Assert.condition(violation == nil, "route path cannot be published: #{violation}")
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

  defp polyline_data(%{points: points}), do: %{"points" => points}

  defp direction_data(direction) do
    %{
      "id" => direction.id,
      "name" => direction.name,
      "stopIds" => direction.stop_ids,
      "polylines" => Enum.map(direction.polylines, &polyline_data/1)
    }
  end

  @doc """
  Returns every line of `route_path` in the encoded polyline format: those
  of the whole route, then those of each direction, in the record's order.
  """
  @spec encoded_polylines(decoded()) :: [String.t()]
  def encoded_polylines(%{polylines: polylines, directions: directions}) do
    encoded_polylines(polylines, directions)
  end

  defp encoded_polylines(polylines, directions) do
    direction_polylines = Enum.flat_map(directions, & &1["polylines"])
    Enum.map(polylines ++ direction_polylines, & &1["points"])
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
         polylines: Enum.map(data["polylines"], &Map.take(&1, @polyline_fields)),
         directions: Enum.map(data["directions"], &direction/1)
       }}
    else
      _mismatch -> {:error, :schema_mismatch}
    end
  end

  # The first rule the schema cannot express that `data` breaks, or `nil`.
  defp violation(%{"routeId" => route_id} = data) do
    lines = encoded_polylines(data["polylines"], data["directions"])

    cond do
      not Identifier.filterable?(route_id) -> "the route identifier is not filterable"
      length(lines) > @polyline_count_max -> "the lines exceed #{@polyline_count_max}"
      not Enum.all?(lines, &Polyline.valid?/1) -> "a line does not decode"
      true -> nil
    end
  end

  defp direction(%{"polylines" => polylines} = direction) do
    direction
    |> Map.take(@direction_fields)
    |> Map.put("polylines", Enum.map(polylines, &Map.take(&1, @polyline_fields)))
  end
end
