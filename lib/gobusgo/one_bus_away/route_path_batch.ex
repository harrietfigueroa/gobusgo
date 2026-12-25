defmodule Gobusgo.OneBusAway.RoutePathBatch do
  @source "/gobusgo/processor/oba/stops-for-route"
  @direction_grouping_type "direction"

  @moduledoc """
  Processes one stored response of a route's stops and paths: the response
  at a destination, read through `Gobusgo.Reader` and published through
  `Gobusgo.Publisher` as two records in one call: one that holds the
  route's paths, then one that holds its stops. This module orchestrates and
  logs; the stored form of the input lives in
  `Gobusgo.OneBusAway.RawRoutePathResponse` and the published forms in
  `Gobusgo.Transit.RoutePathRecords` and `Gobusgo.Transit.StopRecords`.
  Both records name `#{@source}` as their `source`.

  The directions of the route path are the groups of every stop grouping
  of type `#{@direction_grouping_type}`, in the response's order. A
  grouping of another type gives no direction.

  The parent stops of the stops record are the response's that no route
  serves directly. One the response names routes for is a stop of those
  routes, whose own responses hold it, so it is left out.

  `process/2` runs in the calling process and starts none. It names no
  backend; application configuration selects them. It keeps nothing between
  calls, so every valid response is published, changed or not, and a
  repeated call publishes the same records again.

  ## Results

  `{:ok, result}`, where `result` holds the `:destination`, the `:route_id`,
  the `:request_id` and `:fetched_at` of the fetch, the `:polyline_count` of
  the whole route, and the `:stop_count` of its stops and their published
  parent stops together.

  `{:error, failure}`, a `t:Gobusgo.OneBusAway.BatchFailure.t/0` whose
  `:stage` is `:read`, `:parse`, or `:publish_route_path`. Nothing is
  published for a failure at `:read` or `:parse`. After a failure at
  `:publish_route_path` either record may be published, as the publisher
  contract says of a failed call.

  A call that publishes logs once at `debug`: a refresh publishes the
  records of every route. Where it left out groupings of another type, it
  also logs their count once at `warning`. A failure returns to the caller
  and is not logged here.

  ## Options

    * `:read_options`: options for `Gobusgo.Reader.read/2`.
    * `:publish_options`: options for `Gobusgo.Publisher.publish/2`.
  """

  require Logger

  alias Gobusgo.OneBusAway.BatchFailure
  alias Gobusgo.OneBusAway.RawRoutePathResponse
  alias Gobusgo.Publisher
  alias Gobusgo.Reader
  alias Gobusgo.RequestId
  alias Gobusgo.Transit.RoutePathRecords
  alias Gobusgo.Transit.StopRecords

  @type result :: %{
          destination: String.t(),
          route_id: String.t(),
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          polyline_count: non_neg_integer(),
          stop_count: non_neg_integer()
        }

  @doc "Publishes the paths and the stops of the response stored at `destination`."
  @spec process(String.t(), Keyword.t()) :: {:ok, result()} | {:error, BatchFailure.t()}
  def process(destination, options) when is_binary(destination) and is_list(options) do
    options = Keyword.validate!(options, read_options: [], publish_options: [])

    result =
      with {:ok, content} <- read(destination, Keyword.fetch!(options, :read_options)),
           {:ok, parsed} <- parse(destination, content),
           records = [route_path_record(parsed), stop_record(parsed)],
           :ok <- publish(records, Keyword.fetch!(options, :publish_options)) do
        :ok = log_left_out(parsed)

        {:ok,
         %{
           destination: destination,
           route_id: parsed.route_id,
           request_id: parsed.request_id,
           fetched_at: parsed.fetched_at,
           polyline_count: length(parsed.route_path.polylines),
           stop_count: length(parsed.route_path.stops) + length(parent_stops(parsed.route_path))
         }}
      end

    with {:ok, published} <- result do
      Logger.debug("Route path batch published",
        destination: destination,
        request_id: published.request_id,
        route_id: published.route_id,
        polyline_count: published.polyline_count,
        stop_count: published.stop_count
      )
    end

    result
  end

  defp read(destination, read_options) do
    case Reader.read(destination, read_options) do
      {:ok, content} -> {:ok, content}
      {:error, reason} -> {:error, BatchFailure.read(reason)}
    end
  end

  defp parse(destination, content) do
    case RawRoutePathResponse.parse(%{destination: destination, content: content}) do
      {:ok, parsed} -> {:ok, parsed}
      {:error, reason} -> {:error, BatchFailure.parse(reason)}
    end
  end

  defp route_path_record(%{route_id: route_id, route_path: route_path} = parsed) do
    RoutePathRecords.build(%{
      route_id: route_id,
      source: @source,
      request_id: parsed.request_id,
      fetched_at: parsed.fetched_at,
      polylines: route_path.polylines,
      directions: directions(route_path.stop_groupings)
    })
  end

  defp stop_record(%{route_id: route_id, route_path: route_path} = parsed) do
    StopRecords.build(%{
      route_id: route_id,
      source: @source,
      request_id: parsed.request_id,
      fetched_at: parsed.fetched_at,
      stops: route_path.stops,
      parent_stops: parent_stops(route_path)
    })
  end

  defp parent_stops(%{parent_stops: parent_stops}) do
    Enum.filter(parent_stops, &(&1.route_ids == []))
  end

  defp directions(stop_groupings) do
    for %{type: @direction_grouping_type, stop_groups: stop_groups} <- stop_groupings,
        stop_group <- stop_groups do
      Map.take(stop_group, [:id, :name, :stop_ids, :polylines])
    end
  end

  defp log_left_out(%{route_path: %{stop_groupings: stop_groupings}} = parsed) do
    left_out_count = Enum.count(stop_groupings, &(&1.type != @direction_grouping_type))

    if left_out_count >= 1 do
      Logger.warning("Route path batch left out stop groupings",
        destination: parsed.destination,
        request_id: parsed.request_id,
        route_id: parsed.route_id,
        left_out_count: left_out_count
      )
    end

    :ok
  end

  defp publish(records, publish_options) do
    case Publisher.publish(records, publish_options) do
      :ok -> :ok
      {:error, reason} -> {:error, BatchFailure.publish(:publish_route_path, reason)}
    end
  end
end
