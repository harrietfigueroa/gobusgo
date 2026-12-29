defmodule Gobusgo.Transit.CompactScheduleTest do
  # Verifies the compact form as a pure function of a schedule: a schedule
  # written out by Gobusgo.Test.ScheduleFetch is listed, packed, and
  # unpacked trip by trip, and comes back as it went in; lists that break a
  # packing rule are built from a valid listing with one field overridden.
  use ExUnit.Case, async: true

  alias Gobusgo.Test.ScheduleFetch
  alias Gobusgo.Transit.CompactSchedule
  alias Gobusgo.Transit.TripPath

  defp schedule, do: ScheduleFetch.fetch()

  defp packed do
    {:ok, compact} = schedule() |> CompactSchedule.list() |> CompactSchedule.pack()
    compact
  end

  defp with_first_trip(listed, changes) do
    [trip | trips] = listed.trips
    %{listed | trips: [Map.merge(trip, changes) | trips]}
  end

  describe "list/1" do
    test "holds each stop the trips serve once" do
      listed = CompactSchedule.list(schedule())

      assert listed.stop_ids == Enum.uniq(listed.stop_ids)

      assert MapSet.new(listed.stop_ids) ==
               MapSet.new(
                 for trip <- schedule().trips, stop_time <- trip.stop_times, do: stop_time.stop_id
               )
    end
  end

  describe "pack/1 and stop_times/2" do
    test "give back every trip's stop times as they were" do
      compact = packed()

      assert Enum.map(compact.trips, &CompactSchedule.stop_times(compact, &1)) ==
               Enum.map(schedule().trips, & &1.stop_times)
    end

    test "keep every trip's own fields" do
      fields = [:id, :route_id, :headsign]

      assert Enum.map(packed().trips, &Map.take(&1, fields)) ==
               Enum.map(schedule().trips, &Map.take(&1, fields))
    end

    test "keep the start of the service day" do
      assert packed().service_day_start_ms == schedule().service_day_start_ms
    end

    test "count the stop times of every trip" do
      assert packed().stop_time_count ==
               Enum.sum_by(schedule().trips, &length(&1.stop_times))
    end

    test "take 11 bytes of binaries per stop time" do
      compact = packed()

      bytes =
        Enum.sum_by(compact.trips, fn trip ->
          byte_size(trip.stop_indexes) + byte_size(trip.arrival_s) +
            byte_size(trip.departure_s) + byte_size(trip.enabled_flags)
        end)

      assert bytes == 11 * compact.stop_time_count
    end
  end

  describe "fetch_stop_index/2" do
    test "gives the index the trips name the stop by" do
      compact = packed()

      for {stop_id, index} <- compact.stop_ids |> Tuple.to_list() |> Enum.with_index() do
        assert CompactSchedule.fetch_stop_index(compact, stop_id) == {:ok, index}
      end
    end

    test "gives none for a stop no trip serves" do
      assert CompactSchedule.fetch_stop_index(packed(), "19_elsewhere") == :error
    end
  end

  describe "visits/2" do
    test "give every stop time of a trip as stop_times/2 does" do
      compact = packed()

      for trip <- compact.trips,
          {stop_time, sequence} <-
            trip |> then(&CompactSchedule.stop_times(compact, &1)) |> Enum.with_index() do
        {:ok, stop_index} = CompactSchedule.fetch_stop_index(compact, stop_time.stop_id)

        assert CompactSchedule.visits(trip, stop_index) == [
                 %{
                   sequence: sequence,
                   final: sequence == byte_size(trip.enabled_flags) - 1,
                   arrival_s: stop_time.arrival_s,
                   departure_s: stop_time.departure_s,
                   boarding: stop_time.departure_enabled,
                   alighting: stop_time.arrival_enabled
                 }
               ]
      end
    end

    test "are in the order the trip makes them" do
      listed = CompactSchedule.list(schedule())
      [%{stop_indexes: indexes} | _trips] = listed.trips
      loop = List.replace_at(indexes, -1, hd(indexes))
      {:ok, compact} = CompactSchedule.pack(with_first_trip(listed, %{stop_indexes: loop}))
      visits = compact.trips |> hd() |> CompactSchedule.visits(hd(indexes))

      assert Enum.map(visits, &{&1.sequence, &1.final}) == [
               {0, false},
               {length(indexes) - 1, true}
             ]
    end

    test "are none for a stop the trip does not serve" do
      [trip | _trips] = packed().trips

      assert CompactSchedule.visits(trip, CompactSchedule.stop_count_max() - 1) == []
    end
  end

  describe "pack/1 refusals" do
    test "refuses a trip whose lists differ in length" do
      listed = CompactSchedule.list(schedule())
      [%{id: trip_id} | _trips] = listed.trips

      assert CompactSchedule.pack(with_first_trip(listed, %{arrival_s: []})) ==
               {:error, {:length_mismatch, trip_id}}
    end

    test "refuses a trip with no stop times" do
      listed = CompactSchedule.list(schedule())
      [%{id: trip_id} | _trips] = listed.trips
      fields = [:stop_indexes, :arrival_s, :departure_s, :arrival_enabled, :departure_enabled]

      assert CompactSchedule.pack(with_first_trip(listed, Map.new(fields, &{&1, []}))) ==
               {:error, {:length_mismatch, trip_id}}
    end

    test "refuses a stop index past the route's stops" do
      listed = CompactSchedule.list(schedule())
      [%{id: trip_id, stop_indexes: indexes} | _trips] = listed.trips
      indexes = List.replace_at(indexes, 0, length(listed.stop_ids))

      assert CompactSchedule.pack(with_first_trip(listed, %{stop_indexes: indexes})) ==
               {:error, {:index_out_of_range, trip_id}}
    end

    test "refuses a negative time" do
      listed = CompactSchedule.list(schedule())
      [%{id: trip_id, departure_s: departures} | _trips] = listed.trips
      departures = List.replace_at(departures, 0, -1)

      assert CompactSchedule.pack(with_first_trip(listed, %{departure_s: departures})) ==
               {:error, {:time_out_of_range, trip_id}}
    end

    test "refuses a trip identifier listed twice" do
      listed = CompactSchedule.list(schedule())
      [_first, %{id: trip_id}] = listed.trips

      assert CompactSchedule.pack(with_first_trip(listed, %{id: trip_id})) ==
               {:error, {:duplicate_trip, trip_id}}
    end

    test "refuses a trip that departs a stop before it arrives there" do
      listed = CompactSchedule.list(schedule())
      [%{id: trip_id, arrival_s: arrivals} | _trips] = listed.trips
      departures = Enum.map(arrivals, &(&1 - 1))

      assert CompactSchedule.pack(with_first_trip(listed, %{departure_s: departures})) ==
               {:error, {:unordered_times, trip_id}}
    end

    test "refuses a trip that arrives at a stop before it departs the last" do
      listed = CompactSchedule.list(schedule())
      [%{id: trip_id, arrival_s: arrivals, departure_s: departures} | _trips] = listed.trips
      changes = %{arrival_s: Enum.reverse(arrivals), departure_s: Enum.reverse(departures)}

      assert CompactSchedule.pack(with_first_trip(listed, changes)) ==
               {:error, {:unordered_times, trip_id}}
    end

    test "packs a trip whose stops share one time" do
      listed = CompactSchedule.list(schedule())
      [%{arrival_s: arrivals} | _trips] = listed.trips
      times = Enum.map(arrivals, fn _time_s -> 79_200 end)
      changes = %{arrival_s: times, departure_s: times}

      assert {:ok, _compact} = CompactSchedule.pack(with_first_trip(listed, changes))
    end

    test "refuses a trip with more stop times than the bound" do
      listed = CompactSchedule.list(schedule())
      [%{id: trip_id} | _trips] = listed.trips
      count = TripPath.stop_time_count_max() + 1
      times = List.duplicate(79_200, count)
      flags = List.duplicate(true, count)

      changes = %{
        stop_indexes: List.duplicate(0, count),
        arrival_s: times,
        departure_s: times,
        arrival_enabled: flags,
        departure_enabled: flags
      }

      assert CompactSchedule.pack(with_first_trip(listed, changes)) ==
               {:error, {:stop_time_count_exceeded, trip_id}}
    end

    test "packs as many stops as a 16-bit index reaches" do
      listed = CompactSchedule.list(schedule())
      stop_ids = for index <- 0..0xFFFF, do: "stop-#{index}"

      assert {:ok, packed} = CompactSchedule.pack(%{listed | stop_ids: stop_ids})
      assert tuple_size(packed.stop_ids) == CompactSchedule.stop_count_max()
    end

    test "refuses more stops than a 16-bit index reaches" do
      listed = CompactSchedule.list(schedule())
      stop_ids = for index <- 0..0xFFFF, do: "stop-#{index}"

      assert CompactSchedule.pack(%{listed | stop_ids: ["extra" | stop_ids]}) ==
               {:error, :stop_count_exceeded}
    end
  end
end
