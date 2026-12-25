defmodule Gobusgo.Test.ScheduleFetch do
  @moduledoc """
  A fetch of a route's schedule on one service date, as
  `Gobusgo.Transit.RouteScheduleRecords.build/1` takes it: route 19_41 with
  two trips over the same 32 stops in opposite directions, the first in the
  evening and the second past midnight. The second is owned by another
  route and has no headsign, and riders may not board at a trip's last stop
  or leave at its first, so each field of the form holds more than one
  value.
  """

  alias Gobusgo.Transit.RouteScheduleRecords

  @route_id "19_41"
  @stop_ids for index <- 1..32, do: "19_#{1_000 + index}"
  @hop_s 60
  @dwell_s 15

  @doc "The fetch, with `overrides` in place of its own fields."
  @spec fetch(map()) :: RouteScheduleRecords.fetch()
  def fetch(overrides \\ %{}) when is_map(overrides) do
    Map.merge(
      %{
        route_id: @route_id,
        service_date: ~D[2026-11-07],
        source: "/gobusgo/processor/test/schedules",
        request_id: "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10",
        fetched_at: ~U[2026-11-06 23:15:00Z],
        service_day_start_ms: 1_794_038_400_000,
        trips: [
          %{
            id: "19_evening",
            route_id: @route_id,
            headsign: "Evergreen State College",
            stop_times: stop_times(@stop_ids, 79_200)
          },
          %{
            id: "19_night",
            route_id: "19_42",
            headsign: nil,
            stop_times: stop_times(Enum.reverse(@stop_ids), 88_380)
          }
        ]
      },
      overrides
    )
  end

  defp stop_times(stop_ids, start_s) do
    index_last = length(stop_ids) - 1

    for {stop_id, index} <- Enum.with_index(stop_ids) do
      arrival_s = start_s + index * @hop_s

      %{
        stop_id: stop_id,
        arrival_s: arrival_s,
        departure_s: arrival_s + @dwell_s,
        arrival_enabled: index != 0,
        departure_enabled: index != index_last
      }
    end
  end
end
