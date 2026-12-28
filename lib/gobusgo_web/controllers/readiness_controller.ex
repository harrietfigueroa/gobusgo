defmodule GobusgoWeb.ReadinessController do
  @retry_after_seconds 5
  @tiles_timeout_ms 1_000

  @moduledoc """
  Answers whether the views of the source families the instance's region
  runs, as `Gobusgo.Credits` derives them from its providers, hold what a
  start fills them with. Where the region runs `:one_bus_away`, that is the
  answer of `Gobusgo.OneBusAway.Readiness`, and where it runs `:gtfs` that of
  `Gobusgo.Gtfs.Readiness`, which waits for a bounded time. No other source
  family has views a start waits for, so a region that runs neither is ready
  once started. It starts no fetch.

  The statuses, headers, and bodies are described in
  `priv/openapi.private.json`; while the views are filling the answer asks
  the reader to retry after #{@retry_after_seconds} seconds and names the
  gap in `detail`.

  Both answers also hold the freshness of the current route and stop tile
  archive, as `GobusgoWeb.RouteStopTiles.freshness/1` judges it, and an
  archive whose name holds no build time is `"stale"` with no age. The
  archive never changes the status or the code, so a failing tile build
  leaves the instance ready.

  The tile process answers nothing while it reads the archive it adopts, so
  the answer waits at most #{@tiles_timeout_ms} milliseconds for it. A
  process that does not answer by then, or is not running, is reported as
  no archive, and `Route stop tiles not answered` is logged at `warning`.
  """

  use Phoenix.Controller, formats: [:json]

  require Logger

  alias Gobusgo.Config
  alias Gobusgo.Credits
  alias Gobusgo.Gtfs.Readiness, as: FeedReadiness
  alias Gobusgo.OneBusAway.Readiness
  alias Gobusgo.Region
  alias GobusgoWeb.ErrorJSON
  alias GobusgoWeb.RouteStopTiles

  @doc ~s(Answers that the views are full, or that they are still filling.)
  @spec show(Plug.Conn.t(), map()) :: Plug.Conn.t()
  def show(conn, _params) do
    freshness =
      RouteStopTiles.freshness(%{destination: tiles_destination(), now: DateTime.utc_now()})

    tiles = tiles(freshness)

    {:ok, region} = Config.region()

    case readiness(region) do
      :ready ->
        json(conn, Map.merge(%{"status" => "ready"}, tiles))

      {:filling, gap} ->
        problem = ErrorJSON.problem(%{status: 503, detail: detail(gap)})

        conn
        |> put_resp_header("retry-after", Integer.to_string(@retry_after_seconds))
        |> put_status(503)
        |> json(Map.merge(problem, tiles))
    end
  end

  defp readiness(%Region{} = region) do
    with :ready <- one_bus_away_readiness(region), do: FeedReadiness.read(region, [])
  end

  defp one_bus_away_readiness(region) do
    if Credits.serves?(region, :one_bus_away), do: Readiness.read([]), else: :ready
  end

  defp tiles_destination do
    RouteStopTiles.current_destination(RouteStopTiles, @tiles_timeout_ms)
  catch
    :exit, reason ->
      Logger.warning("Route stop tiles not answered", reason: inspect(reason))
      nil
  end

  defp tiles(:none), do: %{"tiles" => "none"}
  defp tiles(:unrecognized), do: %{"tiles" => "stale"}

  defp tiles({:current, age_seconds}),
    do: %{"tiles" => "current", "tilesAgeSeconds" => age_seconds}

  defp tiles({:stale, age_seconds}), do: %{"tiles" => "stale", "tilesAgeSeconds" => age_seconds}

  defp detail(:agency_fetch_absent), do: "No agency fetch is available yet."

  defp detail({:route_items_unattempted, 1}), do: "1 route item has not been fetched yet."

  defp detail({:route_items_unattempted, count}) when count > 1 do
    "#{count} route items have not been fetched yet."
  end

  defp detail({:feeds_unattempted, 1}), do: "1 transit feed has not been attempted yet."

  defp detail({:feeds_unattempted, count}) when count > 1 do
    "#{count} transit feeds have not been attempted yet."
  end
end
