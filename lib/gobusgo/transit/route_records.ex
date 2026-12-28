defmodule Gobusgo.Transit.RouteRecords do
  alias Gobusgo.CloudEvent

  @topic "transit.routes.state"
  @key_prefix "routes/"
  @type_name CloudEvent.type(%{name: "agency.routes.processed", version: 2})

  @moduledoc """
  The published form of one fetch of an agency's routes: one record that
  holds every route of the agency. Everything here is pure, so the record is
  a function of the fetch alone and a repeated build yields the same bytes.

  A route identifier is opaque and unique within an instance, across
  agencies. The agency and route identifiers are ones a filter can name
  (`Gobusgo.Transit.Identifier.filterable?/1`).

  The record goes to the topic `#{@topic}` and holds one
  `Gobusgo.CloudEvent` whose `source` is the one `build/1` is given and
  whose `time` is the fetch time.

    * Key: `#{@key_prefix}<agency id>`, so an agency's newest record replaces
      its earlier ones and a route the agency drops leaves with them.
    * `type`: `#{@type_name}`.
    * `id`: `<requestId>/#{@key_prefix}<agency id>`.
    * `subject`: the agency identifier.
    * `data.agencyId`: the agency whose fetch lists the routes.
    * `data.routes`: the routes in identifier order, each with `id`,
      `agencyId`, the agency whose route it is, `shortName`, `longName`, and
      `color`, six hexadecimal digits. The last three are `null` when the
      source did not supply them.
    * `data.fetchedAt`: the fetch time in UTC extended ISO 8601.
    * `data.requestId`: the request identifier of the fetch.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Publisher
  alias Gobusgo.RequestId
  alias Gobusgo.Schema
  alias Gobusgo.Transit.Identifier

  @type route :: %{
          id: String.t(),
          agency_id: String.t(),
          short_name: String.t() | nil,
          long_name: String.t() | nil,
          color: String.t() | nil
        }

  @typedoc "One fetch of an agency's routes, and the CloudEvent `source` its record names."
  @type fetch :: %{
          agency_id: String.t(),
          source: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          routes: [route()]
        }

  @typedoc """
  What one record holds. `id` is the agency identifier, and a route is the
  JSON object of `data.routes`, limited to the fields this module documents.
  """
  @type decoded :: %{
          id: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          route_ids: [String.t()],
          routes: %{String.t() => %{String.t() => term()}}
        }

  @typedoc """
    * `:invalid_json` — the value is not JSON.
    * `:schema_mismatch` — the value is not a record `build/1` produces.
    * `:unsupported_type` — the value is an event of another `type`.
  """
  @type decode_error :: :invalid_json | :schema_mismatch | :unsupported_type

  @route_fields ["id", "agencyId", "shortName", "longName", "color"]
  @color_pattern ~r/\A[0-9A-Fa-f]{6}\z/

  @data_schema {:map,
                %{
                  "agencyId" => :string,
                  "routes" =>
                    {:list,
                     {:map,
                      %{
                        "id" => :string,
                        "agencyId" => :string,
                        "shortName" => {:nullable, :string},
                        "longName" => {:nullable, :string},
                        "color" => {:nullable, :string}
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
  version 7, an agency or route identifier is not filterable, a route
  identifier repeats, a color is not six hexadecimal digits, or a field of a
  route has another type than `t:route/0` gives it.
  """
  @spec build(fetch()) :: Publisher.topic_record()
  def build(%{request_id: request_id, fetched_at: %DateTime{} = fetched_at} = fetch) do
    %{agency_id: agency_id, source: source, routes: routes} = fetch
    Assert.condition(RequestId.valid?(request_id), "request identifier must be a UUID version 7")
    routes = Enum.sort_by(routes, & &1.id)

    data = %{
      "agencyId" => agency_id,
      "routes" => Enum.map(routes, &route_data/1),
      "fetchedAt" => DateTime.to_iso8601(fetched_at, :extended),
      "requestId" => request_id
    }

    Assert.schema(data, @data_schema)
    violation = violation(data)
    Assert.condition(violation == nil, "routes cannot be published: #{violation}")
    key = @key_prefix <> agency_id

    CloudEvent.record(@topic, %{
      id: request_id <> "/" <> key,
      source: source,
      type: @type_name,
      time: fetched_at,
      subject: agency_id,
      partition_key: key,
      data: data
    })
  end

  defp route_data(route) do
    %{
      "id" => route.id,
      "agencyId" => route.agency_id,
      "shortName" => route.short_name,
      "longName" => route.long_name,
      "color" => route.color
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
         %{"agencyId" => agency_id, "requestId" => request_id, "routes" => routes} = data,
         nil <- violation(data),
         true <- RequestId.valid?(request_id),
         {:ok, fetched_at, 0} <- DateTime.from_iso8601(data["fetchedAt"]) do
      {:ok,
       %{
         id: agency_id,
         request_id: request_id,
         fetched_at: fetched_at,
         route_ids: Enum.map(routes, & &1["id"]),
         routes: Map.new(routes, &{&1["id"], Map.take(&1, @route_fields)})
       }}
    else
      _mismatch -> {:error, :schema_mismatch}
    end
  end

  # The first rule the schema cannot express that `data` breaks, or `nil`.
  defp violation(%{"agencyId" => agency_id, "routes" => routes}) do
    route_ids = Enum.map(routes, & &1["id"])
    agency_ids = [agency_id | Enum.map(routes, & &1["agencyId"])]

    cond do
      not Enum.all?(agency_ids, &Identifier.filterable?/1) ->
        "an agency identifier is not filterable"

      not Enum.all?(route_ids, &Identifier.filterable?/1) ->
        "a route identifier is not filterable"

      route_ids != Enum.uniq(route_ids) ->
        "a route identifier repeats"

      not Enum.all?(routes, &color?(&1["color"])) ->
        "a color is not six hexadecimal digits"

      true ->
        nil
    end
  end

  @doc "Whether a route can have `color`: six hexadecimal digits, or `nil` for none."
  @spec color?(String.t() | nil) :: boolean()
  def color?(nil), do: true
  def color?(color) when is_binary(color), do: Regex.match?(@color_pattern, color)
end
