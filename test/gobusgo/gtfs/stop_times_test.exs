defmodule Gobusgo.Gtfs.StopTimesTest do
  # Verifies the stops and times each trip is given from stop_times.txt, on
  # small files written out by hand in the shapes feeds have, and what the
  # file is refused for, by the line at fault. Unless a test says otherwise,
  # the feed has one trip, `300`, whose service is wanted.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs.StopTimes
  alias Gobusgo.Transit.TripPath

  @header "trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type\n"
  @trips_header "trip_id,route_id,service_id\n"

  defp trip(id, fields \\ []) do
    Map.merge(
      %{
        id: id,
        route_id: "2",
        service_id: "Regular",
        headsign: "Union Station",
        direction_id: 1,
        shape_id: "shp-2"
      },
      Map.new(fields)
    )
  end

  defp read(rows, trips \\ [trip("300")]) do
    trip_rows = Enum.map(trips, &"#{&1.id},#{&1.route_id},#{&1.service_id}\n")

    StopTimes.read(%{
      chunks: %{
        "stop_times.txt" => [@header, Enum.map_join(rows, &(&1 <> "\n"))],
        "trips.txt" => [@trips_header | trip_rows]
      },
      trips: Map.new(trips, &{&1.id, &1}),
      service_ids: MapSet.new(["Regular"])
    })
  end

  defp read!(rows, trips \\ [trip("300")]) do
    {:ok, feed} = read(rows, trips)
    feed
  end

  defp trip_of(feed, id) do
    feed.trips_by_route |> Map.values() |> List.flatten() |> Enum.find(&(&1.id == id))
  end

  defp stop_times(rows) do
    feed = read!(rows)
    StopTimes.stop_times(feed, trip_of(feed, "300"))
  end

  # Each stop with its arrival and departure in minutes past noon.
  defp minutes(rows) do
    for stop_time <- stop_times(rows) do
      {stop_time.stop_id, div(stop_time.arrival_s, 60) - 720,
       div(stop_time.departure_s, 60) - 720}
    end
  end

  defp stops(feed, id), do: StopTimes.stop_ids(feed, trip_of(feed, id))

  describe "a trip" do
    test "has a stop time for each row" do
      rows = ["300,06:01:02,06:02:03,A,1,0,0", "300,06:10:00,06:10:00,B,2,0,0"]

      assert stop_times(rows) == [
               %{
                 stop_id: "A",
                 arrival_s: 21_662,
                 departure_s: 21_723,
                 arrival_enabled: true,
                 departure_enabled: true
               },
               %{
                 stop_id: "B",
                 arrival_s: 22_200,
                 departure_s: 22_200,
                 arrival_enabled: true,
                 departure_enabled: true
               }
             ]
    end

    test "is listed under its route with what trips.txt says of it" do
      rows = ["300,12:00:00,12:00:00,A,1,,", "300,12:01:00,12:01:00,B,2,,"]
      %{trips_by_route: %{"2" => [trip]}} = read!(rows)

      assert Map.take(trip, Map.keys(trip("300"))) == trip("300")
    end

    test "is in the order of its stop_sequence, whatever the file's" do
      rows = [
        "300,12:20:00,12:20:00,C,40,,",
        "300,12:00:00,12:00:00,A,5,,",
        "300,12:10:00,12:10:00,B,23,,"
      ]

      assert minutes(rows) == [{"A", 0, 0}, {"B", 10, 10}, {"C", 20, 20}]
    end

    test "can start at stop_sequence 0" do
      rows = ["300,12:00:00,12:00:00,A,0,,", "300,12:01:00,12:01:00,B,1,,"]
      assert minutes(rows) == [{"A", 0, 0}, {"B", 1, 1}]
    end

    test "keeps each visit to a stop it serves twice" do
      rows = [
        "300,12:00:00,12:00:00,A,1,,",
        "300,12:10:00,12:10:00,B,2,,",
        "300,12:20:00,12:20:00,A,3,,"
      ]

      assert minutes(rows) == [{"A", 0, 0}, {"B", 10, 10}, {"A", 20, 20}]
    end

    test "can serve two stops at one time" do
      rows = ["300,12:00:00,12:00:00,A,1,,", "300,12:00:00,12:00:00,B,2,,"]
      assert minutes(rows) == [{"A", 0, 0}, {"B", 0, 0}]
    end

    test "can have as many stops as a schedule takes" do
      count = TripPath.stop_time_count_max()
      rows = for sequence <- 1..count, do: "300,12:00:00,12:00:00,A,#{sequence},,"
      assert length(stop_times(rows)) == count
    end
  end

  describe "trips whose rows are mixed" do
    @mixed [
      "300,12:00:00,12:00:00,A,1,,",
      "301,13:00:00,13:00:00,C,1,,",
      "300,12:10:00,12:10:00,B,2,,",
      "300,12:20:00,12:20:00,C,3,,",
      "301,13:10:00,13:10:00,A,2,,"
    ]

    for {id, stop_times} <- [
          {"300", [{"A", 43_200}, {"B", 43_800}, {"C", 44_400}]},
          {"301", [{"C", 46_800}, {"A", 47_400}]}
        ] do
      test "leave trip #{id} its own" do
        feed = read!(@mixed, [trip("300"), trip("301")])

        assert for(
                 time <- StopTimes.stop_times(feed, trip_of(feed, unquote(id))),
                 do: {time.stop_id, time.arrival_s}
               ) == unquote(stop_times)
      end
    end
  end

  test "the trips of a route are in the order of their identifiers" do
    trips = [trip("302"), trip("300", route_id: "4"), trip("301")]

    rows =
      for %{id: id} <- trips, sequence <- 1..2, do: "#{id},12:00:00,12:00:00,A,#{sequence},,"

    %{trips_by_route: by_route} = read!(rows, trips)

    assert Map.new(by_route, fn {route_id, trips} -> {route_id, Enum.map(trips, & &1.id)} end) ==
             %{"2" => ["301", "302"], "4" => ["300"]}
  end

  describe "a trip whose service is not wanted" do
    @rows ["300,12:00:00,12:00:00,A,1,,", "300,12:10:00,12:10:00,B,2,,"]

    test "keeps its stops" do
      assert @rows |> read!([trip("300", service_id: "Holiday")]) |> stops("300") == ["A", "B"]
    end

    test "has no times" do
      feed = read!(@rows, [trip("300", service_id: "Holiday")])
      assert trip_of(feed, "300").times == nil
    end

    test "is checked as the others are" do
      rows = ["300,12:10:00,12:10:00,A,1,,", "300,12:00:00,12:00:00,B,2,,"]

      assert {:error, %{line: 3, reason: :time_runs_backwards}} =
               read(rows, [trip("300", service_id: "Holiday")])
    end
  end

  describe "a time" do
    for {name, time, seconds} <- [
          {"past midnight is past 24:00:00", "27:26:00", 98_760},
          {"can have one digit for the hour", "6:01:02", 21_662},
          {"can be the start of the service day", "00:00:00", 0}
        ] do
      test name do
        rows = [
          "300,#{unquote(time)},#{unquote(time)},A,1,,",
          "300,28:00:00,28:00:00,B,2,,"
        ]

        assert hd(stop_times(rows)).arrival_s == unquote(seconds)
      end
    end

    test "of departure is the arrival's where it is blank" do
      rows = ["300,12:01:00,,A,1,,", "300,12:10:00,,B,2,,"]
      assert minutes(rows) == [{"A", 1, 1}, {"B", 10, 10}]
    end

    test "of arrival is the departure's where it is blank" do
      rows = ["300,,12:01:00,A,1,,", "300,,12:10:00,B,2,,"]
      assert minutes(rows) == [{"A", 1, 1}, {"B", 10, 10}]
    end

    test "that is blank between two timed stops is a share of the way between them" do
      rows = [
        "300,11:55:00,12:00:00,A,1,,",
        "300,,,B,2,,",
        "300,,,C,3,,",
        "300,12:30:00,12:35:00,D,4,,"
      ]

      assert minutes(rows) == [{"A", -5, 0}, {"B", 10, 10}, {"C", 20, 20}, {"D", 30, 35}]
    end

    test "that is blank is found after the rows are in order" do
      rows = ["300,12:20:00,12:20:00,C,3,,", "300,,,B,2,,", "300,12:00:00,12:00:00,A,1,,"]
      assert minutes(rows) == [{"A", 0, 0}, {"B", 10, 10}, {"C", 20, 20}]
    end

    test "that is blank between two stops at one time is that time" do
      rows = ["300,12:00:00,12:00:00,A,1,,", "300,,,B,2,,", "300,12:00:00,12:00:00,C,3,,"]
      assert minutes(rows) == [{"A", 0, 0}, {"B", 0, 0}, {"C", 0, 0}]
    end

    test "found for a stop is in whole seconds, rounded down" do
      rows = ["300,12:00:00,12:00:00,A,1,,", "300,,,B,2,,", "300,12:00:03,12:00:03,C,3,,"]
      assert Enum.map(stop_times(rows), & &1.arrival_s) == [43_200, 43_201, 43_203]
    end
  end

  describe "riders" do
    for {pickup, departure_enabled} <- [{"", true}, {0, true}, {1, false}, {2, true}, {3, true}] do
      test "at pickup type #{inspect(pickup)} board: #{departure_enabled}" do
        rows = ["300,12:00:00,12:00:00,A,1,#{unquote(pickup)},", "300,12:01:00,12:01:00,B,2,,"]

        assert %{arrival_enabled: true, departure_enabled: unquote(departure_enabled)} =
                 hd(stop_times(rows))
      end
    end

    for {drop_off, arrival_enabled} <- [{"", true}, {0, true}, {1, false}, {2, true}, {3, true}] do
      test "at drop-off type #{inspect(drop_off)} leave: #{arrival_enabled}" do
        rows = ["300,12:00:00,12:00:00,A,1,,#{unquote(drop_off)}", "300,12:01:00,12:01:00,B,2,,"]

        assert %{arrival_enabled: unquote(arrival_enabled), departure_enabled: true} =
                 hd(stop_times(rows))
      end
    end

    test "board and leave at every stop of a file without the two columns" do
      chunks = %{
        "stop_times.txt" => [
          "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n",
          "300,12:00:00,12:00:00,A,1\n300,12:01:00,12:01:00,B,2\n"
        ],
        "trips.txt" => []
      }

      {:ok, feed} =
        StopTimes.read(%{
          chunks: chunks,
          trips: %{"300" => trip("300")},
          service_ids: MapSet.new(["Regular"])
        })

      assert for(
               time <- StopTimes.stop_times(feed, trip_of(feed, "300")),
               do: {time.arrival_enabled, time.departure_enabled}
             ) == [{true, true}, {true, true}]
    end
  end

  describe "stop_times.txt is refused for" do
    for {name, row, reason} <- [
          {"an unknown trip", "999,12:05:00,12:05:00,B,2,,", :unknown_trip},
          {"an empty trip", ",12:05:00,12:05:00,B,2,,", {:missing_value, "trip_id"}},
          {"an empty stop", "300,12:05:00,12:05:00,,2,,", {:missing_value, "stop_id"}},
          {"an empty stop_sequence", "300,12:05:00,12:05:00,B,,,",
           {:missing_value, "stop_sequence"}},
          {"a negative stop_sequence", "300,12:05:00,12:05:00,B,-2,,",
           {:invalid_number, "stop_sequence"}},
          {"a stop_sequence with a fraction", "300,12:05:00,12:05:00,B,2.5,,",
           {:invalid_number, "stop_sequence"}},
          {"a stop_sequence past 32 bits", "300,12:05:00,12:05:00,B,4294967296,,",
           {:invalid_number, "stop_sequence"}},
          {"an arrival in words", "300,noon,12:05:00,B,2,,", {:invalid_time, "arrival_time"}},
          {"a departure without seconds", "300,12:05:00,12:05,B,2,,",
           {:invalid_time, "departure_time"}},
          {"a time of 60 minutes", "300,12:60:00,12:60:00,B,2,,",
           {:invalid_time, "arrival_time"}},
          {"a time of 60 seconds", "300,12:05:60,12:05:60,B,2,,",
           {:invalid_time, "arrival_time"}},
          {"a negative time", "300,-1:05:00,-1:05:00,B,2,,", {:invalid_time, "arrival_time"}},
          {"an unknown pickup type", "300,12:05:00,12:05:00,B,2,4,",
           {:invalid_type, "pickup_type"}},
          {"an unknown drop-off type", "300,12:05:00,12:05:00,B,2,,no",
           {:invalid_type, "drop_off_type"}},
          {"a second row of one stop_sequence", "300,12:05:00,12:05:00,B,1,,",
           :repeated_stop_sequence},
          {"an arrival before the last departure", "300,11:59:00,12:05:00,B,2,,",
           :time_runs_backwards},
          {"a departure before its arrival", "300,12:06:00,12:05:00,B,2,,", :time_runs_backwards},
          {"a first stop without a time", "300,,,B,0,,", :missing_end_time},
          {"a last stop without a time", "300,,,B,9,,", :missing_end_time}
        ] do
      test name do
        rows = [
          "300,12:00:00,12:00:00,A,1,,",
          unquote(row),
          "300,12:10:00,12:10:00,C,3,,"
        ]

        assert read(rows) ==
                 {:error,
                  %{file: "stop_times.txt", line: 3, reason: unquote(Macro.escape(reason))}}
      end
    end

    test "a time before one that a blank time separates it from" do
      rows = ["300,12:00:00,12:00:00,A,1,,", "300,,,B,2,,", "300,11:59:00,11:59:00,C,3,,"]
      assert {:error, %{line: 4, reason: :time_runs_backwards}} = read(rows)
    end

    test "more stops on a trip than a schedule takes, at the last of them" do
      count = TripPath.stop_time_count_max() + 1
      rows = for sequence <- 1..count, do: "300,12:00:00,12:00:00,A,#{sequence},,"

      assert read(rows) ==
               {:error, %{file: "stop_times.txt", line: count + 1, reason: :too_many_stops}}
    end

    test "more stops than the packed form reaches" do
      rows = for number <- 0..65_536, do: "300,12:00:00,12:00:00,#{number},#{number},,"
      assert {:error, %{line: 65_538, reason: :too_many_stops_in_feed}} = read(rows)
    end
  end

  describe "trips.txt is refused for" do
    for {name, rows} <- [
          {"a trip with one stop", ["301,12:00:00,12:00:00,A,1,,"]},
          {"a trip with no stop", []}
        ] do
      test name do
        rows = ["300,12:00:00,12:00:00,A,1,,", "300,12:01:00,12:01:00,B,2,," | unquote(rows)]

        assert read(rows, [trip("300"), trip("301")]) ==
                 {:error, %{file: "trips.txt", line: 3, reason: :too_few_stops}}
      end
    end
  end

  test "a feed without stop_times.txt is refused" do
    request = %{chunks: %{}, trips: %{}, service_ids: MapSet.new()}
    assert StopTimes.read(request) == {:error, {:missing_file, "stop_times.txt"}}
  end
end
