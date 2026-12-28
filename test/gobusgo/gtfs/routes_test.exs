defmodule Gobusgo.Gtfs.RoutesTest do
  # Verifies the routes read from a feed's routes.txt, on small files written
  # out by hand in the shapes feeds have, and what the feed is refused for,
  # by the file and the line at fault.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs.Routes
  alias Gobusgo.Gtfs.Trips
  alias Gobusgo.Transit.Identifier
  alias Gobusgo.Transit.RouteRecords

  @header "route_id,agency_id,route_short_name,route_long_name,route_color\n"
  @agency %{id: "vre", feed_agency_id: "30073"}

  defp read(content, options \\ []) do
    trips = "trip_id,route_id,service_id\n" <> Keyword.get(options, :trips, "")
    chunks = %{"routes.txt" => [content], "trips.txt" => [trips]}
    {:ok, trips} = Trips.read(chunks)
    Routes.read(%{agency: Keyword.get(options, :agency, @agency), chunks: chunks, trips: trips})
  end

  defp route(row) do
    {:ok, routes} = read(@header <> row <> "\n")
    [route] = Map.values(routes)
    route
  end

  test "a route has its identifier, agency, names, and color" do
    assert read(@header <> "101,30073,101,Fort Hunt - Mount Vernon,0071bb\n") ==
             {:ok,
              %{
                "101" => %{
                  id: "vre_101",
                  agency_id: "vre",
                  short_name: "101",
                  long_name: "Fort Hunt - Mount Vernon",
                  color: "0071bb"
                }
              }}
  end

  test "a route no trip runs on is read" do
    rows = "101,30073,101,Fort Hunt,\n480,30073,480,Wolf Trap,\n"
    assert {:ok, routes} = read(@header <> rows, trips: "1,101,Regular\n")
    assert Map.keys(routes) == ["101", "480"]
  end

  for {name, row, field, value} <- [
        {"an empty short name is absent", ~s(2,30073,"",Fredericksburg Line,ff0000), :short_name,
         nil},
        {"a short name of spaces is absent", "2,30073, ,Fredericksburg Line,ff0000", :short_name,
         nil},
        {"an empty long name is absent", "2,30073,101,,ff0000", :long_name, nil},
        {"a name loses the spaces around it", "2,30073,, Fredericksburg Line ,ff0000", :long_name,
         "Fredericksburg Line"},
        {"an empty color is absent", "2,30073,101,,", :color, nil},
        {"a color with a # is absent", "2,30073,101,,#ff0000", :color, nil},
        {"a color of three digits is absent", "2,30073,101,,f00", :color, nil},
        {"a color in words is absent", "2,30073,101,,orange", :color, nil},
        {"a route without its agency has the feed's", "2,,101,,ff0000", :agency_id, "vre"}
      ] do
    test name do
      assert Map.fetch!(route(unquote(row)), unquote(field)) == unquote(value)
    end
  end

  test "a file without the optional columns has routes without them" do
    assert {:ok, %{"2" => %{short_name: nil, long_name: "Manassas Line", color: nil}}} =
             read("route_id,route_long_name\n2,Manassas Line\n")
  end

  test "the routes are ones the record takes" do
    rows = ~s(4,30073,"",Manassas Line,6496ff\n2,30073,"",Fredericksburg Line,red\n)
    {:ok, routes} = read(@header <> rows)

    record =
      RouteRecords.build(%{
        agency_id: "vre",
        source: "/gobusgo/processor/gtfs/schedule",
        request_id: "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10",
        fetched_at: ~U[2026-12-27 17:00:00Z],
        routes: Map.values(routes)
      })

    assert {:ok, %{id: "vre", route_ids: ["vre_2", "vre_4"]}} = RouteRecords.decode(record.value)
  end

  describe "routes.txt is refused for" do
    # The feed's identifier and an underscore stand before a route's.
    @longest_id String.duplicate("a", Gobusgo.Filter.value_bytes_max() - 4)

    for {name, row, reason} <- [
          {"a route listed twice", "101,30073,102,,", :repeated_route},
          {"an empty route", ",30073,102,,", {:missing_value, "route_id"}},
          {"a route with a comma", ~s("X,Y",30073,102,,), {:unfilterable_identifier, "route_id"}},
          {"a route too long for a filter", @longest_id <> "a,30073,102,,",
           {:unfilterable_identifier, "route_id"}},
          {"a route without a name", "102,30073,, ,", :missing_route_name},
          {"a route of an agency the feed lacks", "102,1,102,,", :unknown_agency}
        ] do
      test name do
        assert read(@header <> "101,30073,101,,\n" <> unquote(row) <> "\n") ==
                 {:error, %{file: "routes.txt", line: 3, reason: unquote(Macro.escape(reason))}}
      end
    end

    test "a route's agency where agency.txt gives none" do
      agency = %{@agency | feed_agency_id: nil}

      assert read(@header <> "101,30073,101,,\n", agency: agency) ==
               {:error, %{file: "routes.txt", line: 2, reason: :unknown_agency}}
    end

    test "nothing where a route is as long as a filter takes" do
      assert Identifier.filterable?(route(@longest_id <> ",30073,102,,").id)
    end
  end

  test "a trip on a route the feed lacks refuses the feed at the trip's line" do
    trips = "1,101,Regular\n2,7,Regular\n3,8,Regular\n"

    assert read(@header <> "101,30073,101,,\n", trips: trips) ==
             {:error, %{file: "trips.txt", line: 3, reason: :unknown_route}}
  end

  test "a feed without routes.txt is refused" do
    assert Routes.read(%{agency: @agency, chunks: %{}, trips: %{}}) ==
             {:error, {:missing_file, "routes.txt"}}
  end
end
