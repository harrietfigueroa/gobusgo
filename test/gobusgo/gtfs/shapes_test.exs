defmodule Gobusgo.Gtfs.ShapesTest do
  # Verifies the lines read from a feed's shapes.txt, on small files written
  # out by hand in the shapes feeds have, and what the feed is refused for,
  # by the file and the line at fault.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs.Shapes
  alias Gobusgo.Polyline

  @header "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n"
  @a1 "a,38.8,-77.1,1\n"
  @a2 "a,38.81,-77.11,2\n"
  @a3 "a,38.82,-77.12,3\n"
  @line Polyline.encode([[-77.1, 38.8], [-77.11, 38.81], [-77.12, 38.82]])

  # The shapes the trips name are those `named` lists, a trip for each.
  defp read(rows, named \\ ["a"]) do
    trips = ["trip_id,shape_id\n" | for(id <- named, do: "trip-#{id},#{id}\n")]
    chunks = %{"shapes.txt" => [@header | rows], "trips.txt" => trips}
    Shapes.read(%{chunks: chunks, shape_ids: MapSet.new(named)})
  end

  test "a shape is the line through its points, encoded" do
    assert read([@a1, @a2, @a3]) == {:ok, %{"a" => @line}}
  end

  test "the points are in the order of their numbers, wherever their rows stand" do
    assert read([@a3, "b,38.9,-77.2,1\n", @a1, "b,38.91,-77.2,2\n", @a2]) ==
             {:ok, %{"a" => @line}}
  end

  test "the numbers can start anywhere and skip" do
    rows = ["a,38.81,-77.11,10010\n", "a,38.8,-77.1,0\n", "a,38.82,-77.12,10020\n"]
    assert read(rows) == {:ok, %{"a" => @line}}
  end

  test "a point given again right after itself adds nothing" do
    assert read([@a1, @a2, "a,38.81,-77.110,3\n", "a,38.82,-77.12,4\n"]) == {:ok, %{"a" => @line}}
  end

  for {name, rows} <- [
        {"one point", [@a1]},
        {"one point given twice", [@a1, "a,38.8,-77.1,2\n"]}
      ] do
    test "a shape of #{name} is no line" do
      assert read(unquote(rows)) == {:ok, %{"a" => nil}}
    end
  end

  test "a shape no trip names is left out, whatever its rows hold" do
    unnamed = ["b,,,\n", "b,91,-77.1,first\n", "b,0,0,1\n", "b,0,0,1\n"]
    assert read([@a1, @a2, @a3 | unnamed]) == {:ok, %{"a" => @line}}
  end

  test "a feed without shapes.txt has no lines, whatever its trips name" do
    chunks = %{"trips.txt" => ["trip_id,shape_id\n1,a\n"]}
    assert Shapes.read(%{chunks: chunks, shape_ids: MapSet.new(["a"])}) == {:ok, %{}}
  end

  test "a trip that names a shape the file lacks refuses the feed at the trip's line" do
    trips = "trip_id,shape_id\n1,a\n2,\n3,b\n"
    chunks = %{"shapes.txt" => [@header, @a1, @a2], "trips.txt" => [trips]}

    assert Shapes.read(%{chunks: chunks, shape_ids: MapSet.new(["a", "b"])}) ==
             {:error, %{file: "trips.txt", line: 4, reason: :unknown_shape}}
  end

  describe "shapes.txt is refused for" do
    # The row at fault is the third line.
    for {name, row, reason} <- [
          {"an empty shape", ",38.81,-77.11,2", {:missing_value, "shape_id"}},
          {"a point without a latitude", "a,,-77.11,2", {:missing_value, "shape_pt_lat"}},
          {"a point without a longitude", "a,38.81,,2", {:missing_value, "shape_pt_lon"}},
          {"a latitude past a pole", "a,-90.1,-77.11,2", {:invalid_coordinate, "shape_pt_lat"}},
          {"a longitude past the antimeridian", "a,38.81,180.1,2",
           {:invalid_coordinate, "shape_pt_lon"}},
          {"a point at 0,0", "a,0.0,0.0,2", :no_position},
          {"a point without a number", "a,38.81,-77.11,", {:missing_value, "shape_pt_sequence"}},
          {"a number below zero", "a,38.81,-77.11,-1", {:invalid_number, "shape_pt_sequence"}},
          {"a number of a shape given twice", "a,38.81,-77.11,1", :repeated_point_sequence}
        ] do
      test name do
        assert read([@a1, unquote(row) <> "\n", @a3]) ==
                 {:error, %{file: "shapes.txt", line: 3, reason: unquote(Macro.escape(reason))}}
      end
    end
  end
end
