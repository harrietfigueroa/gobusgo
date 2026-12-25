defmodule GobusgoWeb.AgencyJSON do
  @moduledoc """
  The bodies of the agency responses: `data`, the documented fields of each
  agency, and `meta`, the fetch they come from. Everything here is pure.

  `components.schemas.AgencyCollection` and `components.schemas.AgencyResource`
  in `priv/openapi.json` describe the two bodies.
  """

  alias Gobusgo.Transit.AgencyView.State

  @doc "Every agency of `fetch` in identifier order, with their count in `meta`."
  @spec index(State.fetch()) :: %{String.t() => term()}
  def index(%{agency_ids: agency_ids, agencies: agencies} = fetch) do
    %{
      "data" => for(agency_id <- agency_ids, do: agencies |> Map.fetch!(agency_id) |> agency()),
      "meta" => Map.put(meta(fetch), "count", length(agency_ids))
    }
  end

  @doc "One agency of `fetch`."
  @spec show(%{agency: State.agency(), fetch: State.fetch()}) :: %{String.t() => term()}
  def show(%{agency: agency, fetch: fetch}) do
    %{"data" => agency(agency), "meta" => meta(fetch)}
  end

  defp agency(%{"coverage" => coverage} = agency) do
    %{
      "id" => Map.fetch!(agency, "id"),
      "name" => Map.fetch!(agency, "name"),
      "url" => Map.fetch!(agency, "url"),
      "timezone" => Map.fetch!(agency, "timezone"),
      "coverage" => %{
        "lat" => Map.fetch!(coverage, "lat"),
        "lon" => Map.fetch!(coverage, "lon"),
        "latSpan" => Map.fetch!(coverage, "latSpan"),
        "lonSpan" => Map.fetch!(coverage, "lonSpan")
      }
    }
  end

  defp meta(%{fetched_at: fetched_at, request_id: request_id}) do
    %{"fetchedAt" => DateTime.to_iso8601(fetched_at, :extended), "requestId" => request_id}
  end
end
