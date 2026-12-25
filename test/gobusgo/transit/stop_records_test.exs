defmodule Gobusgo.Transit.StopRecordsTest do
  # Verifies the published form of a route's stops as a pure function of a
  # fetch: the record is built from two stops and a parent stop written out
  # here, its CloudEvent is compared whole, and decode/1 is driven with built
  # values altered one rule at a time.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Test.AlteredFetches
  alias Gobusgo.Transit.RoutePathRecords
  alias Gobusgo.Transit.StopRecords

  @request_id "0199c4a2-7e1b-7a3f-9d20-000000000001"
  @source "/gobusgo/processor/test/route-stops"

  defp fetch(overrides \\ %{}) do
    Map.merge(
      %{
        route_id: "1_100336",
        source: @source,
        fetched_at: ~U[2026-10-05 01:59:49Z],
        request_id: @request_id,
        stops: [
          %{
            id: "1_1889",
            name: "Vashon Island Water Taxi & Colman Dock",
            lat: 47.601223,
            lon: -122.338928,
            code: "1889",
            direction: "NW",
            route_ids: ["1_100336", "1_100337"]
          },
          %{
            id: "1_99997",
            name: "Water Taxi Route & Harbor Ave SW",
            lat: 47.589374,
            lon: -122.37944,
            code: nil,
            direction: nil,
            route_ids: ["1_100336"]
          }
        ],
        parent_stops: [
          %{
            id: "1_station",
            name: "Colman Dock",
            lat: 47.601223,
            lon: -122.338928,
            code: "1889",
            direction: nil,
            route_ids: []
          }
        ]
      },
      overrides
    )
  end

  defp stop(overrides), do: Map.merge(hd(fetch().stops), overrides)

  # The route path record of the same fetch, with no line.
  defp route_path_value do
    RoutePathRecords.build(%{
      route_id: "1_100336",
      source: @source,
      request_id: @request_id,
      fetched_at: ~U[2026-10-05 01:59:49Z],
      polylines: [],
      directions: []
    }).value
  end

  defp alter(value, path, change) do
    value |> JSON.decode!() |> update_in(path, change) |> Gobusgo.CanonicalJson.encode()
  end

  @first_stop %{
    "id" => "1_1889",
    "name" => "Vashon Island Water Taxi & Colman Dock",
    "lat" => 47.601223,
    "lon" => -122.338928,
    "code" => "1889",
    "direction" => "NW",
    "routeIds" => ["1_100336", "1_100337"]
  }

  @second_stop %{
    "id" => "1_99997",
    "name" => "Water Taxi Route & Harbor Ave SW",
    "lat" => 47.589374,
    "lon" => -122.37944,
    "code" => nil,
    "direction" => nil,
    "routeIds" => ["1_100336"]
  }

  @parent_stop %{
    "id" => "1_station",
    "name" => "Colman Dock",
    "lat" => 47.601223,
    "lon" => -122.338928,
    "code" => "1889",
    "direction" => nil,
    "routeIds" => []
  }

  describe "build/1" do
    test "goes to the stop state topic under the route's key" do
      assert Map.take(StopRecords.build(fetch()), [:topic, :key, :headers]) == %{
               topic: "transit.stops.state",
               key: "route-stops/1_100336",
               headers: [{"content-type", "application/cloudevents+json"}]
             }
    end

    test "holds the stops of the route and their parent stops as one CloudEvent" do
      assert JSON.decode!(StopRecords.build(fetch()).value) == %{
               "specversion" => "1.0",
               "id" => @request_id <> "/route-stops/1_100336",
               "source" => @source,
               "type" => "gobusgo.route.stops.processed.v2",
               "time" => "2026-10-05T01:59:49Z",
               "subject" => "1_100336",
               "datacontenttype" => "application/json",
               "partitionkey" => "route-stops/1_100336",
               "data" => %{
                 "routeId" => "1_100336",
                 "fetchedAt" => "2026-10-05T01:59:49Z",
                 "requestId" => @request_id,
                 "stops" => [@first_stop, @second_stop],
                 "parentStops" => [@parent_stop]
               }
             }
    end

    test "has another event identifier than the route path record of the same fetch" do
      stops_id = JSON.decode!(StopRecords.build(fetch()).value)["id"]
      path_id = JSON.decode!(route_path_value())["id"]

      assert stops_id != path_id
    end

    test "builds the same bytes for the same fetch" do
      assert StopRecords.build(fetch()) == StopRecords.build(fetch())
    end

    for {name, overrides} <- [
          {"a request identifier that is not a UUID version 7", quote(do: %{request_id: "r1"})},
          {"an empty route identifier", quote(do: %{route_id: ""})},
          {"a stop with an empty identifier", quote(do: %{stops: [stop(%{id: ""})]})},
          {"a stop listed twice", quote(do: %{stops: [stop(%{}), stop(%{})]})},
          {"a parent stop that is also a stop",
           quote(do: %{stops: [stop(%{})], parent_stops: [stop(%{route_ids: []})]})},
          {"a stop that does not name the route",
           quote(do: %{stops: [stop(%{route_ids: ["1_100337"]})]})},
          {"a stop that names a route twice",
           quote(do: %{stops: [stop(%{route_ids: ["1_100336", "1_100336"]})]})},
          {"a stop that names a route with a comma",
           quote(do: %{stops: [stop(%{route_ids: ["1_100336", "1_1,2"]})]})},
          {"a parent stop that names a route",
           quote(do: %{parent_stops: [stop(%{id: "1_station"})]})},
          {"a stop without a name", quote(do: %{stops: [stop(%{name: nil})]})}
        ] do
      test "raises for #{name}" do
        assert_raise AssertionError, fn -> StopRecords.build(fetch(unquote(overrides))) end
      end
    end
  end

  describe "decode/1" do
    test "accepts whatever build/1 accepts" do
      assert AlteredFetches.refused_by_decode(fetch(), %{
               build: &[StopRecords.build(&1).value],
               decode: &StopRecords.decode/1
             }) == []
    end

    test "returns the fetch a built record holds, the route as its identifier" do
      assert StopRecords.decode(StopRecords.build(fetch()).value) ==
               {:ok,
                %{
                  id: "1_100336",
                  request_id: @request_id,
                  fetched_at: ~U[2026-10-05 01:59:49Z],
                  stops: [@first_stop, @second_stop],
                  parent_stops: [@parent_stop]
                }}
    end

    test "leaves out a field this module does not document" do
      value =
        alter(StopRecords.build(fetch()).value, ["data", "stops", Access.at(0)], fn stop ->
          Map.put(stop, "extra", true)
        end)

      assert {:ok, %{stops: [stop, _second]}} = StopRecords.decode(value)
      refute is_map_key(stop, "extra")
    end

    for {name, path, change} <- [
          {"an empty route", quote(do: ["data", "routeId"]), quote(do: fn _ -> "" end)},
          {"a request identifier that is not a UUID version 7", quote(do: ["data", "requestId"]),
           quote(do: fn _ -> "r1" end)},
          {"a fetch time that is not a time", quote(do: ["data", "fetchedAt"]),
           quote(do: fn _ -> "yesterday" end)},
          {"a stop without a name", quote(do: ["data", "stops", Access.at(0)]),
           quote(do: &Map.delete(&1, "name"))},
          {"a stop with an empty identifier", quote(do: ["data", "stops", Access.at(0), "id"]),
           quote(do: fn _ -> "" end)},
          {"a parent stop whose latitude is not a number",
           quote(do: ["data", "parentStops", Access.at(0), "lat"]),
           quote(do: fn _ -> "north" end)},
          {"a stop listed twice", quote(do: ["data", "stops"]),
           quote(do: fn [stop | _] = stops -> [stop | stops] end)},
          {"a parent stop that is also a stop", quote(do: ["data", "parentStops"]),
           quote(do: fn parent_stops -> [@first_stop | parent_stops] end)},
          {"a stop that does not name the route",
           quote(do: ["data", "stops", Access.at(0), "routeIds"]),
           quote(do: fn _ -> ["1_100337"] end)},
          {"a parent stop that names a route",
           quote(do: ["data", "parentStops", Access.at(0), "routeIds"]),
           quote(do: fn _ -> ["1_100336"] end)}
        ] do
      test "rejects #{name}" do
        value = alter(StopRecords.build(fetch()).value, unquote(path), unquote(change))

        assert StopRecords.decode(value) == {:error, :schema_mismatch}
      end
    end

    test "names the record of the route's paths as another type" do
      assert StopRecords.decode(route_path_value()) == {:error, :unsupported_type}

      assert RoutePathRecords.decode(StopRecords.build(fetch()).value) ==
               {:error, :unsupported_type}
    end

    test "rejects a value that is not JSON" do
      assert StopRecords.decode("{") == {:error, :invalid_json}
    end
  end
end
