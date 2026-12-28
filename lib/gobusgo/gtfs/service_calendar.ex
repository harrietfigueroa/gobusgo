defmodule Gobusgo.Gtfs.ServiceCalendar do
  @moduledoc """
  Which services of a feed run on a date, from its calendar.txt and its
  calendar_dates.txt. Everything here is pure.

  calendar.txt gives a service's days of the week and the first and the last
  date they hold for, both included. calendar_dates.txt adds a service to a
  date or removes it from one, over that pattern and outside it, and a
  service can stand there alone. A feed can lack either file and not both.
  https://gtfs.org/documentation/schedule/reference/#calendartxt — checked 2026-12-27

  A calendar that breaks a rule is refused whole, with the file and the line
  at fault. A service has one weekly pattern and one exception for a date; a
  row that repeats another's values is accepted.
  """

  alias Gobusgo.Gtfs.Csv
  alias Gobusgo.Gtfs.References
  alias Gobusgo.Gtfs.Trips

  @calendar_file "calendar.txt"
  @exceptions_file "calendar_dates.txt"
  @trips_file "trips.txt"

  # Each column with the number `Date.day_of_week/1` gives its day.
  @days_of_week [
    {"monday", 1},
    {"tuesday", 2},
    {"wednesday", 3},
    {"thursday", 4},
    {"friday", 5},
    {"saturday", 6},
    {"sunday", 7}
  ]
  @day_columns Enum.map(@days_of_week, &elem(&1, 0))

  @typedoc "A service by its `service_id` in the feed."
  @type service_id :: String.t()

  @type pattern :: %{days_of_week: [1..7], first_date: Date.t(), last_date: Date.t()}

  @type t :: %{
          patterns: %{service_id() => pattern()},
          exceptions: %{Date.t() => %{service_id() => :added | :removed}}
        }

  @typedoc """
  Why a row is refused, beside the reasons of `Gobusgo.Gtfs.Csv`.

    * `:missing_service_id` — the row names no service.
    * `{:invalid_day, column}` — a day of the week is neither 0 nor 1.
    * `{:invalid_date, column}` — no date of the calendar as YYYYMMDD.
    * `:end_before_start` — the last date comes before the first.
    * `:unknown_exception_type` — neither 1, added, nor 2, removed.
    * `:conflicting_service` — the service has another weekly pattern.
    * `:conflicting_exceptions` — the service is both added and removed on
      the date.
    * `:unknown_service` — the row of trips.txt names a service that neither
      file has.
  """
  @type reason ::
          :missing_service_id
          | {:invalid_day, String.t()}
          | {:invalid_date, String.t()}
          | :end_before_start
          | :unknown_exception_type
          | :conflicting_service
          | :conflicting_exceptions
          | :unknown_service

  @typedoc "`:no_calendar` where the feed has neither file."
  @type error :: :no_calendar | Csv.error()

  @doc """
  Reads the calendar of a feed from the content of its files in chunks, by
  file name. A file the feed lacks has no entry, and other files are ignored.
  """
  @spec read(%{String.t() => Enumerable.t()}) :: {:ok, t()} | {:error, error()}
  def read(%{} = chunks) do
    if is_map_key(chunks, @calendar_file) or is_map_key(chunks, @exceptions_file) do
      with {:ok, patterns} <- read_patterns(chunks),
           {:ok, exceptions} <- read_exceptions(chunks) do
        {:ok, %{patterns: patterns, exceptions: exceptions}}
      end
    else
      {:error, :no_calendar}
    end
  end

  @doc "The services that run on `date`, none where the feed has no service then."
  @spec active_service_ids(t(), Date.t()) :: MapSet.t(service_id())
  def active_service_ids(%{patterns: patterns, exceptions: exceptions}, %Date{} = date) do
    by_pattern = for {id, pattern} <- patterns, runs?(pattern, date), into: MapSet.new(), do: id

    exceptions
    |> Map.get(date, %{})
    |> Enum.reduce(by_pattern, fn
      {id, :added}, ids -> MapSet.put(ids, id)
      {id, :removed}, ids -> MapSet.delete(ids, id)
    end)
  end

  @doc """
  Checks that the calendar has the service of every one of `trips`, which
  were read from the trips.txt among `chunks`. A service that is only ever
  removed from a date is one it has. The chunks can be enumerated again.
  """
  @spec check_trips(t(), %{chunks: %{String.t() => Enumerable.t()}, trips: Trips.t()}) ::
          :ok | {:error, Csv.error()}
  def check_trips(%{patterns: patterns, exceptions: exceptions}, %{chunks: chunks, trips: trips}) do
    References.check(%{
      file: @trips_file,
      chunks: Map.fetch!(chunks, @trips_file),
      column: "service_id",
      ids: Enum.map(Map.values(trips), & &1.service_id),
      known: Enum.reduce(Map.values(exceptions), patterns, &Map.merge/2),
      reason: :unknown_service
    })
  end

  defp runs?(%{days_of_week: days, first_date: first_date, last_date: last_date}, date) do
    Date.day_of_week(date) in days and Date.compare(date, first_date) != :lt and
      Date.compare(date, last_date) != :gt
  end

  defp read_patterns(%{@calendar_file => chunks}) do
    table = %{
      name: @calendar_file,
      chunks: chunks,
      required_columns: ["service_id"] ++ @day_columns ++ ["start_date", "end_date"],
      optional_columns: []
    }

    Csv.reduce_rows(table, %{}, fn row, patterns ->
      with {:ok, service_id} <- service_id(row),
           {:ok, pattern} <- pattern(row) do
        put_once(patterns, service_id, pattern, :conflicting_service)
      end
    end)
  end

  defp read_patterns(%{}), do: {:ok, %{}}

  defp read_exceptions(%{@exceptions_file => chunks}) do
    table = %{
      name: @exceptions_file,
      chunks: chunks,
      required_columns: ["service_id", "date", "exception_type"],
      optional_columns: []
    }

    Csv.reduce_rows(table, %{}, fn row, exceptions ->
      with {:ok, service_id} <- service_id(row),
           {:ok, date} <- date(row, "date"),
           {:ok, change} <- change(row),
           on_date = Map.get(exceptions, date, %{}),
           {:ok, on_date} <- put_once(on_date, service_id, change, :conflicting_exceptions) do
        {:ok, Map.put(exceptions, date, on_date)}
      end
    end)
  end

  defp read_exceptions(%{}), do: {:ok, %{}}

  defp put_once(map, key, value, conflict) do
    case map do
      %{^key => ^value} -> {:ok, map}
      %{^key => _other} -> {:error, conflict}
      %{} -> {:ok, Map.put(map, key, value)}
    end
  end

  defp service_id(%{"service_id" => nil}), do: {:error, :missing_service_id}
  defp service_id(%{"service_id" => service_id}), do: {:ok, service_id}

  defp pattern(row) do
    with {:ok, days_of_week} <- days_of_week(row),
         {:ok, first_date} <- date(row, "start_date"),
         {:ok, last_date} <- date(row, "end_date") do
      if Date.after?(first_date, last_date) do
        {:error, :end_before_start}
      else
        {:ok, %{days_of_week: days_of_week, first_date: first_date, last_date: last_date}}
      end
    end
  end

  defp days_of_week(row) do
    case Enum.find(@day_columns, &(row[&1] not in ["0", "1"])) do
      nil -> {:ok, for({column, day} <- @days_of_week, row[column] == "1", do: day)}
      column -> {:error, {:invalid_day, column}}
    end
  end

  defp date(row, column) do
    with <<year::binary-size(4), month::binary-size(2), day::binary-size(2)>> <- row[column],
         {:ok, date} <- Date.from_iso8601("#{year}-#{month}-#{day}") do
      {:ok, date}
    else
      _no_date -> {:error, {:invalid_date, column}}
    end
  end

  defp change(%{"exception_type" => "1"}), do: {:ok, :added}
  defp change(%{"exception_type" => "2"}), do: {:ok, :removed}
  defp change(%{}), do: {:error, :unknown_exception_type}
end
