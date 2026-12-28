defmodule Gobusgo.Gtfs.Routes do
  @moduledoc """
  The routes of a feed, from its routes.txt, as
  `Gobusgo.Transit.RouteRecords` publishes them. Everything here is pure.

  Every route of the file is read, whether or not a trip runs on it. A route
  goes by its short name, or its long name where it has no short one, and
  one with neither is refused. A color that is not six hexadecimal digits is
  left out, as an empty one is, since riders lose nothing else by it.
  https://gtfs.org/documentation/schedule/reference/#routestxt — checked 2026-12-27
  """

  alias Gobusgo.Gtfs.Agency
  alias Gobusgo.Gtfs.Csv
  alias Gobusgo.Gtfs.Identifiers
  alias Gobusgo.Gtfs.References
  alias Gobusgo.Gtfs.Trips
  alias Gobusgo.Transit.Identifier
  alias Gobusgo.Transit.RouteRecords

  @routes_file "routes.txt"
  @trips_file "trips.txt"

  @typedoc "Each route by its `route_id` in the feed. Its own `id` is the published one."
  @type t :: %{String.t() => RouteRecords.route()}

  @typedoc """
  Why a row is refused, beside the reasons of `Gobusgo.Gtfs.Csv`.

    * `{:missing_value, column}` — the row leaves a required field empty.
    * `{:unfilterable_identifier, column}` — the published identifier is not
      one a filter can name, for a comma in it or its length.
    * `:repeated_route` — an earlier row has the route's identifier.
    * `:unknown_agency` — the route names an agency other than the feed's.
    * `:missing_route_name` — the route has neither name.
    * `:unknown_route` — the row of trips.txt names a route the feed lacks.
  """
  @type reason ::
          {:missing_value, String.t()}
          | {:unfilterable_identifier, String.t()}
          | :repeated_route
          | :unknown_agency
          | :missing_route_name
          | :unknown_route

  @type error :: {:missing_file, String.t()} | Csv.error()

  @typedoc """
  The feed's agency, the content of its files in chunks, by file name, among
  them the trips.txt that `trips` was read from. The chunks can be
  enumerated more than once.
  """
  @type request :: %{
          agency: Agency.t(),
          chunks: %{String.t() => Enumerable.t()},
          trips: Trips.t()
        }

  @doc "Reads the routes of a feed, and checks that every trip runs on one."
  @spec read(request()) :: {:ok, t()} | {:error, error()}
  def read(%{agency: agency, chunks: %{@routes_file => routes_chunks} = chunks, trips: trips}) do
    with {:ok, routes} <- read_routes(routes_chunks, agency),
         :ok <- check_trips(routes, trips, chunks) do
      {:ok, routes}
    end
  end

  def read(%{chunks: %{}}), do: {:error, {:missing_file, @routes_file}}

  defp read_routes(chunks, agency) do
    table = %{
      name: @routes_file,
      chunks: chunks,
      required_columns: ["route_id"],
      optional_columns: ["agency_id", "route_short_name", "route_long_name", "route_color"]
    }

    Csv.reduce_rows(table, %{}, &put_route(&1, &2, agency))
  end

  defp put_route(row, routes, %{id: agency_id, feed_agency_id: feed_agency_id}) do
    with {:ok, feed_route_id} <- Csv.required(row, "route_id"),
         :ok <- check_new(routes, feed_route_id),
         {:ok, id} <- route_id(agency_id, feed_route_id),
         :ok <- check_agency(row["agency_id"], feed_agency_id),
         {:ok, names} <- names(row) do
      route = Map.merge(names, %{id: id, agency_id: agency_id, color: color(row["route_color"])})
      {:ok, Map.put(routes, feed_route_id, route)}
    end
  end

  defp check_new(routes, id) when is_map_key(routes, id), do: {:error, :repeated_route}
  defp check_new(_routes, _id), do: :ok

  # The agency's identifier is the feed's own.
  defp route_id(agency_id, feed_route_id) do
    id = Identifiers.scoped(agency_id, feed_route_id)

    if Identifier.filterable?(id),
      do: {:ok, id},
      else: {:error, {:unfilterable_identifier, "route_id"}}
  end

  # A feed of one agency can leave a route's agency out.
  defp check_agency(nil, _feed_agency_id), do: :ok
  defp check_agency(feed_agency_id, feed_agency_id), do: :ok
  defp check_agency(_other, _feed_agency_id), do: {:error, :unknown_agency}

  defp names(row) do
    case {Csv.text(row, "route_short_name"), Csv.text(row, "route_long_name")} do
      {nil, nil} -> {:error, :missing_route_name}
      {short_name, long_name} -> {:ok, %{short_name: short_name, long_name: long_name}}
    end
  end

  defp color(text) do
    case RouteRecords.color?(text) do
      true -> text
      false -> nil
    end
  end

  defp check_trips(routes, trips, %{@trips_file => trips_chunks}) do
    References.check(%{
      file: @trips_file,
      chunks: trips_chunks,
      column: "route_id",
      ids: Enum.map(Map.values(trips), & &1.route_id),
      known: routes,
      reason: :unknown_route
    })
  end
end
