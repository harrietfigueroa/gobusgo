defmodule GobusgoWeb.Mcp.Tools.Arrivals do
  @ms_per_second 1_000
  @seconds_per_minute 60

  @moduledoc """
  The `arrivals` tool: a stop's next arrivals as the vehicle page shows
  them, from the stop's fetch in the arrivals view, or from the schedules in
  a region with no live arrival source.

  Where there is such a source, a call for a stop holds it through
  `GobusgoWeb.Mcp.StopHolds`, which has the arrival source fetch it as a
  page's open stop does, so the tool is read-only for every other dataset.
  `data.status` says what the call found:

    * `arrivals` — the stop has a fetch, and `data.arrivals` holds the
      arrivals, soonest first, with the fetch in `meta`.
    * `fetching` — the stop is held and has no fetch yet; ask again after
      `data.retryAfterSeconds`, one request of the arrival source.
    * `capacity_reached` — MCP clients hold as many stops as they may, the
      stop has no vehicle page open and the call did not hold it; ask again
      after `data.retryAfterSeconds`, the length of a hold.
    * `unknown_stop` — the stop view holds no such stop.

  Without a live arrival source there is nothing for a hold to have fetched,
  so a call holds no stop and no `capacity_reached` is answered. There
  `arrivals` carries `data.schedule`, which says what the schedules hold for
  the rest of today and for tomorrow, with the oldest of the stop's schedule
  fetches in `meta`, and `fetching` means that a schedule the answer needs
  is not held yet, or that the stop is not and can still come, as just after
  a start.

  A held answer is keyed on the fetches it draws on and the minute, since an
  arrival that has passed leaves the answer. `fetching` is never held.
  """

  @behaviour GobusgoWeb.Mcp.Tool

  @schedule_retry_ms 30_000

  alias Gobusgo.OneBusAway.Sources
  alias GobusgoWeb.Mcp.Answer
  alias GobusgoWeb.Mcp.AnswerCache
  alias GobusgoWeb.Mcp.StopHolds
  alias GobusgoWeb.StopArrivals
  alias GobusgoWeb.TransitQuery

  @impl GobusgoWeb.Mcp.Tool
  def definition do
    {:ok, region} = Gobusgo.Config.region()

    %{
      "name" => "arrivals",
      "title" => "Next arrivals at a stop",
      "description" =>
        Answer.description(region, purpose(%{live: TransitQuery.live_arrivals?()})),
      "inputSchema" => %{
        "type" => "object",
        "properties" => %{
          "stopId" => %{
            "type" => "string",
            "minLength" => 1,
            "description" => "A stop identifier."
          }
        },
        "required" => ["stopId"],
        "additionalProperties" => false
      },
      "outputSchema" => Answer.output_schema(data_schema(%{live: TransitQuery.live_arrivals?()}))
    }
  end

  defp purpose(%{live: true}) do
    "Lists the next arrivals at a stop, soonest first, at most " <>
      "#{StopArrivals.arrival_count_max()}, each predicted or scheduled. Find the stop " <>
      "identifier with the find tool. A stop nobody has asked about recently has no " <>
      "arrivals yet: the answer is status fetching with the seconds to wait before " <>
      "asking again."
  end

  defp purpose(%{live: false}) do
    "Lists the next departures at a stop from the agencies' schedules, soonest first, at " <>
      "most #{StopArrivals.arrival_count_max()}. This region has no live arrivals, so " <>
      "every time is scheduled and none says whether a vehicle runs late. Find the stop " <>
      "identifier with the find tool. data.schedule.kind is departures when any is left " <>
      "today, first_tomorrow when none is and data.schedule.departure is tomorrow's first, " <>
      "none_left when neither today nor tomorrow has another, and no_route for a station " <>
      "that no route serves. Status fetching means that the schedules are still being " <>
      "read, with the seconds to wait before asking again."
  end

  @impl GobusgoWeb.Mcp.Tool
  def arguments_schema, do: {:map, %{"stopId" => :string}}

  @impl GobusgoWeb.Mcp.Tool
  def call(%{"stopId" => ""}), do: {:error, "The stop identifier is empty."}

  def call(%{"stopId" => stop_id}) do
    case TransitQuery.stop_presence(stop_id) do
      :unknown -> unknown_stop(stop_id)
      :held -> held_stop_answer(stop_id)
      :unread -> answer(stop_id, @schedule_retry_ms)
    end
  end

  defp held_stop_answer(stop_id) do
    case TransitQuery.live_arrivals?() do
      true -> hold_and_answer(stop_id)
      false -> answer(stop_id, @schedule_retry_ms)
    end
  end

  defp hold_and_answer(stop_id) do
    case StopHolds.hold(stop_id, %{hold_ms: StopHolds.hold_ms()}) do
      :held ->
        answer(stop_id, Sources.arrival_interval_ms())

      # A stop a vehicle page has open is fetched whether or not the call
      # holds it, so the cap has nothing to refuse.
      :cap_reached ->
        case StopHolds.demanded?(stop_id) do
          true ->
            answer(stop_id, Sources.arrival_interval_ms())

          false ->
            wait(%{status: "capacity_reached", stop_id: stop_id, wait_ms: StopHolds.hold_ms()})
        end

      :unavailable ->
        {:error, "The demand registry is not answering. Ask again in a few seconds."}
    end
  end

  defp answer(stop_id, retry_ms) do
    now_minute = Integer.floor_div(System.system_time(:second), @seconds_per_minute)
    key = {:arrivals, stop_id, TransitQuery.arrivals_version(stop_id), now_minute}

    compute = fn -> shape(TransitQuery.stop_answer(stop_id)) end

    case AnswerCache.fetch(key, compute, &match?({:arrivals, _answer}, &1)) do
      {:arrivals, answer} ->
        Answer.result(answer)

      # The stop has left the stop view since the call began.
      :unknown_stop ->
        unknown_stop(stop_id)

      :fetching ->
        wait(%{status: "fetching", stop_id: stop_id, wait_ms: retry_ms})
    end
  end

  defp shape(%{shown: %{status: :waiting}}), do: :fetching
  defp shape(%{shown: %{status: :refused}}), do: :unknown_stop

  defp shape(%{shown: %{stop_id: stop_id, arrivals: arrivals} = shown, fetch: fetch}) do
    kept = Enum.take(arrivals, Answer.item_count_max())

    {:arrivals,
     %{
       "data" =>
         Map.merge(
           %{
             "status" => "arrivals",
             "stopId" => stop_id,
             "arrivals" => Enum.map(kept, &arrival/1)
           },
           schedule(shown)
         ),
       "meta" => Answer.meta(%{fetch: fetch, count: length(kept), extra: %{}})
     }}
  end

  defp schedule(%{schedule: %{kind: kind, time_zone: time_zone, date: date} = schedule}) do
    fields = %{"kind" => Atom.to_string(kind), "timeZone" => time_zone, "date" => date}

    case schedule do
      %{departure: departure} ->
        %{"schedule" => Map.put(fields, "departure", arrival(departure))}

      _no_departure ->
        %{"schedule" => fields}
    end
  end

  defp schedule(_live), do: %{}

  defp arrival(line) do
    %{
      "route" => line.route,
      "color" => line.color,
      "headsign" => line.headsign,
      "minutes" => line.minutes,
      "time" => time(line.time_ms),
      "predicted" => line.predicted,
      "tripId" => line.trip_id,
      "scheduledTime" => time(line.scheduled_ms)
    }
  end

  defp time(unix_ms) do
    unix_ms |> DateTime.from_unix!(:millisecond) |> Answer.iso()
  end

  defp wait(%{status: status, stop_id: stop_id, wait_ms: wait_ms}) do
    # The wait rounds up to whole seconds, so asking after it never asks early.
    retry_after_seconds = Integer.floor_div(wait_ms + @ms_per_second - 1, @ms_per_second)

    respond(%{
      "status" => status,
      "stopId" => stop_id,
      "retryAfterSeconds" => retry_after_seconds
    })
  end

  defp unknown_stop(stop_id), do: respond(%{"status" => "unknown_stop", "stopId" => stop_id})

  defp respond(data) do
    Answer.result(%{"data" => data, "meta" => Answer.meta(%{fetch: nil, count: 0, extra: %{}})})
  end

  defp data_schema(%{live: true}) do
    data_schema(["arrivals", "fetching", "capacity_reached", "unknown_stop"], %{})
  end

  defp data_schema(%{live: false}) do
    data_schema(["arrivals", "fetching", "unknown_stop"], %{"schedule" => schedule_schema()})
  end

  defp data_schema(statuses, properties) do
    %{
      "type" => "object",
      "properties" =>
        Map.merge(properties, %{
          "status" => %{"enum" => statuses},
          "stopId" => %{"type" => "string"},
          "retryAfterSeconds" => %{"type" => "integer"},
          "arrivals" => %{
            "type" => "array",
            "maxItems" => Answer.item_count_max(),
            "items" => arrival_schema()
          }
        }),
      "required" => ["status", "stopId"]
    }
  end

  defp schedule_schema do
    %{
      "type" => "object",
      "properties" => %{
        "kind" => %{"enum" => ["departures", "first_tomorrow", "none_left", "no_route"]},
        "timeZone" => %{"type" => "string"},
        "date" => %{"type" => "string", "format" => "date"},
        "departure" => arrival_schema()
      },
      "required" => ["kind", "timeZone", "date"]
    }
  end

  defp arrival_schema do
    nullable_string = %{"type" => ["string", "null"]}

    %{
      "type" => "object",
      "properties" => %{
        "route" => nullable_string,
        "color" => nullable_string,
        "headsign" => nullable_string,
        "minutes" => %{"type" => "integer"},
        "time" => %{"type" => "string", "format" => "date-time"},
        "predicted" => %{"type" => "boolean"},
        "tripId" => nullable_string,
        "scheduledTime" => %{"type" => "string", "format" => "date-time"}
      },
      "required" => ["minutes", "time", "predicted", "scheduledTime"]
    }
  end
end
