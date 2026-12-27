defmodule Gobusgo.Gtfs.TripsTest do
  # Verifies the trips read from a feed's trips.txt, on small files written
  # out by hand in the shapes feeds have, and what the trips are refused for,
  # by the file and the line at fault.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs.Trips

  @header "route_id,service_id,trip_id,trip_headsign,direction_id,shape_id\n"
  @frequencies_header "trip_id,start_time,end_time,headway_secs,exact_times\r\n"

  defp read(files) do
    files |> Map.new(fn {name, content} -> {name, [content]} end) |> Trips.read()
  end

  defp trips(rows), do: {"trips.txt", @header <> rows}

  defp trip(row) do
    {:ok, trips} = read([trips(row <> "\n")])
    [trip] = Map.values(trips)
    trip
  end

  test "a trip has its route, service, headsign, direction, and shape" do
    assert read([trips("2,Regular,300-Regular,Union Station,1,shp-2\n")]) ==
             {:ok,
              %{
                "300-Regular" => %{
                  id: "300-Regular",
                  route_id: "2",
                  service_id: "Regular",
                  headsign: "Union Station",
                  direction_id: 1,
                  shape_id: "shp-2"
                }
              }}
  end

  for {name, row, field, value} <- [
        {"direction 0 is read", "2,Regular,300,Union Station,0,shp-2", :direction_id, 0},
        {"an empty direction is absent", "2,Regular,300,Union Station,,shp-2", :direction_id,
         nil},
        {"an empty shape is absent", "2,Regular,300,Union Station,1,", :shape_id, nil},
        {"an empty headsign is absent", "2,Regular,300,,1,shp-2", :headsign, nil},
        {"a headsign loses the spaces around it", "2,Regular,300, 340 Springfield ,1,shp-2",
         :headsign, "340 Springfield"},
        {"a headsign of spaces is absent", "2,Regular,300,  ,1,shp-2", :headsign, nil},
        {"an identifier keeps its spaces", "2,Regular,301-S Schedule ,Union Station,1,shp-2", :id,
         "301-S Schedule "}
      ] do
    test name do
      assert Map.fetch!(trip(unquote(row)), unquote(field)) == unquote(value)
    end
  end

  test "a file without the optional columns has trips without them" do
    assert read([{"trips.txt", "trip_id,route_id,service_id\n300,2,Regular\n"}]) ==
             {:ok,
              %{
                "300" => %{
                  id: "300",
                  route_id: "2",
                  service_id: "Regular",
                  headsign: nil,
                  direction_id: nil,
                  shape_id: nil
                }
              }}
  end

  describe "trips.txt is refused for" do
    for {name, row, reason} <- [
          {"a trip listed twice", "4,Regular,300,Broad Run,0,shp-4", :repeated_trip},
          {"an empty trip", "2,Regular,,Union Station,1,shp-2", {:missing_value, "trip_id"}},
          {"an empty route", ",Regular,302,Union Station,1,shp-2", {:missing_value, "route_id"}},
          {"an empty service", "2,,302,Union Station,1,shp-2", {:missing_value, "service_id"}},
          {"a direction that is neither 0 nor 1", "2,Regular,302,Union Station,2,shp-2",
           :invalid_direction},
          {"a direction in words", "2,Regular,302,Union Station,inbound,shp-2",
           :invalid_direction}
        ] do
      test name do
        files = [trips("2,Regular,300,Union Station,1,shp-2\n" <> unquote(row) <> "\n")]

        assert read(files) ==
                 {:error, %{file: "trips.txt", line: 3, reason: unquote(Macro.escape(reason))}}
      end
    end
  end

  test "a feed without trips.txt is refused" do
    assert read([{"stops.txt", "stop_id\n1\n"}]) == {:error, {:missing_file, "trips.txt"}}
  end

  describe "frequencies.txt" do
    @trip "2,Regular,300,Union Station,1,shp-2\n"

    for {name, content} <- [
          {"with its columns and no row is accepted", @frequencies_header},
          {"with nothing in it is accepted", ""}
        ] do
      test name do
        assert {:ok, %{"300" => _trip}} =
                 read([trips(@trip), {"frequencies.txt", unquote(content)}])
      end
    end

    test "with a row is refused by name" do
      frequencies = @frequencies_header <> "300,06:00:00,09:00:00,600,0\r\n"

      assert read([trips(@trip), {"frequencies.txt", frequencies}]) ==
               {:error, %{file: "frequencies.txt", line: 2, reason: :unsupported_frequencies}}
    end

    test "that cannot be read is refused" do
      assert read([trips(@trip), {"frequencies.txt", "trip_id\n300,1\n"}]) ==
               {:error, %{file: "frequencies.txt", line: 2, reason: {:field_count, 2, 1}}}
    end
  end
end
