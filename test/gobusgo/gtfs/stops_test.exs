defmodule Gobusgo.Gtfs.StopsTest do
  # Verifies the stops each route of a feed is given from its stops.txt, on
  # small files written out by hand in the shapes feeds have, and what the
  # feed is refused for, by the file and the line at fault. Every feed here
  # is `vre`, and each of its trips is written as its route and its stops.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs.Routes
  alias Gobusgo.Gtfs.Stops
  alias Gobusgo.Gtfs.StopTimes
  alias Gobusgo.Gtfs.Trips
  alias Gobusgo.Transit.StopRecords

  @header "stop_id,stop_code,stop_name,stop_lat,stop_lon,location_type,parent_station\n"
  @a "A,1004,RICHMOND HWY @ BACKLICK RD,38.708492,-77.160581,,\n"
  @b "B,1005,Rolling Road,38.8,-77.25,0,\n"
  @platform "P,,2,38.80630314,-77.06188492,0,S\n"
  @station "S,,Alexandria,38.8064,-77.0619,1,\n"

  defp read(stop_rows, trips, route_ids \\ ["2", "4"]) do
    trips = Enum.with_index(trips)

    chunks = %{
      "routes.txt" => [
        "route_id,route_short_name\n" | Enum.map(route_ids, &"#{&1},#{&1}\n")
      ],
      "stops.txt" => [@header | stop_rows],
      "trips.txt" => [
        "trip_id,route_id,service_id\n"
        | for({{route_id, _stops}, index} <- trips, do: "#{index},#{route_id},Regular\n")
      ],
      "stop_times.txt" => [
        "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
        | for {{_route_id, stop_ids}, index} <- trips,
              {stop_id, sequence} <- Enum.with_index(stop_ids) do
            "#{index},12:00:00,12:00:00,#{stop_id},#{sequence}\n"
          end
      ]
    }

    {:ok, trips} = Trips.read(chunks)
    agency = %{id: "vre", feed_agency_id: nil}
    {:ok, routes} = Routes.read(%{agency: agency, chunks: chunks, trips: trips})

    {:ok, stop_times} =
      StopTimes.read(%{chunks: chunks, trips: trips, service_ids: MapSet.new()})

    Stops.read(%{feed_id: "vre", chunks: chunks, routes: routes, stop_times: stop_times})
  end

  defp route_stops(stop_rows, trips, route_id) do
    {:ok, %{by_route: by_route}} = read(stop_rows, trips)
    Map.fetch!(by_route, route_id)
  end

  defp stop(row, id) do
    %{stops: stops} = route_stops([@a, @b, row], [{"2", ["A", id]}], "2")
    Enum.find(stops, &(&1.id == "vre_" <> id))
  end

  describe "a stop" do
    test "has its name, position, and code, and no direction" do
      %{stops: [stop, _other]} = route_stops([@a, @b], [{"2", ["A", "B"]}], "2")

      assert stop == %{
               id: "vre_A",
               name: "RICHMOND HWY @ BACKLICK RD",
               lat: 38.708492,
               lon: -77.160581,
               code: "1004",
               direction: nil,
               route_ids: ["vre_2"]
             }
    end

    for {name, row, field, value} <- [
          {"without a code has none", "C,,Lorton,38.7,-77.2,0,", :code, nil},
          {"with a code of spaces has none", "C, ,Lorton,38.7,-77.2,0,", :code, nil},
          {"loses the spaces around its name", "C,, Lorton ,38.7,-77.2,0,", :name, "Lorton"},
          {"keeps a comma in its name", ~s(C,,"Lorton, VA",38.7,-77.2,0,), :name, "Lorton, VA"},
          {"has a position in whole degrees", "C,,Lorton,38,-77,0,", :lat, 38.0}
        ] do
      test name do
        assert Map.fetch!(stop(unquote(row) <> "\n", "C"), unquote(field)) == unquote(value)
      end
    end

    test "that a trip serves twice is listed once" do
      %{stops: stops} = route_stops([@a, @b], [{"2", ["A", "B", "A"]}], "2")
      assert Enum.map(stops, & &1.id) == ["vre_A", "vre_B"]
    end

    test "that only some trips of the route serve is listed" do
      trips = [{"2", ["A", "B"]}, {"2", ["A", "P"]}]
      %{stops: stops} = route_stops([@a, @b, @platform, @station], trips, "2")
      assert Enum.map(stops, & &1.id) == ["vre_A", "vre_B", "vre_P"]
    end

    test "that nothing serves is left out" do
      %{stops: stops, parent_stops: parents} =
        route_stops([@a, @b, @platform, @station], [{"2", ["A", "B"]}], "2")

      assert {Enum.map(stops, & &1.id), parents} == {["vre_A", "vre_B"], []}
    end

    test "names every route that serves it, in each route's stops" do
      trips = [{"4", ["A", "B"]}, {"2", ["A", "B"]}]

      for route_id <- ["2", "4"] do
        %{stops: stops} = route_stops([@a, @b], trips, route_id)
        assert Enum.map(stops, & &1.route_ids) == [["vre_2", "vre_4"], ["vre_2", "vre_4"]]
      end
    end

    test "names its routes in the order of their numbers, then the others" do
      route_ids = ["RIBS1", "101", "42"]
      trips = for route_id <- route_ids, do: {route_id, ["A", "B"]}
      {:ok, %{by_route: %{"42" => %{stops: [stop, _other]}}}} = read([@a, @b], trips, route_ids)

      assert stop.route_ids == ["vre_42", "vre_101", "vre_RIBS1"]
    end
  end

  describe "a platform" do
    test "has its station's name and its own position" do
      %{stops: stops} = route_stops([@a, @platform, @station], [{"2", ["A", "P"]}], "2")

      assert %{name: "Alexandria", lat: 38.80630314, lon: -77.06188492} =
               Enum.find(stops, &(&1.id == "vre_P"))
    end

    test "without a name of its own has its station's" do
      platform = "P,,,38.8,-77.0,,S\n"
      %{stops: stops} = route_stops([@a, platform, @station], [{"2", ["A", "P"]}], "2")
      assert Enum.find(stops, &(&1.id == "vre_P")).name == "Alexandria"
    end

    test "brings its station as a parent stop that no route serves" do
      %{parent_stops: parents} =
        route_stops([@station, @a, @platform], [{"2", ["A", "P"]}], "2")

      assert parents == [
               %{
                 id: "vre_S",
                 name: "Alexandria",
                 lat: 38.8064,
                 lon: -77.0619,
                 code: nil,
                 direction: nil,
                 route_ids: []
               }
             ]
    end

    test "brings its station to the routes that serve it alone" do
      trips = [{"2", ["A", "B"]}, {"4", ["A", "P"]}]
      assert %{parent_stops: []} = route_stops([@a, @b, @platform, @station], trips, "2")
    end

    test "brings the station of two platforms once" do
      other = "Q,,1,38.8,-77.0,0,S\n"

      assert %{parent_stops: [_station]} =
               route_stops([@platform, other, @station], [{"2", ["P", "Q"]}], "2")
    end
  end

  test "a route without a trip has no stops" do
    assert route_stops([@a, @b], [{"2", ["A", "B"]}], "4") == %{stops: [], parent_stops: []}
  end

  test "the coverage is the box of the stops served" do
    away = "Z,,Nowhere,10,10,0,\n"

    {:ok, %{coverage: coverage}} =
      read(["A,,A,38.5,-77.5,,\nB,,B,39.0,-77.0,,\n", away], [{"2", ["A", "B"]}])

    assert coverage == %{lat: 38.75, lon: -77.25, lat_span: 0.5, lon_span: 0.5}
  end

  test "the stops of every route are ones the record takes" do
    {:ok, %{by_route: by_route}} =
      read([@a, @b, @platform, @station], [{"2", ["A", "P"]}])

    for {route_id, %{stops: stops, parent_stops: parent_stops}} <- by_route do
      record =
        StopRecords.build(%{
          route_id: "vre_" <> route_id,
          source: "/gobusgo/processor/gtfs/schedule",
          request_id: "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10",
          fetched_at: ~U[2026-12-27 17:00:00Z],
          stops: stops,
          parent_stops: parent_stops
        })

      assert {:ok, decoded} = StopRecords.decode(record.value)
      assert length(decoded.stops) == length(stops)
      assert length(decoded.parent_stops) == length(parent_stops)
    end
  end

  describe "stops.txt is refused for" do
    # Trips serve A and C. The row at fault is the third line.
    for {name, rows, reason} <- [
          {"a stop listed twice", ["A,,Again,38.7,-77.2,,\n"], :repeated_stop},
          {"an empty stop", [",,Lorton,38.7,-77.2,,\n"], {:missing_value, "stop_id"}},
          {"a stop without a latitude", ["C,,Lorton,,-77.2,,\n"], {:missing_value, "stop_lat"}},
          {"a stop without a longitude", ["C,,Lorton,38.7,,,\n"], {:missing_value, "stop_lon"}},
          {"a latitude past a pole", ["C,,Lorton,90.1,-77.2,,\n"],
           {:invalid_coordinate, "stop_lat"}},
          {"a longitude past the antimeridian", ["C,,Lorton,38.7,-180.1,,\n"],
           {:invalid_coordinate, "stop_lon"}},
          {"a latitude in words", ["C,,Lorton,38.7N,-77.2,,\n"],
           {:invalid_coordinate, "stop_lat"}},
          {"a stop without a name", ["C,, ,38.7,-77.2,,\n"], {:missing_value, "stop_name"}},
          {"a stop at 0,0", ["C,,Lorton,0,0.000,,\n"], :no_position},
          {"a station at 0,0", ["S,,Lorton,0,0,1,\n", "C,,1,38.7,-77.2,0,S\n"], :no_position},
          {"a served station", ["C,,Lorton,38.7,-77.2,1,\n"], :not_a_stop},
          {"a station the file lacks", ["C,,1,38.7,-77.2,0,S\n"], :unknown_station},
          {"a parent that is a stop", ["C,,1,38.7,-77.2,0,A\n"], :parent_not_station},
          {"a station without a position", ["S,,Lorton,,-77.2,1,\n", "C,,1,38.7,-77.2,0,S\n"],
           {:missing_value, "stop_lat"}},
          {"a station without a name", ["S,,,38.7,-77.2,1,\n", "C,,1,38.7,-77.2,0,S\n"],
           {:missing_value, "stop_name"}}
        ] do
      test name do
        assert read([@a | unquote(rows)], [{"2", ["A", "C"]}]) ==
                 {:error, %{file: "stops.txt", line: 3, reason: unquote(Macro.escape(reason))}}
      end
    end

    for {name, unserved} <- [
          {"the stop at fault", "C,,,,,0,S\n"},
          {"the stop at 0,0", "C,,Lorton,0,0,,\n"}
        ] do
      test "nothing where #{name} is served by no trip" do
        trips = [{"2", ["A", "B"]}]
        assert read([@a, @b, unquote(unserved)], trips) == read([@a, @b], trips)
      end
    end
  end

  test "a stop time at a stop the feed lacks refuses the feed at its line" do
    assert read([@a, @b], [{"2", ["A", "B"]}, {"2", ["A", "C"]}]) ==
             {:error, %{file: "stop_times.txt", line: 5, reason: :unknown_stop}}
  end

  test "a feed without a trip is refused" do
    assert read([@a, @b], []) == {:error, {:no_row, "trips.txt"}}
  end

  test "a feed without stops.txt is refused" do
    stop_times = %{stop_ids: {}, trips_by_route: %{}}

    assert Stops.read(%{feed_id: "vre", chunks: %{}, routes: %{}, stop_times: stop_times}) ==
             {:error, {:missing_file, "stops.txt"}}
  end
end
