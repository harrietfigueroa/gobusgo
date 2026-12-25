defmodule Gobusgo.Transit.RoutePathRecordsTest do
  # Verifies the published form of a route's paths as a pure function of a
  # fetch: the record is built from lines and directions written out here,
  # its CloudEvent is compared whole, and decode/1 is driven with built
  # values altered one rule at a time.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Polyline
  alias Gobusgo.Test.AlteredFetches
  alias Gobusgo.Transit.RoutePathRecords
  alias Gobusgo.Transit.RouteRecords
  alias Gobusgo.Transit.TripPath

  @request_id "0199c4a2-7e1b-7a3f-9d20-000000000001"
  @source "/gobusgo/processor/test/route-paths"
  @route_points "mbpaHphuiVJVbhAn|F"
  @downtown_points "}xmaHxf}iVchAo|FKW"

  defp fetch(overrides \\ %{}) do
    Map.merge(
      %{
        route_id: "1_100336",
        source: @source,
        fetched_at: ~U[2026-10-05 01:59:49Z],
        request_id: @request_id,
        polylines: [%{points: @route_points}],
        directions: [
          %{
            id: "1",
            name: "Downtown Seattle Water Taxi",
            stop_ids: ["1_99997", "1_1889"],
            polylines: [%{points: @downtown_points}]
          },
          %{
            id: "0",
            name: "West Seattle Water Taxi",
            stop_ids: ["1_1889", "1_99997"],
            polylines: [%{points: @route_points}]
          }
        ]
      },
      overrides
    )
  end

  defp alter(value, path, change) do
    value |> JSON.decode!() |> update_in(path, change) |> Gobusgo.CanonicalJson.encode()
  end

  describe "build/1" do
    test "goes to the route path state topic under the route's key" do
      assert Map.take(RoutePathRecords.build(fetch()), [:topic, :key, :headers]) == %{
               topic: "transit.route-paths.state",
               key: "route-paths/1_100336",
               headers: [{"content-type", "application/cloudevents+json"}]
             }
    end

    test "holds the lines of the route and of each direction as one CloudEvent" do
      assert JSON.decode!(RoutePathRecords.build(fetch()).value) == %{
               "specversion" => "1.0",
               "id" => @request_id <> "/route-paths/1_100336",
               "source" => @source,
               "type" => "gobusgo.route.path.processed.v2",
               "time" => "2026-10-05T01:59:49Z",
               "subject" => "1_100336",
               "datacontenttype" => "application/json",
               "partitionkey" => "route-paths/1_100336",
               "data" => %{
                 "routeId" => "1_100336",
                 "fetchedAt" => "2026-10-05T01:59:49Z",
                 "requestId" => @request_id,
                 "polylines" => [%{"points" => @route_points}],
                 "directions" => [
                   %{
                     "id" => "1",
                     "name" => "Downtown Seattle Water Taxi",
                     "stopIds" => ["1_99997", "1_1889"],
                     "polylines" => [%{"points" => @downtown_points}]
                   },
                   %{
                     "id" => "0",
                     "name" => "West Seattle Water Taxi",
                     "stopIds" => ["1_1889", "1_99997"],
                     "polylines" => [%{"points" => @route_points}]
                   }
                 ]
               }
             }
    end

    test "builds the same bytes for the same fetch" do
      assert RoutePathRecords.build(fetch()) == RoutePathRecords.build(fetch())
    end

    for {name, overrides} <- [
          {"a request identifier that is not a UUID version 7", quote(do: %{request_id: "r1"})},
          {"an empty route identifier", quote(do: %{route_id: ""})},
          {"a route identifier with a comma", quote(do: %{route_id: "1_1,2"})},
          {"a line that ends inside a number",
           quote(do: %{polylines: [%{points: "_p~iF~ps|U_"}]})},
          {"a line with a character outside the format",
           quote(do: %{polylines: [%{points: "mbpaH phuiV"}]})},
          {"a direction's line that does not decode",
           quote(
             do: %{
               directions: [%{id: nil, name: nil, stop_ids: [], polylines: [%{points: "_p~iF"}]}]
             }
           )},
          {"a stop identifier that is not a string",
           quote(do: %{directions: [%{id: nil, name: nil, stop_ids: [1], polylines: []}]})},
          {"more lines than a trip is matched against",
           quote(
             do: %{
               polylines:
                 List.duplicate(%{points: @route_points}, TripPath.polyline_count_max() + 1)
             }
           )}
        ] do
      test "raises for #{name}" do
        assert_raise AssertionError, fn -> RoutePathRecords.build(fetch(unquote(overrides))) end
      end
    end
  end

  describe "decode/1" do
    test "accepts whatever build/1 accepts" do
      assert AlteredFetches.refused_by_decode(fetch(), %{
               build: &[RoutePathRecords.build(&1).value],
               decode: &RoutePathRecords.decode/1
             }) == []
    end

    test "returns the fetch a built record holds, the route as its identifier" do
      assert {:ok, decoded} = RoutePathRecords.decode(RoutePathRecords.build(fetch()).value)

      assert %{
               id: "1_100336",
               request_id: @request_id,
               fetched_at: ~U[2026-10-05 01:59:49Z],
               polylines: [%{"points" => @route_points}],
               directions: [first, _second]
             } = decoded

      assert first["stopIds"] == ["1_99997", "1_1889"]
    end

    test "returns a direction without an identifier or a name" do
      direction = %{id: nil, name: nil, stop_ids: [], polylines: []}
      record = RoutePathRecords.build(fetch(%{directions: [direction]}))

      assert {:ok, %{directions: [%{"id" => nil, "name" => nil}]}} =
               RoutePathRecords.decode(record.value)
    end

    test "leaves out a field this module does not document" do
      path = ["data", "polylines", Access.at(0)]
      value = alter(RoutePathRecords.build(fetch()).value, path, &Map.put(&1, "extra", true))

      assert {:ok, %{polylines: [polyline]}} = RoutePathRecords.decode(value)
      refute is_map_key(polyline, "extra")
    end

    for {name, path, change} <- [
          {"an empty route", quote(do: ["data", "routeId"]), quote(do: fn _ -> "" end)},
          {"a request identifier that is not a UUID version 7", quote(do: ["data", "requestId"]),
           quote(do: fn _ -> "r1" end)},
          {"a fetch time that is not a time", quote(do: ["data", "fetchedAt"]),
           quote(do: fn _ -> "yesterday" end)},
          {"a polyline without points", quote(do: ["data", "polylines", Access.at(0)]),
           quote(do: &Map.delete(&1, "points"))},
          {"a direction without stop identifiers",
           quote(do: ["data", "directions", Access.at(0)]),
           quote(do: &Map.delete(&1, "stopIds"))},
          {"a line that does not decode",
           quote(do: ["data", "polylines", Access.at(0), "points"]),
           quote(do: fn _ -> "_p~iF" end)}
        ] do
      test "rejects #{name}" do
        value = alter(RoutePathRecords.build(fetch()).value, unquote(path), unquote(change))

        assert RoutePathRecords.decode(value) == {:error, :schema_mismatch}
      end
    end

    test "names the record of an agency's routes as another type" do
      routes =
        RouteRecords.build(%{
          agency_id: "1",
          source: "/gobusgo/processor/test/routes",
          fetched_at: ~U[2026-10-05 01:59:49Z],
          request_id: @request_id,
          routes: []
        })

      assert RoutePathRecords.decode(routes.value) == {:error, :unsupported_type}

      assert RouteRecords.decode(RoutePathRecords.build(fetch()).value) ==
               {:error, :unsupported_type}
    end

    test "rejects a value that is not JSON" do
      assert RoutePathRecords.decode("{") == {:error, :invalid_json}
    end
  end

  describe "encoded_polylines/1" do
    test "returns the route's own lines, then each direction's, in the record's order" do
      [first, second, third, fourth, fifth] =
        for latitude <- 1..5, do: Polyline.encode([[-122.0, latitude]])

      directions =
        for {id, points} <- [{"b", [third, fourth]}, {"empty", []}, {"a", [fifth]}] do
          %{id: id, name: nil, stop_ids: [], polylines: Enum.map(points, &%{points: &1})}
        end

      record =
        RoutePathRecords.build(
          fetch(%{polylines: [%{points: first}, %{points: second}], directions: directions})
        )

      {:ok, route_path} = RoutePathRecords.decode(record.value)

      assert RoutePathRecords.encoded_polylines(route_path) ==
               [first, second, third, fourth, fifth]
    end
  end
end
