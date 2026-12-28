defmodule Gobusgo.Gtfs.RoutePaths do
  alias Gobusgo.Transit.TripPath

  @line_count_max TripPath.polyline_count_max()

  @moduledoc """
  The lines of each route of a feed and the directions it runs in, from its
  shapes.txt and its trips, as `Gobusgo.Transit.RoutePathRecords` publishes
  them. Everything here is pure, and depends on what the rows hold and never
  on their order.

  Every trip of the feed counts once, whatever dates it runs on, so a
  route's lines and stops keep their order for as long as the feed is the
  same.

  A route's lines are its shapes, the one most trips follow first, and two
  shapes with the same points are one line. The lines belong to the route,
  and its directions have none. A trip without a shape adds no line: one
  drawn straight between its stops would be the shortest way for the other
  trips there, and `Gobusgo.Transit.TripPath` would take them along it.

  A route has a direction for each `direction_id` of its trips, and one
  without an identifier for the trips that have none.
  https://gtfs.org/documentation/schedule/reference/#tripstxt — checked 2026-12-27
  """

  alias Gobusgo.Gtfs.Identifiers
  alias Gobusgo.Gtfs.References
  alias Gobusgo.Gtfs.Routes
  alias Gobusgo.Gtfs.Shapes
  alias Gobusgo.Gtfs.StopTimes
  alias Gobusgo.Transit.RoutePathRecords

  @routes_file "routes.txt"

  @type route_path :: %{
          polylines: [RoutePathRecords.polyline()],
          directions: [RoutePathRecords.direction()]
        }

  @typedoc "The path of every route of the feed by its `route_id` there, empty for one without a trip."
  @type t :: %{String.t() => route_path()}

  @typedoc """
  `:too_many_lines` is a row of routes.txt whose route has more than
  #{@line_count_max} lines, which no record holds. Every other reason is one
  of `Gobusgo.Gtfs.Shapes`.
  """
  @type error :: Shapes.error()

  @typedoc """
  The feed's identifier, the content of its files in chunks, by file name,
  its routes, and what was read of its trips and stop times. The chunks can
  be enumerated more than once.
  """
  @type request :: %{
          feed_id: String.t(),
          chunks: %{String.t() => Enumerable.t()},
          routes: Routes.t(),
          stop_times: StopTimes.t()
        }

  @doc "Reads the path of every route of a feed."
  @spec read(request()) :: {:ok, t()} | {:error, error()}
  def read(%{chunks: chunks, routes: routes, stop_times: stop_times} = request) do
    with {:ok, shapes} <- Shapes.read(%{chunks: chunks, shape_ids: shape_ids(stop_times)}),
         lines =
           Map.new(routes, fn {id, _route} -> {id, lines(trips(stop_times, id), shapes)} end),
         :ok <- check_line_counts(lines, chunks) do
      {:ok, Map.new(lines, fn {id, lines} -> {id, route_path(id, lines, request)} end)}
    end
  end

  defp trips(%{trips_by_route: trips_by_route}, route_id),
    do: Map.get(trips_by_route, route_id, [])

  defp shape_ids(%{trips_by_route: trips_by_route}) do
    for {_route_id, trips} <- trips_by_route,
        %{shape_id: shape_id} when shape_id != nil <- trips,
        into: MapSet.new(),
        do: shape_id
  end

  # A line of several shapes stands where the first of their identifiers puts
  # it among lines as used.
  defp lines(trips, shapes) do
    trips
    |> Enum.group_by(&Map.get(shapes, &1.shape_id), & &1.shape_id)
    |> Map.delete(nil)
    |> Enum.sort_by(fn {_line, shape_ids} -> {-length(shape_ids), Enum.min(shape_ids)} end)
    |> Enum.map(fn {line, _shape_ids} -> line end)
  end

  defp check_line_counts(lines, %{@routes_file => chunks}) do
    References.check(%{
      file: @routes_file,
      chunks: chunks,
      column: "route_id",
      ids: Map.keys(lines),
      known: Map.reject(lines, fn {_id, lines} -> length(lines) > @line_count_max end),
      reason: :too_many_lines
    })
  end

  defp route_path(route_id, lines, %{feed_id: feed_id, stop_times: stop_times}) do
    # No direction, `nil`, sorts after the numbers.
    by_direction =
      stop_times |> trips(route_id) |> Enum.group_by(& &1.direction_id) |> Enum.sort()

    directions =
      for {direction_id, trips} <- by_direction do
        stop_ids = trips |> patterns(stop_times) |> merged_stop_ids()

        %{
          id: direction_id && Integer.to_string(direction_id),
          name: headsign(trips),
          stop_ids: Enum.map(stop_ids, &Identifiers.scoped(feed_id, &1)),
          polylines: []
        }
      end

    %{polylines: Enum.map(lines, &%{points: &1}), directions: directions}
  end

  # The headsign most of the trips have, and of two as frequent the first in
  # the alphabet.
  defp headsign(trips) do
    trips
    |> Enum.frequencies_by(& &1.headsign)
    |> Map.delete(nil)
    |> Enum.min_by(fn {headsign, count} -> {-count, headsign} end, fn -> {nil, 0} end)
    |> elem(0)
  end

  # The sequences of stops the trips serve, the most frequent first, each
  # with a stop it comes back to at the first visit alone. Two as frequent
  # are told apart by their stops, since the index of a stop follows the
  # order of the rows.
  defp patterns(trips, stop_times) do
    trips
    |> Enum.group_by(& &1.stop_indexes)
    |> Enum.map(fn {_stop_indexes, [trip | _rest] = trips} ->
      {-length(trips), StopTimes.stop_ids(stop_times, trip)}
    end)
    |> Enum.sort()
    |> Enum.map(fn {_count, stop_ids} -> Enum.uniq(stop_ids) end)
  end

  defp merged_stop_ids([first | others]), do: Enum.reduce(others, first, &merge/2)

  # Puts each stop of `pattern` that `merged` lacks after the one it follows
  # there. Those the pattern starts with go before the first stop the two
  # share, and a pattern that shares none goes to the end.
  defp merge(pattern, merged) do
    known = MapSet.new(merged)

    case Enum.split_while(pattern, &(&1 not in known)) do
      {[], stop_ids} ->
        insert(stop_ids, merged, known)

      {unshared, []} ->
        merged ++ unshared

      {before, [shared | _rest] = stop_ids} ->
        {earlier, later} = Enum.split_while(merged, &(&1 != shared))
        insert(stop_ids, earlier ++ before ++ later, known)
    end
  end

  defp insert([shared | stop_ids], merged, known) do
    {merged, _last} =
      Enum.reduce(stop_ids, {merged, shared}, fn stop_id, {merged, previous} ->
        if stop_id in known do
          {merged, stop_id}
        else
          {earlier, [^previous | later]} = Enum.split_while(merged, &(&1 != previous))
          {earlier ++ [previous, stop_id | later], stop_id}
        end
      end)

    merged
  end
end
