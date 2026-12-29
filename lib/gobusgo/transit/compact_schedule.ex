defmodule Gobusgo.Transit.CompactSchedule do
  alias Gobusgo.Transit.TripPath

  @stop_time_count_max TripPath.stop_time_count_max()

  @moduledoc """
  The form a route's schedule on one service date is held in memory: the
  route's stops once, and each trip's stops as indexes into them, with the
  times and boarding flags of its stop times as binaries. Everything here is
  pure.

  A stop time held as a map takes about 510 bytes, and one held here about
  18, which is what lets a view hold the region's schedule: an estimated
  700,000 stop times a weekday, roughly 13 MB here against roughly 360 MB as
  maps (measured on the A Line on 2026-11-07).

  A trip's binaries hold one entry per stop time, in the order the trip
  serves them:

    * `stop_indexes`: an unsigned 16-bit big-endian index into the
      schedule's `stop_ids`.
    * `arrival_s` and `departure_s`: unsigned 32-bit big-endian seconds from
      the instant the schedule's `service_day_start_ms` names.
    * `enabled_flags`: one byte, with bit 0 set where riders may leave and
      bit 1 set where riders may board.
  """

  @index_max 0xFFFF
  @stop_count_max @index_max + 1
  @time_s_max 0xFFFFFFFF
  @arrival_enabled_bit 1
  @departure_enabled_bit 2

  @typedoc """
  One stop of a trip. The times are seconds from the start of the service
  day, so a stop past midnight is past 86,400. `arrival_enabled` and
  `departure_enabled` say whether riders may leave and board there.
  """
  @type stop_time :: %{
          stop_id: String.t(),
          arrival_s: non_neg_integer(),
          departure_s: non_neg_integer(),
          arrival_enabled: boolean(),
          departure_enabled: boolean()
        }

  @typedoc """
  One trip before it is listed, with its stop times in the order it serves
  them. `route_id` is the route that owns the trip, and it and `headsign`
  are `nil` when the source did not supply one.
  """
  @type fetched_trip :: %{
          id: String.t(),
          route_id: String.t() | nil,
          headsign: String.t() | nil,
          stop_times: [stop_time(), ...]
        }

  @typedoc """
  The schedule of one route on one service date before it is listed.
  `service_day_start_ms` is the instant the stop times count from, in
  milliseconds since the Unix epoch.
  """
  @type fetched :: %{
          required(:route_id) => String.t(),
          required(:service_day_start_ms) => integer(),
          required(:trips) => [fetched_trip()],
          optional(atom()) => term()
        }

  @typedoc "One trip, its stop times packed into binaries."
  @type trip :: %{
          id: String.t(),
          route_id: String.t() | nil,
          headsign: String.t() | nil,
          stop_indexes: binary(),
          arrival_s: binary(),
          departure_s: binary(),
          enabled_flags: binary()
        }

  @typedoc """
  The schedule of one route on one service date. `stop_ids` is a tuple, so
  a stop index reads its identifier in constant time.
  """
  @type t :: %{
          route_id: String.t(),
          service_day_start_ms: integer(),
          stop_ids: tuple(),
          stop_time_count: non_neg_integer(),
          trips: [trip()]
        }

  @typedoc "One trip with its stop times as lists, one entry per stop time in each."
  @type listed_trip :: %{
          id: String.t(),
          route_id: String.t() | nil,
          headsign: String.t() | nil,
          stop_indexes: [non_neg_integer()],
          arrival_s: [non_neg_integer()],
          departure_s: [non_neg_integer()],
          arrival_enabled: [boolean()],
          departure_enabled: [boolean()]
        }

  @type listed :: %{
          route_id: String.t(),
          service_day_start_ms: integer(),
          stop_ids: [String.t()],
          trips: [listed_trip()]
        }

  @typedoc """
    * `:stop_count_exceeded` — the route has more stops than a 16-bit index
      reaches.
    * `{:length_mismatch, trip_id}` — a trip's lists differ in length, or
      are empty.
    * `{:index_out_of_range, trip_id}` — a trip names a stop index the
      route's stops do not have.
    * `{:time_out_of_range, trip_id}` — a trip has a time outside 32
      unsigned bits.
    * `{:duplicate_trip, trip_id}` — two trips have one identifier.
    * `{:stop_time_count_exceeded, trip_id}` — a trip has more than
      #{@stop_time_count_max} stop times.
    * `{:unordered_times, trip_id}` — a trip departs a stop before it
      arrives there, or arrives at one before it departs the last.
  """
  @type pack_error ::
          :stop_count_exceeded
          | {:length_mismatch, String.t()}
          | {:index_out_of_range, String.t()}
          | {:time_out_of_range, String.t()}
          | {:duplicate_trip, String.t()}
          | {:stop_time_count_exceeded, String.t()}
          | {:unordered_times, String.t()}

  @doc "The most distinct stops `pack/1` takes a schedule with."
  @spec stop_count_max() :: pos_integer()
  def stop_count_max, do: @stop_count_max

  @doc """
  Returns `schedule` as lists: the stops of every trip once, in the order
  the trips first serve them, and each trip's stop times as indexes into
  them.
  """
  @spec list(fetched()) :: listed()
  def list(%{trips: trips} = fetched) do
    stop_ids =
      for trip <- trips, stop_time <- trip.stop_times, uniq: true, do: stop_time.stop_id

    index_by_stop_id = stop_ids |> Enum.with_index() |> Map.new()

    %{
      route_id: fetched.route_id,
      service_day_start_ms: fetched.service_day_start_ms,
      stop_ids: stop_ids,
      trips: Enum.map(trips, &listed_trip(&1, index_by_stop_id))
    }
  end

  defp listed_trip(%{stop_times: stop_times} = trip, index_by_stop_id) do
    %{
      id: trip.id,
      route_id: trip.route_id,
      headsign: trip.headsign,
      stop_indexes: Enum.map(stop_times, &Map.fetch!(index_by_stop_id, &1.stop_id)),
      arrival_s: Enum.map(stop_times, & &1.arrival_s),
      departure_s: Enum.map(stop_times, & &1.departure_s),
      arrival_enabled: Enum.map(stop_times, & &1.arrival_enabled),
      departure_enabled: Enum.map(stop_times, & &1.departure_enabled)
    }
  end

  @doc """
  Returns `listed` packed into binaries, or the first rule it breaks.
  """
  @spec pack(listed()) :: {:ok, t()} | {:error, pack_error()}
  def pack(%{stop_ids: stop_ids, trips: trips} = listed) do
    case violation(listed) do
      nil ->
        trips = Enum.map(trips, &pack_trip/1)

        {:ok,
         %{
           route_id: listed.route_id,
           service_day_start_ms: listed.service_day_start_ms,
           stop_ids: List.to_tuple(stop_ids),
           stop_time_count: Enum.sum_by(trips, &byte_size(&1.enabled_flags)),
           trips: trips
         }}

      reason ->
        {:error, reason}
    end
  end

  @doc "Returns the first rule `listed` breaks, or `nil` for one `pack/1` packs."
  @spec violation(listed()) :: pack_error() | nil
  def violation(%{stop_ids: stop_ids, trips: trips}) do
    stop_count = length(stop_ids)
    trip_ids = Enum.map(trips, & &1.id)
    distinct_ids = Enum.uniq(trip_ids)

    cond do
      stop_count > @stop_count_max ->
        :stop_count_exceeded

      length(distinct_ids) != length(trip_ids) ->
        {:duplicate_trip, hd(trip_ids -- distinct_ids)}

      true ->
        Enum.find_value(trips, &trip_violation(&1, stop_count))
    end
  end

  defp trip_violation(
         %{id: id, arrival_s: arrival_s, departure_s: departure_s} = trip,
         stop_count
       ) do
    count = length(trip.stop_indexes)
    others = [arrival_s, departure_s, trip.arrival_enabled, trip.departure_enabled]

    cond do
      count == 0 or Enum.any?(others, &(length(&1) != count)) ->
        {:length_mismatch, id}

      count > @stop_time_count_max ->
        {:stop_time_count_exceeded, id}

      Enum.any?(trip.stop_indexes, &(&1 < 0 or &1 >= stop_count)) ->
        {:index_out_of_range, id}

      Enum.any?(arrival_s, &out_of_range?/1) or Enum.any?(departure_s, &out_of_range?/1) ->
        {:time_out_of_range, id}

      not ordered?(arrival_s, departure_s, 0) ->
        {:unordered_times, id}

      true ->
        nil
    end
  end

  defp out_of_range?(time_s), do: time_s < 0 or time_s > @time_s_max

  # Whether every time is at or after the one before it, the first at or
  # after `time_s_before`. The two lists have one length, and each step takes
  # one entry off both.
  defp ordered?([], [], _time_s_before), do: true

  defp ordered?([arrival_s | arrivals], [departure_s | departures], time_s_before)
       when arrival_s >= time_s_before and departure_s >= arrival_s do
    ordered?(arrivals, departures, departure_s)
  end

  defp ordered?(_arrivals, _departures, _time_s_before), do: false

  @doc """
  Returns one trip packed into binaries, without the checks `pack/1` makes.
  Its stop indexes are into whatever stops the caller holds, at most
  `stop_count_max/0` of them.
  """
  @spec pack_trip(listed_trip()) :: trip()
  def pack_trip(trip) do
    enabled = Enum.zip(trip.arrival_enabled, trip.departure_enabled)

    %{
      id: trip.id,
      route_id: trip.route_id,
      headsign: trip.headsign,
      stop_indexes: for(index <- trip.stop_indexes, into: <<>>, do: <<index::16>>),
      arrival_s: for(time_s <- trip.arrival_s, into: <<>>, do: <<time_s::32>>),
      departure_s: for(time_s <- trip.departure_s, into: <<>>, do: <<time_s::32>>),
      enabled_flags: for(pair <- enabled, into: <<>>, do: <<enabled_flags(pair)>>)
    }
  end

  defp enabled_flags({arrival_enabled, departure_enabled}) do
    flag(arrival_enabled, @arrival_enabled_bit) + flag(departure_enabled, @departure_enabled_bit)
  end

  defp flag(true, bit), do: bit
  defp flag(false, _bit), do: 0

  @typedoc """
  Two consecutive stop times of a trip: `sequence` is the position of the
  first in the trip, the stops are indexes into the schedule's `stop_ids`,
  the departure is the first stop's and the arrival the second's, and
  `boarding` and `alighting` say whether riders may board at the first and
  leave at the second.
  """
  @type hop :: %{
          sequence: non_neg_integer(),
          from_index: non_neg_integer(),
          to_index: non_neg_integer(),
          departure_s: non_neg_integer(),
          arrival_s: non_neg_integer(),
          boarding: boolean(),
          alighting: boolean()
        }

  @doc """
  Reduces each hop of `trip`, every two consecutive stop times in the order
  the trip serves them, with `fun`, starting from `acc`. The hops are read
  from the trip's binaries one at a time, so a date's trips are reduced with
  no list of their stop times.
  """
  @spec reduce_hops(trip(), acc, (hop(), acc -> acc)) :: acc when acc: term()
  def reduce_hops(%{enabled_flags: enabled_flags} = trip, acc, fun) when is_function(fun, 2) do
    hop_count = byte_size(enabled_flags) - 1
    Enum.reduce(0..(hop_count - 1)//1, acc, &fun.(hop(trip, &1), &2))
  end

  defp hop(trip, sequence) do
    index_bytes = sequence * 2
    departure_bytes = sequence * 4
    arrival_bytes = departure_bytes + 4

    <<_before::binary-size(^index_bytes), from_index::16, to_index::16, _rest::binary>> =
      trip.stop_indexes

    <<_before::binary-size(^departure_bytes), departure_s::32, _rest::binary>> = trip.departure_s
    <<_before::binary-size(^arrival_bytes), arrival_s::32, _rest::binary>> = trip.arrival_s

    <<_before::binary-size(^sequence), from_flags::8, to_flags::8, _rest::binary>> =
      trip.enabled_flags

    %{
      sequence: sequence,
      from_index: from_index,
      to_index: to_index,
      departure_s: departure_s,
      arrival_s: arrival_s,
      boarding: Bitwise.band(from_flags, @departure_enabled_bit) != 0,
      alighting: Bitwise.band(to_flags, @arrival_enabled_bit) != 0
    }
  end

  @doc """
  Returns the index of the stop `stop_id` in the `stop_ids` of `schedule`,
  or `:error` for a stop none of its trips serves.
  """
  @spec fetch_stop_index(%{:stop_ids => tuple(), optional(atom()) => term()}, String.t()) ::
          {:ok, non_neg_integer()} | :error
  def fetch_stop_index(%{stop_ids: stop_ids}, stop_id) when is_binary(stop_id) do
    case Enum.find(0..(tuple_size(stop_ids) - 1)//1, &(elem(stop_ids, &1) == stop_id)) do
      nil -> :error
      index -> {:ok, index}
    end
  end

  @typedoc """
  One stop time of a trip at a stop asked for: `sequence` is its position in
  the trip, `final` says that it is the trip's last, and `alighting` and
  `boarding` say whether riders may leave and board there.
  """
  @type visit :: %{
          sequence: non_neg_integer(),
          final: boolean(),
          arrival_s: non_neg_integer(),
          departure_s: non_neg_integer(),
          alighting: boolean(),
          boarding: boolean()
        }

  @doc """
  Returns the stop times of `trip` at the stop `stop_index` names among the
  schedule's `stop_ids`, in the order the trip serves them, more than one for
  a trip that serves the stop again and none for one that does not. Only the
  times of those stops are read from the trip's binaries.
  """
  @spec visits(trip(), non_neg_integer()) :: [visit()]
  def visits(%{stop_indexes: stop_indexes} = trip, stop_index) when is_integer(stop_index) do
    sequence_last = byte_size(trip.enabled_flags) - 1

    for sequence <- sequences(stop_indexes, stop_index, 0) do
      visit(trip, sequence, sequence_last)
    end
  end

  # The positions in the trip at which `stop_index` stands, the first index
  # left being at `sequence`. Each step takes one index off the binary.
  defp sequences(<<stop_index::16, rest::binary>>, stop_index, sequence) do
    [sequence | sequences(rest, stop_index, sequence + 1)]
  end

  defp sequences(<<_index::16, rest::binary>>, stop_index, sequence) do
    sequences(rest, stop_index, sequence + 1)
  end

  defp sequences(<<>>, _stop_index, _sequence), do: []

  defp visit(trip, sequence, sequence_last) do
    time_bytes = sequence * 4
    <<_before::binary-size(^time_bytes), arrival_s::32, _rest::binary>> = trip.arrival_s
    <<_before::binary-size(^time_bytes), departure_s::32, _rest::binary>> = trip.departure_s
    <<_before::binary-size(^sequence), flags::8, _rest::binary>> = trip.enabled_flags

    %{
      sequence: sequence,
      final: sequence == sequence_last,
      arrival_s: arrival_s,
      departure_s: departure_s,
      alighting: Bitwise.band(flags, @arrival_enabled_bit) != 0,
      boarding: Bitwise.band(flags, @departure_enabled_bit) != 0
    }
  end

  @doc """
  Returns the stop times of `trip`, whose stop indexes are into the
  `stop_ids` beside it, as maps, in the order the trip serves them.
  """
  @spec stop_times(%{:stop_ids => tuple(), optional(atom()) => term()}, trip()) :: [stop_time()]
  def stop_times(%{stop_ids: stop_ids}, trip) do
    indexes = for <<index::16 <- trip.stop_indexes>>, do: index
    arrivals = for <<time_s::32 <- trip.arrival_s>>, do: time_s
    departures = for <<time_s::32 <- trip.departure_s>>, do: time_s
    flags = for <<flags::8 <- trip.enabled_flags>>, do: flags

    for {index, arrival_s, departure_s, flags} <- Enum.zip([indexes, arrivals, departures, flags]) do
      %{
        stop_id: elem(stop_ids, index),
        arrival_s: arrival_s,
        departure_s: departure_s,
        arrival_enabled: Bitwise.band(flags, @arrival_enabled_bit) != 0,
        departure_enabled: Bitwise.band(flags, @departure_enabled_bit) != 0
      }
    end
  end
end
