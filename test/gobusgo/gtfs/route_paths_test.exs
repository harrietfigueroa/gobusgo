defmodule Gobusgo.Gtfs.RoutePathsTest do
  # Verifies the lines and the directions each route of a feed is given, on
  # small feeds written out by hand. Every feed here is `art`, its shapes are
  # `S1` to `S4`, of which `S2` and `S4` have the points of `S1`, and each of
  # its trips is written as its route, its stops, and what trips.txt says of
  # it.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs.RoutePaths
  alias Gobusgo.Gtfs.Routes
  alias Gobusgo.Gtfs.StopTimes
  alias Gobusgo.Gtfs.Trips
  alias Gobusgo.Polyline
  alias Gobusgo.Transit.RoutePathRecords
  alias Gobusgo.Transit.TripPath

  @shape_rows [
    "S1,38.8,-77.1,1\n",
    "S1,38.81,-77.1,2\n",
    "S2,38.8,-77.1,1\n",
    "S2,38.81,-77.1,2\n",
    "S3,38.9,-77.2,1\n",
    "S3,38.91,-77.2,2\n",
    "S4,38.8,-77.1,1\n",
    "S4,38.81,-77.1,2\n"
  ]
  @line_1 %{points: Polyline.encode([[-77.1, 38.8], [-77.1, 38.81]])}
  @line_3 %{points: Polyline.encode([[-77.2, 38.9], [-77.2, 38.91]])}

  @files %{
    "routes.txt" => "route_id,route_short_name\n",
    "shapes.txt" => "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n",
    "trips.txt" => "trip_id,route_id,service_id,direction_id,trip_headsign,shape_id\n",
    "stop_times.txt" => "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
  }

  defp rows(trips, shape_rows) do
    trips = Enum.with_index(trips)

    %{
      "routes.txt" => ["41,41\n", "42,42\n"],
      "shapes.txt" => shape_rows,
      "trips.txt" =>
        for {{route_id, _stops, fields}, index} <- trips do
          "#{index},#{route_id},Weekday,#{fields[:direction]},#{fields[:headsign]},#{fields[:shape]}\n"
        end,
      "stop_times.txt" =>
        for {{_route_id, stops, _fields}, index} <- trips,
            {stop_id, sequence} <- stops |> String.graphemes() |> Enum.with_index() do
          "#{index},12:00:00,12:00:00,#{stop_id},#{sequence}\n"
        end
    }
  end

  defp read_rows(rows) do
    chunks = Map.new(rows, fn {name, rows} -> {name, [@files[name] | rows]} end)
    {:ok, trips} = Trips.read(chunks)
    agency = %{id: "art", feed_agency_id: nil}
    {:ok, routes} = Routes.read(%{agency: agency, chunks: chunks, trips: trips})

    {:ok, stop_times} =
      StopTimes.read(%{chunks: chunks, trips: trips, service_ids: MapSet.new()})

    RoutePaths.read(%{feed_id: "art", chunks: chunks, routes: routes, stop_times: stop_times})
  end

  defp path(trips, route_id \\ "41") do
    {:ok, paths} = trips |> rows(@shape_rows) |> read_rows()
    Map.fetch!(paths, route_id)
  end

  # The stops of route 41's one direction, for trips written as their stops.
  defp stops(patterns) do
    %{directions: [%{stop_ids: stop_ids}]} =
      path(for stops <- patterns, do: {"41", stops, direction: 0})

    Enum.map_join(stop_ids, fn "art_" <> stop_id -> stop_id end)
  end

  describe "a route's lines" do
    test "are its shapes, the most used first, whatever the direction" do
      trips = [
        {"41", "AB", shape: "S1", direction: 0},
        {"41", "AB", shape: "S3", direction: 0},
        {"41", "BA", shape: "S3", direction: 1}
      ]

      assert path(trips).polylines == [@line_3, @line_1]
    end

    test "are in the order of the shapes' identifiers where two are used as often" do
      trips = [{"41", "AB", shape: "S3"}, {"41", "AB", shape: "S1"}]
      assert path(trips).polylines == [@line_1, @line_3]
    end

    test "are one for two shapes with the same points, used as often as both" do
      trips = [
        {"41", "AB", shape: "S3"},
        {"41", "AB", shape: "S3"},
        {"41", "AB", shape: "S1"},
        {"41", "AB", shape: "S2"},
        {"41", "AB", shape: "S2"}
      ]

      assert path(trips).polylines == [@line_1, @line_3]
    end

    test "are those of its own trips" do
      trips = [{"41", "AB", shape: "S1"}, {"42", "AB", shape: "S3"}]
      assert {path(trips, "41").polylines, path(trips, "42").polylines} == {[@line_1], [@line_3]}
    end

    test "take their place by the first identifier of the shapes with their points" do
      trips = for shape <- ["S4", "S1", "S3", "S3"], do: {"41", "AB", shape: shape}
      assert path(trips).polylines == [@line_1, @line_3]
    end

    test "are not repeated in its directions" do
      assert %{directions: [%{polylines: []}]} = path([{"41", "AB", shape: "S1", direction: 0}])
    end

    test "leave out a trip without a shape" do
      trips = [{"41", "AB", []}, {"41", "AB", shape: "S1"}]
      assert path(trips).polylines == [@line_1]
    end

    test "are none where no trip has a shape" do
      assert %{polylines: [], directions: [_direction]} = path([{"41", "AB", []}])
    end

    test "are none where the feed has no shapes" do
      rows = Map.delete(rows([{"41", "AB", shape: "S1"}], []), "shapes.txt")
      assert {:ok, %{"41" => %{polylines: []}}} = read_rows(rows)
    end

    test "leave out a shape of one point" do
      rows = rows([{"41", "AB", shape: "S1"}], ["S1,38.8,-77.1,1\n"])
      assert {:ok, %{"41" => %{polylines: []}}} = read_rows(rows)
    end
  end

  describe "a route's directions" do
    test "are one for each its trips name, in the order of their numbers" do
      trips = [
        {"41", "BA", direction: 1, headsign: "Court House"},
        {"41", "AB", direction: 0, headsign: "Ballston"}
      ]

      assert path(trips).directions == [
               %{id: "0", name: "Ballston", stop_ids: ["art_A", "art_B"], polylines: []},
               %{id: "1", name: "Court House", stop_ids: ["art_B", "art_A"], polylines: []}
             ]
    end

    test "are one without an identifier for trips that name none" do
      trips = [{"41", "AB", headsign: "Ballston"}, {"41", "BA", direction: 1}]
      assert [%{id: "1"}, %{id: nil, name: "Ballston"}] = path(trips).directions
    end

    test "have the headsign most of their trips have" do
      trips = for name <- ["Alcova", "Ballston", "Ballston"], do: {"41", "AB", headsign: name}
      assert [%{name: "Ballston"}] = path(trips).directions
    end

    test "have the first in the alphabet of two headsigns as frequent" do
      trips = for name <- ["Court House", "Ballston"], do: {"41", "AB", headsign: name}
      assert [%{name: "Ballston"}] = path(trips).directions
    end

    test "have the headsign of the trips that have one" do
      trips = [{"41", "AB", []}, {"41", "AB", []}, {"41", "AB", headsign: "Ballston"}]
      assert [%{name: "Ballston"}] = path(trips).directions
    end

    test "have no name where no trip has a headsign" do
      assert [%{name: nil}] = path([{"41", "AB", []}]).directions
    end
  end

  describe "a direction's stops" do
    for {name, patterns, stops} <- [
          {"are those of its most used pattern", ["ABC", "ABC", "AB"], "ABC"},
          {"have another pattern's stop after the one it follows", ["ABC", "ABC", "AXC"], "AXBC"},
          {"have a detour's stops in its order", ["ABC", "ABC", "AXYC"], "AXYBC"},
          {"have a branch's stops after the one it leaves", ["ABC", "ABC", "ABXY"], "ABXYC"},
          {"have the stops a pattern starts with before the first they share",
           ["ABC", "ABC", "XYBC"], "AXYBC"},
          {"end with a pattern that shares none", ["ABC", "ABC", "XY"], "ABCXY"},
          {"list a loop's stop once, at the first visit", ["ABCA"], "ABC"},
          {"have a stop past a loop after the loop", ["ABCA", "ABCA", "ABCAX"], "ABCX"},
          {"are first those of the pattern first by its stops, of two as frequent",
           ["AXC", "ABC"], "AXBC"}
        ] do
      test name do
        assert stops(unquote(patterns)) == unquote(stops)
      end
    end
  end

  test "a route without a trip has neither lines nor directions" do
    assert path([{"41", "AB", shape: "S1"}], "42") == %{polylines: [], directions: []}
  end

  test "the records are the same bytes whatever the order of the rows" do
    # Every choice between two here is a tie.
    rows =
      rows(
        [
          {"41", "QBZ", direction: 0, headsign: "Rosslyn", shape: "S3"},
          {"41", "QXZ", direction: 0, headsign: "Ballston", shape: "S1"},
          {"41", "MQYZ", direction: 0, headsign: "Pentagon", shape: "S2"},
          {"41", "ZQ", direction: 1, headsign: "Pentagon", shape: "S3"},
          {"42", "ZQA", []},
          {"42", "AQZ", []}
        ],
        @shape_rows
      )

    expected = records(rows)

    for seed <- 1..20 do
      :rand.seed(:exsss, {seed, seed, seed})
      assert records(Map.new(rows, fn {name, rows} -> {name, Enum.shuffle(rows)} end)) == expected
    end
  end

  test "the path of every route is one the record takes" do
    rows = rows([{"41", "ABA", direction: 0, headsign: "Ballston", shape: "S1"}], @shape_rows)

    assert [{:ok, %{id: "art_41"} = served}, {:ok, %{id: "art_42"} = unserved}] =
             Enum.map(records(rows), &RoutePathRecords.decode/1)

    assert RoutePathRecords.encoded_polylines(served) == [@line_1.points]
    assert [%{"id" => "0", "stopIds" => ["art_A", "art_B"]}] = served.directions
    assert {unserved.polylines, unserved.directions} == {[], []}
  end

  defp records(rows) do
    {:ok, paths} = read_rows(rows)

    for {route_id, path} <- Enum.sort(paths) do
      fetch = %{
        route_id: "art_" <> route_id,
        source: "/gobusgo/processor/gtfs/schedule",
        request_id: "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10",
        fetched_at: ~U[2026-12-27 17:00:00Z]
      }

      RoutePathRecords.build(Map.merge(fetch, path)).value
    end
  end

  test "a route with more lines than a record holds refuses the feed at its line" do
    numbers = 0..TripPath.polyline_count_max()
    trips = for number <- numbers, do: {"42", "AB", shape: "L#{number}"}

    shape_rows =
      for number <- numbers, {lat, sequence} <- [{38.8, 1}, {38.9, 2}] do
        "L#{number},#{lat},#{-77 - number / 10_000},#{sequence}\n"
      end

    assert read_rows(rows(trips, shape_rows)) ==
             {:error, %{file: "routes.txt", line: 3, reason: :too_many_lines}}
  end

  test "a shape at fault refuses the feed" do
    assert read_rows(rows([{"41", "AB", shape: "S5"}], @shape_rows)) ==
             {:error, %{file: "trips.txt", line: 2, reason: :unknown_shape}}
  end
end
