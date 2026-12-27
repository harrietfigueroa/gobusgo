defmodule Gobusgo.Gtfs.ServiceDays do
  @moduledoc """
  The service dates wanted at a moment and the instant each one starts, by
  the time zone of the region. Everything here is pure.

  Stop times count from "noon minus 12h" of the service day, which is local
  midnight except on the days the clocks change, when it is an hour before
  midnight or an hour after it.
  https://gtfs.org/documentation/schedule/reference/#field-types — checked 2026-12-27
  """

  alias Gobusgo.Assert

  @database Tz.TimeZoneDatabase
  @half_day_ms 12 * 60 * 60 * 1000

  @typedoc """
  A service date and the instant its stop times count from, in milliseconds
  since the Unix epoch: the `serviceDayStartMs` of the published records.
  """
  @type service_day :: %{date: Date.t(), start_ms: non_neg_integer()}

  @typedoc """
    * `:unknown_time_zone` — the time zone database has no zone of the name.
    * `{:other_service_day_start, date}` — the service day of `date` starts
      at another instant in the feed's zone.
  """
  @type error :: :unknown_time_zone | {:other_service_day_start, Date.t()}

  @doc """
  The service days wanted at `now`, the earliest first: the day before the
  date in `time_zone`, that date, and the day after it. The day before holds
  the trips that run past 24:00.
  """
  @spec wanted(DateTime.t(), Calendar.time_zone()) :: [service_day(), ...]
  def wanted(%DateTime{} = now, time_zone) when is_binary(time_zone) do
    local = DateTime.shift_zone(now, time_zone, @database)
    Assert.condition(match?({:ok, _local}, local), "no time zone is named #{time_zone}")
    {:ok, local} = local
    today = DateTime.to_date(local)

    for day_offset <- -1..1 do
      date = Date.add(today, day_offset)
      %{date: date, start_ms: start_ms(date, time_zone)}
    end
  end

  @doc """
  The instant the stop times of the service date `date` count from in
  `time_zone`, a zone the database holds, in milliseconds since the Unix
  epoch. Its date in UTC is `date`, as the schedule records require. That
  holds in a zone at or behind UTC and raises in one ahead of it.
  """
  @spec start_ms(Date.t(), Calendar.time_zone()) :: non_neg_integer()
  def start_ms(%Date{} = date, time_zone) when is_binary(time_zone) do
    noon = noon(date, time_zone)
    Assert.condition(match?({:ok, _noon}, noon), "#{date} has no one noon in #{time_zone}")
    {:ok, noon} = noon
    start_ms = start_ms(noon)

    Assert.condition(
      start_ms |> DateTime.from_unix!(:millisecond) |> DateTime.to_date() == date,
      "the service day of #{date} starts on another UTC date in #{time_zone}"
    )

    start_ms
  end

  @doc """
  Whether the stop times of a feed whose `agency_timezone` is `time_zone`
  count from the starts of `service_days`: `:ok` for the region's zone, an
  alias of it, and any other whose clocks agree on those dates. An empty
  field is `nil` and names no zone.
  """
  @spec check_time_zone(String.t() | nil, [service_day()]) :: :ok | {:error, error()}
  def check_time_zone(nil, service_days) when is_list(service_days) do
    {:error, :unknown_time_zone}
  end

  def check_time_zone(time_zone, service_days)
      when is_binary(time_zone) and is_list(service_days) do
    Enum.reduce_while(service_days, :ok, fn service_day, :ok ->
      case check_service_day(time_zone, service_day) do
        :ok -> {:cont, :ok}
        {:error, _reason} = error -> {:halt, error}
      end
    end)
  end

  defp check_service_day(time_zone, %{date: date, start_ms: start_ms}) do
    case noon(date, time_zone) do
      {:ok, noon} ->
        if start_ms(noon) == start_ms do
          :ok
        else
          {:error, {:other_service_day_start, date}}
        end

      {:error, _reason} ->
        {:error, :unknown_time_zone}

      # The zone's clocks skip that noon or show it twice.
      _ambiguous_or_gap ->
        {:error, {:other_service_day_start, date}}
    end
  end

  defp noon(date, time_zone), do: DateTime.new(date, ~T[12:00:00], time_zone, @database)

  defp start_ms(%DateTime{} = noon), do: DateTime.to_unix(noon, :millisecond) - @half_day_ms
end
