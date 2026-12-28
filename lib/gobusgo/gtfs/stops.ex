defmodule Gobusgo.Gtfs.Stops do
  @latitude_degrees_max 90
  @longitude_degrees_max 180

  @moduledoc """
  The stops of each route of a feed, from its stops.txt and the trips that
  serve them, as `Gobusgo.Transit.StopRecords` publishes them. Everything
  here is pure.

  A stop that belongs to a station, a platform, has the station's name,
  since its own can be a track's number, and its station is a parent stop of
  each route that serves the platform. A stop no trip serves and a station
  without a served platform are left out, and nothing but a repeated or an
  empty identifier is refused for one. GTFS states no direction for a stop.
  https://gtfs.org/documentation/schedule/reference/#stopstxt — checked 2026-12-27
  """

  alias Gobusgo.Gtfs.Csv
  alias Gobusgo.Gtfs.Identifiers
  alias Gobusgo.Gtfs.References
  alias Gobusgo.Gtfs.Routes
  alias Gobusgo.Gtfs.StopTimes
  alias Gobusgo.Transit.StopRecords

  @stops_file "stops.txt"
  @stop_times_file "stop_times.txt"
  @trips_file "trips.txt"

  # An empty location_type is a stop's as well.
  @stop_types [nil, "0"]
  @station_type "1"

  @type route_stops :: %{
          stops: [StopRecords.fetched_stop()],
          parent_stops: [StopRecords.fetched_stop()]
        }

  @typedoc """
  The stops of every route of the feed by its `route_id` there, empty for
  one without a trip, each list in the order of the stops' identifiers. The
  coverage is the box around the stops the trips serve.
  """
  @type t :: %{
          by_route: %{String.t() => route_stops()},
          coverage: %{lat: float(), lon: float(), lat_span: float(), lon_span: float()}
        }

  @typedoc """
  Why a row is refused, beside the reasons of `Gobusgo.Gtfs.Csv`.

    * `{:missing_value, column}` — the row leaves a field empty that a stop
      or a station needs.
    * `:repeated_stop` — an earlier row has the identifier.
    * `:not_a_stop` — trips serve a station, an entrance, or another place
      that is no stop.
    * `:unknown_station` — the feed lacks the stop's station.
    * `:parent_not_station` — the stop's station is another kind of place.
    * `{:invalid_coordinate, column}` — no number of degrees, or one off
      the globe.
    * `:unknown_stop` — the row of stop_times.txt names a stop the feed lacks.
  """
  @type reason ::
          {:missing_value, String.t()}
          | :repeated_stop
          | :not_a_stop
          | :unknown_station
          | :parent_not_station
          | {:invalid_coordinate, String.t()}
          | :unknown_stop

  @typedoc "`{:no_row, \"#{@trips_file}\"}` is a feed without a trip, which covers no place."
  @type error :: {:missing_file, String.t()} | {:no_row, String.t()} | Csv.error()

  @typedoc """
  The feed's identifier, the content of its files in chunks, by file name,
  among them the stop_times.txt that `stop_times` was read from, and its
  routes, which hold that of every trip. The chunks can be enumerated more
  than once.
  """
  @type request :: %{
          feed_id: String.t(),
          chunks: %{String.t() => Enumerable.t()},
          routes: Routes.t(),
          stop_times: StopTimes.t()
        }

  @doc "Reads the stops of a feed's routes, and checks that every stop time is at one."
  @spec read(request()) :: {:ok, t()} | {:error, error()}
  def read(%{chunks: %{@stops_file => _chunks}, stop_times: %{stop_ids: {}}}) do
    {:error, {:no_row, @trips_file}}
  end

  def read(%{chunks: %{@stops_file => stops_chunks} = chunks} = request) do
    %{feed_id: feed_id, routes: routes, stop_times: stop_times} = request

    with {:ok, places} <- read_places(stops_chunks),
         :ok <- check_stop_times(places, stop_times, chunks),
         served = served_stop_ids(routes, stop_times),
         context = %{
           feed_id: feed_id,
           places: places,
           route_ids: route_ids_by_stop(served, routes),
           station_ids: station_ids(places, stop_times)
         },
         {:ok, stops} <- read_stops(stops_chunks, context) do
      by_route = Map.new(served, fn {id, ids} -> {id, route_stops(ids, stops, places)} end)
      {:ok, %{by_route: by_route, coverage: coverage(stops, stop_times)}}
    end
  end

  def read(%{chunks: %{}}), do: {:error, {:missing_file, @stops_file}}

  # What a stop has to know of its station, for every row of the file.
  defp read_places(chunks) do
    Csv.reduce_rows(table(chunks), %{}, fn row, places ->
      with {:ok, id} <- Csv.required(row, "stop_id"),
           :ok <- check_new(places, id) do
        place = %{
          type: row["location_type"],
          name: Csv.text(row, "stop_name"),
          station_id: row["parent_station"]
        }

        {:ok, Map.put(places, id, place)}
      end
    end)
  end

  defp table(chunks) do
    %{
      name: @stops_file,
      chunks: chunks,
      required_columns: ["stop_id", "stop_name", "stop_lat", "stop_lon"],
      optional_columns: ["stop_code", "location_type", "parent_station"]
    }
  end

  defp check_new(places, id) when is_map_key(places, id), do: {:error, :repeated_stop}
  defp check_new(_places, _id), do: :ok

  defp check_stop_times(places, %{stop_ids: stop_ids}, %{@stop_times_file => chunks}) do
    References.check(%{
      file: @stop_times_file,
      chunks: chunks,
      column: "stop_id",
      ids: Tuple.to_list(stop_ids),
      known: places,
      reason: :unknown_stop
    })
  end

  # The stops that some trip of each route serves, once each and in order.
  # A route has a few patterns of stops, which most of its trips share.
  defp served_stop_ids(routes, %{trips_by_route: trips_by_route} = stop_times) do
    Map.new(routes, fn {route_id, _route} ->
      patterns = trips_by_route |> Map.get(route_id, []) |> Enum.uniq_by(& &1.stop_indexes)
      stop_ids = Enum.flat_map(patterns, &StopTimes.stop_ids(stop_times, &1))
      {route_id, stop_ids |> Enum.uniq() |> Enum.sort()}
    end)
  end

  # The published identifiers of the routes that serve each stop, in the
  # order riders look for them. The last route is put first in each list, so
  # that the first ends there.
  defp route_ids_by_stop(served, routes) do
    ordered = Enum.sort_by(routes, fn {_id, route} -> route_order(route) end, :desc)

    for {feed_route_id, %{id: route_id}} <- ordered,
        stop_id <- Map.fetch!(served, feed_route_id),
        reduce: %{} do
      route_ids -> Map.update(route_ids, stop_id, [route_id], &[route_id | &1])
    end
  end

  # Route 42 stands before route 101, and a name without a number after both.
  defp route_order(%{id: id, short_name: short_name, long_name: long_name}) do
    name = short_name || long_name

    case Integer.parse(name) do
      {number, rest} -> {0, number, rest, id}
      :error -> {1, 0, name, id}
    end
  end

  defp station_ids(places, %{stop_ids: stop_ids}) do
    for stop_id <- Tuple.to_list(stop_ids),
        station_id = Map.fetch!(places, stop_id).station_id,
        into: MapSet.new(),
        do: station_id
  end

  # The published stop of every row that a trip serves or that is the station
  # of one, by its identifier in the feed.
  defp read_stops(chunks, context) do
    Csv.reduce_rows(table(chunks), %{}, fn %{"stop_id" => id} = row, stops ->
      cond do
        is_map_key(context.route_ids, id) -> put_served_stop(row, stops, context)
        id in context.station_ids -> put_station(row, stops, context)
        true -> {:ok, stops}
      end
    end)
  end

  defp put_served_stop(%{"stop_id" => id} = row, stops, %{places: places} = context) do
    with :ok <- check_type(row["location_type"]),
         {:ok, name} <- stop_name(row, places),
         {:ok, position} <- position(row) do
      route_ids = Map.fetch!(context.route_ids, id)
      stop = stop(row, name, position, route_ids, context.feed_id)
      {:ok, Map.put(stops, id, stop)}
    end
  end

  defp put_station(%{"stop_id" => id} = row, stops, context) do
    with {:ok, name} <- Csv.required_text(row, "stop_name"),
         {:ok, position} <- position(row) do
      {:ok, Map.put(stops, id, stop(row, name, position, [], context.feed_id))}
    end
  end

  defp check_type(type) when type in @stop_types, do: :ok
  defp check_type(_type), do: {:error, :not_a_stop}

  defp stop_name(%{"parent_station" => nil} = row, _places) do
    Csv.required_text(row, "stop_name")
  end

  # A station's own row is refused where it has no name.
  defp stop_name(%{"parent_station" => station_id}, places) do
    case places do
      %{^station_id => %{type: @station_type, name: name}} -> {:ok, name}
      %{^station_id => %{}} -> {:error, :parent_not_station}
      %{} -> {:error, :unknown_station}
    end
  end

  defp position(row) do
    with {:ok, lat} <- degrees(row, "stop_lat", @latitude_degrees_max),
         {:ok, lon} <- degrees(row, "stop_lon", @longitude_degrees_max) do
      {:ok, %{lat: lat, lon: lon}}
    end
  end

  defp degrees(row, column, degrees_max) do
    with {:ok, text} <- Csv.required(row, column) do
      case Float.parse(text) do
        {degrees, ""} when abs(degrees) <= degrees_max -> {:ok, degrees}
        _other -> {:error, {:invalid_coordinate, column}}
      end
    end
  end

  defp stop(%{"stop_id" => id} = row, name, %{lat: lat, lon: lon}, route_ids, feed_id) do
    %{
      id: Identifiers.scoped(feed_id, id),
      name: name,
      lat: lat,
      lon: lon,
      code: Csv.text(row, "stop_code"),
      direction: nil,
      route_ids: route_ids
    }
  end

  defp route_stops(stop_ids, stops, places) do
    station_ids =
      for id <- stop_ids, station_id = Map.fetch!(places, id).station_id, do: station_id

    %{
      stops: Enum.map(stop_ids, &Map.fetch!(stops, &1)),
      parent_stops: station_ids |> Enum.uniq() |> Enum.sort() |> Enum.map(&Map.fetch!(stops, &1))
    }
  end

  defp coverage(stops, %{stop_ids: stop_ids}) do
    served = for stop_id <- Tuple.to_list(stop_ids), do: Map.fetch!(stops, stop_id)
    {south, north} = served |> Enum.map(& &1.lat) |> Enum.min_max()
    {west, east} = served |> Enum.map(& &1.lon) |> Enum.min_max()

    %{
      lat: (south + north) / 2,
      lon: (west + east) / 2,
      lat_span: north - south,
      lon_span: east - west
    }
  end
end
