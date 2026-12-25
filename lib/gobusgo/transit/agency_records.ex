defmodule Gobusgo.Transit.AgencyRecords do
  alias Gobusgo.CloudEvent

  @topic "transit.agencies.state"
  @key_separator "/"
  @agency_key_prefix "agency/"
  @manifest_key_prefix "manifest/"
  @agency_type CloudEvent.type(%{name: "agency.processed", version: 2})
  @manifest_type CloudEvent.type(%{name: "agency.fetch.completed", version: 2})

  @moduledoc """
  The published form of one fetch of a feed's agencies: one record per
  agency and one manifest record that completes the fetch. Everything here
  is pure, so the records are a function of the fetch alone and a repeated
  build yields the same bytes.

  A feed is one source's set of agencies, published whole by each fetch, and
  every record names the feed it belongs to. A feed identifier is a
  non-empty string without `#{@key_separator}`, so the keys of two feeds
  never meet. An agency identifier is opaque and unique within an instance,
  across feeds, and is one a filter can name
  (`Gobusgo.Transit.Identifier.filterable?/1`).

  Every record goes to the topic `#{@topic}` and holds one
  `Gobusgo.CloudEvent` whose `source` is the one `build/1` is given and
  whose `time` is the fetch time.

  ## Agency record

  One per agency, in identifier order.

    * Key: `#{@agency_key_prefix}<feed id>/<agency id>`.
    * `type`: `#{@agency_type}`.
    * `id`: `<requestId>/#{@agency_key_prefix}<feed id>/<agency id>`.
    * `subject`: the agency identifier.
    * `data.agency`: `id`, `name`, `url`, `timezone`, and `coverage` with
      `lat`, `lon`, `latSpan`, and `lonSpan`, the center and the whole height
      and width, in degrees, of the box the agency covers.
    * `data.feedId`: the feed identifier.
    * `data.fetchedAt`: the fetch time in UTC extended ISO 8601.
    * `data.requestId`: the request identifier of the fetch.

  ## Manifest record

  One per fetch.

    * Key: `#{@manifest_key_prefix}<feed id>`.
    * `type`: `#{@manifest_type}`.
    * `id`: `<requestId>/#{@manifest_key_prefix}<feed id>`.
    * `subject`: the feed identifier.
    * `data.agencyIds`: the identifier of every agency in the fetch, sorted.
    * `data.feedId`, `data.fetchedAt`, and `data.requestId`: as in an agency
      record.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Publisher
  alias Gobusgo.RequestId
  alias Gobusgo.Schema
  alias Gobusgo.Transit.Identifier

  @type t :: %{agencies: [Publisher.topic_record()], manifest: Publisher.topic_record()}

  @type feed_id :: String.t()

  @type agency :: %{
          id: String.t(),
          name: String.t(),
          url: String.t(),
          timezone: String.t(),
          coverage: %{lat: number(), lon: number(), lat_span: number(), lon_span: number()}
        }

  @typedoc "One fetch of a feed's agencies, and the CloudEvent `source` its records name."
  @type fetch :: %{
          feed_id: feed_id(),
          source: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          agencies: [agency()]
        }

  @typedoc """
  What one record holds. An agency is the JSON object of `data.agency`,
  limited to the fields this module documents.
  """
  @type decoded ::
          {:agency,
           %{
             feed_id: feed_id(),
             request_id: RequestId.t(),
             fetched_at: DateTime.t(),
             agency: %{String.t() => term()}
           }}
          | {:manifest,
             %{
               feed_id: feed_id(),
               request_id: RequestId.t(),
               fetched_at: DateTime.t(),
               agency_ids: [String.t()]
             }}

  @typedoc """
    * `:invalid_json` — the value is not JSON.
    * `:schema_mismatch` — the value is not a record `build/1` produces.
    * `:unsupported_type` — the value is an event of another `type`.
  """
  @type decode_error :: :invalid_json | :schema_mismatch | :unsupported_type

  @coverage_fields ["lat", "lon", "latSpan", "lonSpan"]
  @agency_fields ["id", "name", "url", "timezone", "coverage"]

  @agency_data_schema {:map,
                       %{
                         "agency" =>
                           {:map,
                            %{
                              "id" => :string,
                              "name" => :string,
                              "url" => :string,
                              "timezone" => :string,
                              "coverage" =>
                                {:map,
                                 %{
                                   "lat" => :number,
                                   "lon" => :number,
                                   "latSpan" => :number,
                                   "lonSpan" => :number
                                 }}
                            }},
                         "feedId" => :string,
                         "fetchedAt" => :string,
                         "requestId" => :string
                       }}

  @manifest_data_schema {:map,
                         %{
                           "agencyIds" => {:list, :string},
                           "feedId" => :string,
                           "fetchedAt" => :string,
                           "requestId" => :string
                         }}

  @doc "The topic the records go to."
  @spec topic() :: String.t()
  def topic, do: @topic

  @doc """
  Returns the records that publish `fetch`. Raises
  `Gobusgo.Assert.AssertionError` when the feed identifier is empty or holds
  `#{@key_separator}`, the request identifier is not a UUID version 7, an
  agency identifier repeats or is not filterable, or a field of an agency
  has another type than `t:agency/0` gives it.
  """
  @spec build(fetch()) :: t()
  def build(%{feed_id: feed_id, source: source, agencies: agencies} = fetch) do
    %{request_id: request_id, fetched_at: %DateTime{} = fetched_at} = fetch
    Assert.condition(feed_id?(feed_id), "feed identifier is invalid, got: #{inspect(feed_id)}")
    Assert.condition(RequestId.valid?(request_id), "request identifier must be a UUID version 7")

    agencies = Enum.sort_by(agencies, & &1.id)
    agency_ids = Enum.map(agencies, & &1.id)
    Assert.condition(agency_ids == Enum.dedup(agency_ids), "agency identifiers must be unique")

    provenance = %{
      "feedId" => feed_id,
      "fetchedAt" => DateTime.to_iso8601(fetched_at, :extended),
      "requestId" => request_id
    }

    context = %{
      feed_id: feed_id,
      source: source,
      request_id: request_id,
      fetched_at: fetched_at,
      provenance: provenance
    }

    %{
      agencies: Enum.map(agencies, &agency_record(&1, context)),
      manifest:
        record(context, %{
          key: @manifest_key_prefix <> feed_id,
          type: @manifest_type,
          subject: feed_id,
          data: Map.put(provenance, "agencyIds", agency_ids)
        })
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
        @agency_type -> decode_agency(data)
        @manifest_type -> decode_manifest(data)
        _other -> {:error, :unsupported_type}
      end
    end
  end

  defp decode_agency(data) do
    with nil <- Schema.mismatch(data, @agency_data_schema),
         {:ok, fetch} <- decode_fetch(data),
         %{"id" => id, "coverage" => coverage} = agency = data["agency"],
         true <- Identifier.filterable?(id) do
      agency =
        agency
        |> Map.take(@agency_fields)
        |> Map.put("coverage", Map.take(coverage, @coverage_fields))

      {:ok, {:agency, Map.put(fetch, :agency, agency)}}
    else
      _mismatch -> {:error, :schema_mismatch}
    end
  end

  defp decode_manifest(data) do
    with nil <- Schema.mismatch(data, @manifest_data_schema),
         {:ok, fetch} <- decode_fetch(data),
         true <- Enum.all?(data["agencyIds"], &Identifier.filterable?/1) do
      {:ok, {:manifest, Map.put(fetch, :agency_ids, data["agencyIds"])}}
    else
      _mismatch -> {:error, :schema_mismatch}
    end
  end

  defp decode_fetch(%{"feedId" => feed_id, "requestId" => request_id} = data) do
    with true <- feed_id?(feed_id),
         true <- RequestId.valid?(request_id),
         {:ok, fetched_at, 0} <- DateTime.from_iso8601(data["fetchedAt"]) do
      {:ok, %{feed_id: feed_id, request_id: request_id, fetched_at: fetched_at}}
    else
      _mismatch -> :error
    end
  end

  defp feed_id?(feed_id) do
    is_binary(feed_id) and feed_id != "" and not String.contains?(feed_id, @key_separator)
  end

  defp agency_record(%{id: id, coverage: coverage} = agency, %{feed_id: feed_id} = context) do
    data =
      Map.put(context.provenance, "agency", %{
        "id" => id,
        "name" => agency.name,
        "url" => agency.url,
        "timezone" => agency.timezone,
        "coverage" => %{
          "lat" => coverage.lat,
          "lon" => coverage.lon,
          "latSpan" => coverage.lat_span,
          "lonSpan" => coverage.lon_span
        }
      })

    Assert.schema(data, @agency_data_schema)
    Identifier.assert_filterable(id, "agency identifier")
    key = @agency_key_prefix <> feed_id <> @key_separator <> id
    record(context, %{key: key, type: @agency_type, subject: id, data: data})
  end

  defp record(%{request_id: request_id} = context, %{key: key} = event) do
    CloudEvent.record(@topic, %{
      id: request_id <> "/" <> key,
      source: context.source,
      type: event.type,
      time: context.fetched_at,
      subject: event.subject,
      partition_key: key,
      data: event.data
    })
  end
end
