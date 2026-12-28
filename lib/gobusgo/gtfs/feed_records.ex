defmodule Gobusgo.Gtfs.FeedRecords do
  @source "/gobusgo/processor/gtfs/schedule"

  @moduledoc """
  Everything one feed publishes: the records of its agency, its routes, and
  each route's stops, path, and schedules, or the one reason the feed is
  refused. Everything here is pure.

  The whole feed is read and judged before the first record is returned, so
  a feed with a fault anywhere publishes nothing. The records name
  `#{@source}` as their `source`.

  A route that was published before and is gone from the feed is in no
  route record, and has a record with no stops, one with neither lines nor
  directions, and one with no trips for each service date. Those replace what
  the views hold of it, which nothing else removes.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Gtfs.Agency
  alias Gobusgo.Gtfs.Csv
  alias Gobusgo.Gtfs.Identifiers
  alias Gobusgo.Gtfs.RoutePaths
  alias Gobusgo.Gtfs.Routes
  alias Gobusgo.Gtfs.Schedules
  alias Gobusgo.Gtfs.ServiceCalendar
  alias Gobusgo.Gtfs.ServiceDays
  alias Gobusgo.Gtfs.Stops
  alias Gobusgo.Gtfs.StopTimes
  alias Gobusgo.Gtfs.Trips
  alias Gobusgo.Publisher
  alias Gobusgo.RequestId
  alias Gobusgo.Transit.AgencyRecords
  alias Gobusgo.Transit.RoutePathRecords
  alias Gobusgo.Transit.RouteRecords
  alias Gobusgo.Transit.RouteScheduleRecords
  alias Gobusgo.Transit.StopRecords

  @no_stops %{stops: [], parent_stops: []}
  @no_path %{polylines: [], directions: []}

  @typedoc """
  A feed to read: its identifier, the content of its files in chunks, by
  file name, the service days wanted, and the fetch its records name. The
  chunks can be enumerated more than once.

  `published_route_ids` holds the published identifiers of the routes the
  views can still hold, none where the views are empty. One of another feed
  raises `Gobusgo.Assert.AssertionError`.
  """
  @type request :: %{
          feed_id: String.t(),
          chunks: %{String.t() => Enumerable.t()},
          service_days: [ServiceDays.service_day(), ...],
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          published_route_ids: Enumerable.t(String.t())
        }

  @typedoc """
  `batches` holds the records of one `Gobusgo.Publisher.publish/2` call
  each, to be published in order, each once every call before it returned
  `:ok`. A schedule is built when the batches reach it, one route and one
  date at a time, from memory: no file of the feed is read again, and none of
  its records can be refused.

  `route_ids` holds the identifier of every route the batches publish, those
  gone from the feed included.
  """
  @type t :: %{
          batches: Enumerable.t([Publisher.topic_record(), ...]),
          route_ids: [String.t()]
        }

  @typedoc """
  The first fault found: a file the feed cannot do without, a file without a
  row, a feed without a calendar, or a row with its file, its line, and a
  reason of the module that read it.
  """
  @type error ::
          {:missing_file, String.t()} | {:no_row, String.t()} | :no_calendar | Csv.error()

  @doc "Reads a whole feed into the records that publish it."
  @spec read(request()) :: {:ok, t()} | {:error, error()}
  def read(%{feed_id: feed_id, service_days: service_days, chunks: chunks} = request) do
    published_route_ids = Enum.to_list(request.published_route_ids)
    foreign = Enum.reject(published_route_ids, &Identifiers.scoped?(feed_id, &1))
    Assert.condition(foreign == [], "routes of another feed than #{feed_id}: #{inspect(foreign)}")

    with {:ok, calendar} <- ServiceCalendar.read(chunks),
         {:ok, trips} <- Trips.read(chunks),
         :ok <- ServiceCalendar.check_trips(calendar, %{chunks: chunks, trips: trips}),
         {:ok, agency} <- Agency.read(Map.take(request, [:feed_id, :chunks, :service_days])),
         {:ok, routes} <- Routes.read(%{agency: agency, chunks: chunks, trips: trips}),
         days = days(service_days, calendar),
         {:ok, stop_times} <-
           StopTimes.read(%{chunks: chunks, trips: trips, service_ids: service_ids(days)}),
         feed = %{feed_id: feed_id, chunks: chunks, routes: routes, stop_times: stop_times},
         {:ok, stops} <- Stops.read(feed),
         {:ok, paths} <- RoutePaths.read(feed) do
      fetch = %{
        source: @source,
        request_id: request.request_id,
        fetched_at: request.fetched_at
      }

      agency = Map.put(agency, :coverage, stops.coverage)

      published_routes =
        published_routes(%{
          routes: routes,
          stops: stops.by_route,
          paths: paths,
          trips: stop_times.trips_by_route,
          published_route_ids: published_route_ids
        })

      schedules =
        Schedules.stream(%{
          feed_id: feed_id,
          routes: published_routes,
          stop_times: stop_times,
          days: days
        })

      {:ok,
       %{
         batches:
           Stream.concat([
             agency_batches(agency, fetch),
             [[RouteRecords.build(routes_fetch(agency, routes, fetch))]],
             batches(published_routes, &StopRecords.build(route_fetch(&1, &1.stops, fetch))),
             batches(published_routes, &RoutePathRecords.build(route_fetch(&1, &1.path, fetch))),
             Stream.map(schedules, &[RouteScheduleRecords.build(Map.merge(fetch, &1))])
           ]),
         route_ids: Enum.map(published_routes, & &1.id)
       }}
    end
  end

  defp days(service_days, calendar) do
    for %{date: date} = service_day <- service_days do
      Map.put(service_day, :service_ids, ServiceCalendar.active_service_ids(calendar, date))
    end
  end

  defp service_ids(days) do
    Enum.reduce(days, MapSet.new(), &MapSet.union(&1.service_ids, &2))
  end

  # Every route of the feed and every one gone from it, in the order of their
  # published identifiers.
  defp published_routes(%{routes: routes, stops: stops, paths: paths, trips: trips} = input) do
    present =
      for {feed_route_id, %{id: id}} <- routes do
        %{
          id: id,
          stops: Map.fetch!(stops, feed_route_id),
          path: Map.fetch!(paths, feed_route_id),
          trips: Map.get(trips, feed_route_id, [])
        }
      end

    gone =
      for id <- Enum.uniq(input.published_route_ids) -- Enum.map(present, & &1.id) do
        %{id: id, stops: @no_stops, path: @no_path, trips: []}
      end

    Enum.sort_by(present ++ gone, & &1.id)
  end

  # The manifest completes the agency's fetch, so it is published once the
  # agency is.
  defp agency_batches(%{id: id} = agency, fetch) do
    fetch = Map.merge(fetch, %{feed_id: id, agencies: [agency]})
    %{agencies: agencies, manifest: manifest} = AgencyRecords.build(fetch)
    [agencies, [manifest]]
  end

  defp routes_fetch(%{id: id}, routes, fetch) do
    Map.merge(fetch, %{agency_id: id, routes: Map.values(routes)})
  end

  defp route_fetch(%{id: id}, content, fetch) do
    fetch |> Map.merge(content) |> Map.put(:route_id, id)
  end

  defp batches(routes, build) do
    routes |> Enum.map(build) |> Enum.chunk_every(Publisher.record_count_max())
  end
end
