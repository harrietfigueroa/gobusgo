defmodule Gobusgo.Transit.AlertRecords do
  alias Gobusgo.CloudEvent

  @topic "transit.alerts.state"
  @alert_count_max 200
  @agency_names %{
    key_prefix: "agency/",
    type_name: CloudEvent.type(%{name: "agency.alerts.processed", version: 2}),
    id_field: "agencyId"
  }
  @stop_names %{
    key_prefix: "stop/",
    type_name: CloudEvent.type(%{name: "stop.alerts.processed", version: 2}),
    id_field: "stopId"
  }

  @moduledoc """
  The published form of one fetch of service alerts: one record that holds
  every alert of the fetch. Everything here is pure, so the record is a
  function of the fetch alone and a repeated build yields the same bytes.

  A fetch is scoped to an agency or to a stop, the one its alerts were asked
  for. The scope says nothing of what an alert affects: an alert of one
  agency's fetch can affect a route of another agency. A fetch replaces its
  scope's alerts whole, so an alert the next fetch no longer holds is gone
  from the scope, and a fetch without alerts clears it.

  The record goes to the topic `#{@topic}` and holds one
  `Gobusgo.CloudEvent` whose `source` is the one `build/1` is given and
  whose `time` is the fetch time.

    * Key: `#{@agency_names.key_prefix}<agency id>` or
      `#{@stop_names.key_prefix}<stop id>`.
    * `type`: `#{@agency_names.type_name}` or `#{@stop_names.type_name}`.
    * `id`: `<requestId>/<key>`.
    * `subject`: the identifier of the agency or the stop.
    * `data.#{@agency_names.id_field}` or `data.#{@stop_names.id_field}`:
      that identifier.
    * `data.alerts`: the alerts in the order the fetch gives them, at most
      #{@alert_count_max}, each with the fields below.
    * `data.fetchedAt`: the fetch time in UTC extended ISO 8601.
    * `data.requestId`: the request identifier of the fetch.

  ## Alert

  An alert always holds every one of these keys. `description`, `url`, and
  `creationTimeMs` can be `null`. Times are milliseconds since the Unix
  epoch.

    * `id`: the alert, unique within the fetch. It need not be stable: a
      later fetch can give the same alert another identifier. Two fetches
      that hold one identifier hold the same alert.
    * `summary`: what the alert says in a line, never blank.
    * `description`: the rest of its text, line breaks included, or `null`.
    * `url`: an `http` or `https` address that tells more, or `null`.
    * `creationTimeMs`: when the alert was made, or `null` where the source
      does not say.
    * `activeWindows`: when the alert applies, each a `fromMs` and a `toMs`.
      A `null` `fromMs` is a window that has always been open, and a `null`
      `toMs` one that stays open. An alert with no window is active for as
      long as it is published.
    * `affects`: what the alert applies to, each an `agencyId`, a `routeId`,
      and a `stopId`, at least one of them not `null`:
        * a route and no stop: the route as a whole, at every stop;
        * a route and a stop: that route at that stop, and neither the route
          elsewhere nor the stop's other routes;
        * a stop and no route: the stop, for every route that serves it;
        * an agency alone: the agency as a whole.

  An agency or route identifier, the scope's or an entry's, is one a filter
  can name (`Gobusgo.Transit.Identifier.filterable?/1`).
  """

  alias Gobusgo.Assert
  alias Gobusgo.Publisher
  alias Gobusgo.RequestId
  alias Gobusgo.Schema
  alias Gobusgo.Transit.Identifier

  @typedoc "What a fetch's alerts were asked for: an agency or a stop."
  @type scope :: :agency | :stop

  @typedoc "When an alert applies, each end `nil` when the window is open there."
  @type active_window :: %{from_ms: integer() | nil, to_ms: integer() | nil}

  @type affect :: %{
          agency_id: String.t() | nil,
          route_id: String.t() | nil,
          stop_id: String.t() | nil
        }

  @type alert :: %{
          id: String.t(),
          summary: String.t(),
          description: String.t() | nil,
          url: String.t() | nil,
          creation_time_ms: integer() | nil,
          active_windows: [active_window()],
          affects: [affect()]
        }

  @typedoc "One fetch of the alerts of the agency or the stop `id`."
  @type fetch :: %{
          scope: scope(),
          id: String.t(),
          source: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          alerts: [alert()]
        }

  @type decoded :: %{
          id: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          alerts: [alert()]
        }

  @typedoc """
    * `:invalid_json` — the value is not JSON.
    * `:schema_mismatch` — the value is not a record `build/1` produces.
    * `:unsupported_type` — the value is an event of another `type`, that of
      the other scope included.
  """
  @type decode_error :: :invalid_json | :schema_mismatch | :unsupported_type

  @alert_schema {:map,
                 %{
                   "id" => :string,
                   "summary" => :string,
                   "description" => {:nullable, :string},
                   "url" => {:nullable, :string},
                   "creationTimeMs" => {:nullable, :integer},
                   "activeWindows" =>
                     {:list,
                      {:map,
                       %{"fromMs" => {:nullable, :integer}, "toMs" => {:nullable, :integer}}}},
                   "affects" =>
                     {:list,
                      {:map,
                       %{
                         "agencyId" => {:nullable, :string},
                         "routeId" => {:nullable, :string},
                         "stopId" => {:nullable, :string}
                       }}}
                 }}

  @doc "The topic the records go to."
  @spec topic() :: String.t()
  def topic, do: @topic

  @doc "The most alerts one fetch holds."
  @spec alert_count_max() :: pos_integer()
  def alert_count_max, do: @alert_count_max

  @doc "Whether `text` is an `http` or `https` address with a host, as an alert's `url` is."
  @spec link?(String.t()) :: boolean()
  def link?(text) when is_binary(text) do
    case URI.new(text) do
      {:ok, %URI{scheme: scheme, host: host}} when scheme in ["http", "https"] ->
        is_binary(host) and host != ""

      _other ->
        false
    end
  end

  @doc """
  Returns the record that publishes `fetch`. Raises
  `Gobusgo.Assert.AssertionError` when the request identifier is not a UUID
  version 7, the identifier of the stop is empty, an agency or route
  identifier is not filterable, an alert identifier repeats, the alerts
  exceed `alert_count_max/0`, a summary is blank, a `url` is not a
  `link?/1`, an entry of `affects` names nothing, or a field of an alert has
  another type than `t:alert/0` gives it.
  """
  @spec build(fetch()) :: Publisher.topic_record()
  def build(%{request_id: request_id, fetched_at: %DateTime{} = fetched_at} = fetch) do
    %{scope: scope, id: id, source: source, alerts: alerts} = fetch
    Assert.condition(RequestId.valid?(request_id), "request identifier must be a UUID version 7")
    names = names(scope)

    data = %{
      names.id_field => id,
      "alerts" => Enum.map(alerts, &alert_data/1),
      "fetchedAt" => DateTime.to_iso8601(fetched_at, :extended),
      "requestId" => request_id
    }

    Assert.schema(data, data_schema(names))
    violation = violation(%{scope: scope, id: id, alerts: alerts})
    Assert.condition(violation == nil, "alerts cannot be published: #{violation}")
    key = names.key_prefix <> id

    CloudEvent.record(@topic, %{
      id: request_id <> "/" <> key,
      source: source,
      type: names.type_name,
      time: fetched_at,
      subject: id,
      partition_key: key,
      data: data
    })
  end

  defp alert_data(alert) do
    %{
      "id" => alert.id,
      "summary" => alert.summary,
      "description" => alert.description,
      "url" => alert.url,
      "creationTimeMs" => alert.creation_time_ms,
      "activeWindows" =>
        Enum.map(alert.active_windows, &%{"fromMs" => &1.from_ms, "toMs" => &1.to_ms}),
      "affects" =>
        Enum.map(
          alert.affects,
          &%{"agencyId" => &1.agency_id, "routeId" => &1.route_id, "stopId" => &1.stop_id}
        )
    }
  end

  @doc """
  Returns the fetch that `value`, the value of a record `build/1` produces
  for a fetch of `scope`, holds. A record of the other scope is
  `{:error, :unsupported_type}`, and the first other rule the value breaks
  returns as a value.
  """
  @spec decode(binary(), scope()) :: {:ok, decoded()} | {:error, decode_error()}
  def decode(value, scope) when is_binary(value) do
    %{type_name: type_name} = names(scope)

    with {:ok, %{type: type, data: data}} <- CloudEvent.decode(value) do
      case type do
        ^type_name -> decode_data(data, scope)
        _other -> {:error, :unsupported_type}
      end
    end
  end

  defp decode_data(data, scope) do
    names = names(scope)

    with nil <- Schema.mismatch(data, data_schema(names)),
         %{"requestId" => request_id} = data,
         id = Map.fetch!(data, names.id_field),
         true <- RequestId.valid?(request_id),
         {:ok, fetched_at, 0} <- DateTime.from_iso8601(data["fetchedAt"]),
         alerts = Enum.map(data["alerts"], &alert/1),
         nil <- violation(%{scope: scope, id: id, alerts: alerts}) do
      {:ok, %{id: id, request_id: request_id, fetched_at: fetched_at, alerts: alerts}}
    else
      _mismatch -> {:error, :schema_mismatch}
    end
  end

  defp alert(data) do
    %{
      id: data["id"],
      summary: data["summary"],
      description: data["description"],
      url: data["url"],
      creation_time_ms: data["creationTimeMs"],
      active_windows:
        Enum.map(data["activeWindows"], &%{from_ms: &1["fromMs"], to_ms: &1["toMs"]}),
      affects:
        Enum.map(
          data["affects"],
          &%{agency_id: &1["agencyId"], route_id: &1["routeId"], stop_id: &1["stopId"]}
        )
    }
  end

  defp names(:agency), do: @agency_names
  defp names(:stop), do: @stop_names

  defp data_schema(names) do
    {:map,
     %{
       names.id_field => :string,
       "alerts" => {:list, @alert_schema},
       "fetchedAt" => :string,
       "requestId" => :string
     }}
  end

  # The first rule the schema cannot express that the fetch breaks, or `nil`.
  defp violation(%{scope: scope, id: id, alerts: alerts}) do
    alert_ids = Enum.map(alerts, & &1.id)
    affects = Enum.flat_map(alerts, & &1.affects)

    cond do
      not scope_id?(scope, id) ->
        "the identifier of the scope is empty or not filterable"

      length(alerts) > @alert_count_max ->
        "the alerts exceed #{@alert_count_max}"

      length(Enum.uniq(alert_ids)) != length(alert_ids) ->
        "an alert identifier repeats"

      Enum.any?(alerts, &(String.trim(&1.summary) == "")) ->
        "a summary is blank"

      not Enum.all?(alerts, &(&1.url == nil or link?(&1.url))) ->
        "a url is not an http or https address"

      not Enum.all?(affects, &names_something?/1) ->
        "an entry of affects names nothing"

      not Enum.all?(affects, &filterable?/1) ->
        "an entry of affects names an agency or route that is not filterable"

      true ->
        nil
    end
  end

  defp scope_id?(:agency, id), do: Identifier.filterable?(id)
  defp scope_id?(:stop, id), do: id != ""

  defp names_something?(affect) do
    affect.agency_id != nil or affect.route_id != nil or affect.stop_id != nil
  end

  defp filterable?(%{agency_id: agency_id, route_id: route_id}) do
    Identifier.filterable_or_nil?(agency_id) and Identifier.filterable_or_nil?(route_id)
  end
end
