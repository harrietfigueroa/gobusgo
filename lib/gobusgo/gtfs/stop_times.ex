defmodule Gobusgo.Gtfs.StopTimes do
  alias Gobusgo.Assert
  alias Gobusgo.Gtfs.Csv
  alias Gobusgo.Gtfs.Trips
  alias Gobusgo.Transit.CompactSchedule
  alias Gobusgo.Transit.TripPath

  @stop_time_count_min 2
  @stop_time_count_max TripPath.stop_time_count_max()
  @stop_count_max CompactSchedule.stop_count_max()

  @moduledoc """
  The stops each trip of a feed serves, and the times of the trips whose
  service is wanted, from one pass over its stop_times.txt. Everything here
  is pure.

  The rows of a trip need not stand together, nor in the order the trip
  serves its stops: `stop_sequence` gives that, and its values can skip. The
  pass holds a trip's rows as binaries of 15 bytes a row, and what it
  returns is packed as `Gobusgo.Transit.CompactSchedule` packs a trip.
  https://gtfs.org/documentation/schedule/reference/#stop_timestxt — checked 2026-12-27

  A stop with one of its two times has it for both. A stop with neither is
  given a time between the timed stops before and after it, each blank stop
  an equal share of the way, in whole seconds rounded down.

  Every trip is checked, whether or not its service is wanted, and one that
  breaks a rule refuses the feed, with the file and the line at fault. A trip
  has #{@stop_time_count_min} to #{@stop_time_count_max} stop times, and a feed's trips serve at most
  #{@stop_count_max} stops.
  """

  @stop_times_file "stop_times.txt"
  @trips_file "trips.txt"

  @sequence_max 0xFFFFFFFF
  @blank_time 0xFFFFFFFF

  @typedoc """
  A trip with the stops it serves, as `t:Gobusgo.Transit.CompactSchedule.trip/0`
  holds them, by index into the feed's `stop_ids`. Two trips that serve the
  same stops in the same order have equal `stop_indexes`. `times` is `nil`
  where the trip's service is not wanted.
  """
  @type trip :: %{
          id: String.t(),
          route_id: String.t(),
          service_id: String.t(),
          headsign: String.t() | nil,
          direction_id: 0 | 1 | nil,
          shape_id: String.t() | nil,
          stop_indexes: binary(),
          times: %{arrival_s: binary(), departure_s: binary(), enabled_flags: binary()} | nil
        }

  @typedoc """
  The stops that the feed's trips serve, and the trips of each route that has
  any, in the order of their identifiers.
  """
  @type t :: %{stop_ids: tuple(), trips_by_route: %{String.t() => [trip(), ...]}}

  @typedoc """
  Why a row is refused, beside the reasons of `Gobusgo.Gtfs.Csv`.

    * `{:missing_value, column}` — the row leaves a required field empty.
    * `:unknown_trip` — trips.txt lacks the trip.
    * `{:invalid_number, column}` — no whole number from 0 to 4,294,967,295.
    * `{:invalid_time, column}` — no time as HH:MM:SS or H:MM:SS.
    * `{:invalid_type, column}` — a pickup or drop-off type other than 0 to 3.
    * `:too_many_stops_in_feed` — the row's stop is one more than the packed
      form reaches.
    * `:repeated_stop_sequence` — an earlier row has the trip and the
      `stop_sequence`.
    * `:time_runs_backwards` — the stop's departure comes before its arrival,
      or its arrival before the trip's departure from an earlier stop.
    * `:missing_end_time` — the trip's first or last stop has no time.
    * `:too_many_stops` — the row is the last of a trip with too many.
    * `:too_few_stops` — the trip of the row of trips.txt has too few.
  """
  @type reason ::
          {:missing_value, String.t()}
          | :unknown_trip
          | {:invalid_number, String.t()}
          | {:invalid_time, String.t()}
          | {:invalid_type, String.t()}
          | :too_many_stops_in_feed
          | :repeated_stop_sequence
          | :time_runs_backwards
          | :missing_end_time
          | :too_many_stops
          | :too_few_stops

  @type error :: {:missing_file, String.t()} | Csv.error()

  @typedoc """
  The content of the feed's files in chunks, by file name, among them the
  trips.txt that `trips` was read from, and the services whose trips' times
  are kept. The chunks can be enumerated more than once: a refusal that rests
  on several rows is given its line by a second read.
  """
  @type request :: %{
          chunks: %{String.t() => Enumerable.t()},
          trips: Trips.t(),
          service_ids: MapSet.t(String.t())
        }

  @doc "Reads the stop times of a feed."
  @spec read(request()) :: {:ok, t()} | {:error, error()}
  def read(%{
        chunks: %{@stop_times_file => stop_times_chunks} = chunks,
        trips: %{} = trips,
        service_ids: %MapSet{} = service_ids
      }) do
    initial = %{trips: trips, stop_indexes: %{}, rows: %{}, run: nil}

    with {:ok, state} <- Csv.reduce_rows(table(stop_times_chunks), initial, &put_row/2) do
      %{rows: rows, stop_indexes: stop_indexes} = end_run(state)

      case pack_trips(trips, rows, service_ids) do
        {:ok, packed} ->
          {:ok, %{stop_ids: stop_ids(stop_indexes), trips_by_route: by_route(packed)}}

        {:error, trip_id, fault} ->
          refusal(chunks, trip_id, fault)
      end
    end
  end

  def read(%{chunks: %{}}), do: {:error, {:missing_file, @stop_times_file}}

  @doc "The stops `trip` serves, in the order it serves them, each visit listed."
  @spec stop_ids(t(), trip()) :: [String.t(), ...]
  def stop_ids(%{stop_ids: stop_ids}, %{stop_indexes: stop_indexes}) do
    for <<index::16 <- stop_indexes>>, do: elem(stop_ids, index)
  end

  @doc "The stop times of `trip`, one whose service is wanted, in the order it serves them."
  @spec stop_times(t(), trip()) :: [CompactSchedule.stop_time(), ...]
  def stop_times(%{stop_ids: _stop_ids} = feed, %{times: %{} = times} = trip) do
    CompactSchedule.stop_times(feed, Map.merge(trip, times))
  end

  defp table(chunks) do
    %{
      name: @stop_times_file,
      chunks: chunks,
      required_columns: ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
      optional_columns: ["pickup_type", "drop_off_type"]
    }
  end

  defp put_row(row, state) do
    with {:ok, trip_id} <- required(row, "trip_id"),
         {:ok, state} <- put_run(state, trip_id),
         {:ok, stop_id} <- required(row, "stop_id"),
         {:ok, stop_index, state} <- put_stop(state, stop_id),
         {:ok, sequence} <- sequence(row),
         {:ok, arrival_s} <- time(row, "arrival_time"),
         {:ok, departure_s} <- time(row, "departure_time"),
         {:ok, arrival_enabled} <- enabled(row, "drop_off_type"),
         {:ok, departure_enabled} <- enabled(row, "pickup_type") do
      entry =
        <<sequence::32, stop_index::16, arrival_s::32, departure_s::32, arrival_enabled::4,
          departure_enabled::4>>

      {:ok, %{state | run: %{state.run | entries: [state.run.entries | entry]}}}
    end
  end

  # A run is the rows of one trip that stand together in the file. It is added
  # to the trip's rows once, when it ends.
  defp put_run(%{run: %{trip_id: trip_id}} = state, trip_id), do: {:ok, state}

  defp put_run(state, trip_id) do
    case state.trips do
      %{^trip_id => %{id: held_trip_id}} ->
        {:ok, %{end_run(state) | run: %{trip_id: held_trip_id, entries: []}}}

      %{} ->
        {:error, :unknown_trip}
    end
  end

  defp end_run(%{run: nil} = state), do: state

  defp end_run(%{run: %{trip_id: trip_id, entries: entries}, rows: rows} = state) do
    entries = IO.iodata_to_binary(entries)
    rows = Map.update(rows, trip_id, entries, fn earlier -> earlier <> entries end)
    %{state | rows: rows, run: nil}
  end

  defp put_stop(%{stop_indexes: stop_indexes} = state, stop_id) do
    case stop_indexes do
      %{^stop_id => index} ->
        {:ok, index, state}

      %{} when map_size(stop_indexes) == @stop_count_max ->
        {:error, :too_many_stops_in_feed}

      %{} ->
        index = map_size(stop_indexes)
        {:ok, index, %{state | stop_indexes: Map.put(stop_indexes, stop_id, index)}}
    end
  end

  defp required(row, column) do
    case row[column] do
      nil -> {:error, {:missing_value, column}}
      value -> {:ok, value}
    end
  end

  defp sequence(row) do
    with {:ok, text} <- required(row, "stop_sequence") do
      case Integer.parse(text) do
        {sequence, ""} when sequence in 0..@sequence_max -> {:ok, sequence}
        _other -> {:error, {:invalid_number, "stop_sequence"}}
      end
    end
  end

  defguardp is_digit(byte) when byte in ?0..?9
  defguardp is_sixtieth(tens, ones) when tens in ?0..?5 and is_digit(ones)

  defp time(row, column) do
    case row[column] do
      nil ->
        {:ok, @blank_time}

      <<h1, h2, ?:, m1, m2, ?:, s1, s2>>
      when is_digit(h1) and is_digit(h2) and is_sixtieth(m1, m2) and is_sixtieth(s1, s2) ->
        {:ok, seconds(h1, h2) * 3600 + seconds(m1, m2) * 60 + seconds(s1, s2)}

      <<h2, ?:, m1, m2, ?:, s1, s2>>
      when is_digit(h2) and is_sixtieth(m1, m2) and is_sixtieth(s1, s2) ->
        {:ok, seconds(?0, h2) * 3600 + seconds(m1, m2) * 60 + seconds(s1, s2)}

      _other ->
        {:error, {:invalid_time, column}}
    end
  end

  defp seconds(tens, ones), do: (tens - ?0) * 10 + ones - ?0

  # Types 2 and 3 are stops where a rider has to call the agency or signal the
  # driver, and can still board or leave.
  defp enabled(row, column) do
    case row[column] do
      nil -> {:ok, 1}
      type when type in ["0", "2", "3"] -> {:ok, 1}
      "1" -> {:ok, 0}
      _other -> {:error, {:invalid_type, column}}
    end
  end

  # The trips packed, the last identifier first, or the first trip at fault.
  defp pack_trips(trips, rows, service_ids) do
    result =
      trips
      |> Map.values()
      |> Enum.sort_by(& &1.id)
      |> Enum.reduce_while({[], %{}}, fn trip, {packed, shared} ->
        case stop_times_of(Map.get(rows, trip.id, <<>>)) do
          {:ok, stop_times} ->
            trip = pack_trip(trip, stop_times, trip.service_id in service_ids)
            {stop_indexes, shared} = share(trip.stop_indexes, shared)
            {:cont, {[%{trip | stop_indexes: stop_indexes} | packed], shared}}

          {:error, fault} ->
            {:halt, {:error, trip.id, fault}}
        end
      end)

    with {packed, _shared} <- result, do: {:ok, packed}
  end

  # The trips of a feed serve a few hundred sequences of stops, so every trip
  # with one refers to the same binary in memory.
  defp share(stop_indexes, shared) do
    case shared do
      %{^stop_indexes => held} -> {held, shared}
      %{} -> {stop_indexes, Map.put(shared, stop_indexes, stop_indexes)}
    end
  end

  defp stop_times_of(rows) do
    entries =
      for <<sequence::32, stop_index::16, arrival_s::32, departure_s::32, arrival_enabled::4,
            departure_enabled::4 <- rows>> do
        %{
          sequence: sequence,
          stop_index: stop_index,
          arrival_s: arrival_s,
          departure_s: departure_s,
          arrival_enabled: arrival_enabled == 1,
          departure_enabled: departure_enabled == 1
        }
      end

    entries = entries |> Enum.sort_by(& &1.sequence) |> Enum.map(&both_times/1)

    with :ok <- check_count(entries),
         :ok <- check_sequences(entries),
         :ok <- check_end_times(entries) do
      fill_times(entries)
    end
  end

  defp both_times(%{arrival_s: @blank_time, departure_s: departure_s} = entry) do
    %{entry | arrival_s: departure_s}
  end

  defp both_times(%{arrival_s: arrival_s, departure_s: @blank_time} = entry) do
    %{entry | departure_s: arrival_s}
  end

  defp both_times(entry), do: entry

  defp check_count(entries) do
    count = length(entries)

    cond do
      count < @stop_time_count_min -> {:error, :too_few_stops}
      count > @stop_time_count_max -> fault(List.last(entries), :too_many_stops)
      true -> :ok
    end
  end

  defp check_sequences([%{sequence: sequence}, %{sequence: sequence} = entry | _entries]) do
    fault(entry, :repeated_stop_sequence)
  end

  defp check_sequences([_entry | entries]), do: check_sequences(entries)
  defp check_sequences([]), do: :ok

  defp check_end_times(entries) do
    ends = [hd(entries), List.last(entries)]

    case Enum.find(ends, &(&1.arrival_s == @blank_time)) do
      nil -> :ok
      entry -> fault(entry, :missing_end_time)
    end
  end

  # Goes along the trip with the blank stops since the last timed one, which
  # the next timed one ends.
  defp fill_times(entries) do
    initial = %{filled: [], blanks: [], departure_s: 0}

    result =
      Enum.reduce_while(entries, initial, fn
        %{arrival_s: @blank_time} = entry, state ->
          {:cont, %{state | blanks: [entry | state.blanks]}}

        %{arrival_s: arrival_s, departure_s: departure_s} = entry, state
        when arrival_s >= state.departure_s and departure_s >= arrival_s ->
          filled = [entry | fill_blanks(state, arrival_s) ++ state.filled]
          {:cont, %{filled: filled, blanks: [], departure_s: departure_s}}

        entry, _state ->
          {:halt, fault(entry, :time_runs_backwards)}
      end)

    with %{filled: filled} <- result, do: {:ok, Enum.reverse(filled)}
  end

  # The last blank stop comes first, as `filled` has its last stop first.
  defp fill_blanks(%{blanks: []}, _arrival_s), do: []

  defp fill_blanks(%{blanks: blanks, departure_s: departure_s}, arrival_s) do
    count = length(blanks)

    for {entry, index} <- Enum.with_index(blanks) do
      time_s = departure_s + div((arrival_s - departure_s) * (count - index), count + 1)
      %{entry | arrival_s: time_s, departure_s: time_s}
    end
  end

  defp fault(%{sequence: sequence}, reason), do: {:error, {sequence, reason}}

  defp pack_trip(trip, stop_times, wanted?) do
    packed =
      CompactSchedule.pack_trip(%{
        id: trip.id,
        route_id: trip.route_id,
        headsign: trip.headsign,
        stop_indexes: Enum.map(stop_times, & &1.stop_index),
        arrival_s: Enum.map(stop_times, & &1.arrival_s),
        departure_s: Enum.map(stop_times, & &1.departure_s),
        arrival_enabled: Enum.map(stop_times, & &1.arrival_enabled),
        departure_enabled: Enum.map(stop_times, & &1.departure_enabled)
      })

    times = if wanted?, do: Map.take(packed, [:arrival_s, :departure_s, :enabled_flags])
    Map.merge(trip, %{stop_indexes: packed.stop_indexes, times: times})
  end

  defp stop_ids(stop_indexes) do
    stop_indexes |> Enum.sort_by(&elem(&1, 1)) |> Enum.map(&elem(&1, 0)) |> List.to_tuple()
  end

  # Takes the trips with the last identifier first and gives each route its
  # own with the first one first.
  defp by_route(trips) do
    Enum.reduce(trips, %{}, fn trip, by_route ->
      Map.update(by_route, trip.route_id, [trip], &[trip | &1])
    end)
  end

  # A trip is judged once its rows are together, away from their lines, so
  # the line at fault is found by reading the file again.
  defp refusal(%{@trips_file => chunks}, trip_id, :too_few_stops) do
    table = %{
      name: @trips_file,
      chunks: chunks,
      required_columns: ["trip_id"],
      optional_columns: []
    }

    refuse_row(table, 1, :too_few_stops, &(&1["trip_id"] == trip_id))
  end

  defp refusal(%{@stop_times_file => chunks}, trip_id, {sequence, reason}) do
    # The first row of a repeated number stands; the second is at fault.
    occurrence = if reason == :repeated_stop_sequence, do: 2, else: 1

    refuse_row(table(chunks), occurrence, reason, fn row ->
      row["trip_id"] == trip_id and sequence(row) == {:ok, sequence}
    end)
  end

  defp refuse_row(table, occurrence, reason, at_fault?) do
    result =
      Csv.reduce_rows(table, occurrence, fn row, occurrence ->
        cond do
          not at_fault?.(row) -> {:ok, occurrence}
          occurrence > 1 -> {:ok, occurrence - 1}
          true -> {:error, reason}
        end
      end)

    Assert.condition(match?({:error, _error}, result), "#{table.name} changed while it was read")
    result
  end
end
