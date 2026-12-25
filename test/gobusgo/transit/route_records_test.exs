defmodule Gobusgo.Transit.RouteRecordsTest do
  # Verifies the published form of an agency's routes as a pure function of
  # a fetch: the record is built from routes written out here, its
  # CloudEvent is compared whole, and decode/1 is driven with built values
  # altered one rule at a time.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Test.AlteredFetches
  alias Gobusgo.Transit.RouteRecords

  @request_id "0199c4a2-7e1b-7a3f-9d20-000000000001"
  @source "/gobusgo/processor/test/routes"

  defp route(overrides) do
    Map.merge(
      %{
        id: "40_100479",
        agency_id: "40",
        short_name: "1 Line",
        long_name: "Lynnwood - Federal Way",
        color: "28813F"
      },
      overrides
    )
  end

  defp fetch(overrides \\ %{}) do
    Map.merge(
      %{
        agency_id: "40",
        source: @source,
        fetched_at: ~U[2026-10-05 01:17:31Z],
        request_id: @request_id,
        routes: [
          route(%{}),
          route(%{id: "40_100232", short_name: "522", long_name: nil})
        ]
      },
      overrides
    )
  end

  defp alter(value, path, change) do
    value |> JSON.decode!() |> update_in(path, change) |> Gobusgo.CanonicalJson.encode()
  end

  describe "build/1" do
    test "goes to the route state topic under the agency's key" do
      assert Map.take(RouteRecords.build(fetch()), [:topic, :key, :headers]) == %{
               topic: "transit.routes.state",
               key: "routes/40",
               headers: [{"content-type", "application/cloudevents+json"}]
             }
    end

    test "holds the agency's routes in identifier order as one CloudEvent" do
      assert JSON.decode!(RouteRecords.build(fetch()).value) == %{
               "specversion" => "1.0",
               "id" => @request_id <> "/routes/40",
               "source" => @source,
               "type" => "gobusgo.agency.routes.processed.v2",
               "time" => "2026-10-05T01:17:31Z",
               "subject" => "40",
               "datacontenttype" => "application/json",
               "partitionkey" => "routes/40",
               "data" => %{
                 "agencyId" => "40",
                 "fetchedAt" => "2026-10-05T01:17:31Z",
                 "requestId" => @request_id,
                 "routes" => [
                   %{
                     "id" => "40_100232",
                     "agencyId" => "40",
                     "shortName" => "522",
                     "longName" => nil,
                     "color" => "28813F"
                   },
                   %{
                     "id" => "40_100479",
                     "agencyId" => "40",
                     "shortName" => "1 Line",
                     "longName" => "Lynnwood - Federal Way",
                     "color" => "28813F"
                   }
                 ]
               }
             }
    end

    test "builds the same bytes for the same fetch" do
      assert RouteRecords.build(fetch()) == RouteRecords.build(fetch())
    end

    test "builds a record without routes for an agency that has none" do
      assert %{"routes" => []} =
               JSON.decode!(RouteRecords.build(fetch(%{routes: []})).value)["data"]
    end

    for {name, overrides} <- [
          {"a request identifier that is not a UUID version 7", quote(do: %{request_id: "r1"})},
          {"an empty agency identifier", quote(do: %{agency_id: ""})},
          {"a repeated route identifier", quote(do: %{routes: [route(%{}), route(%{})]})},
          {"an agency identifier with a comma", quote(do: %{agency_id: "40,1"})},
          {"an empty route identifier", quote(do: %{routes: [route(%{id: ""})]})},
          {"a route identifier with a comma", quote(do: %{routes: [route(%{id: "40_1,2"})]})},
          {"a route identifier longer than a filter value",
           quote(do: %{routes: [route(%{id: String.duplicate("4", 129)})]})},
          {"an empty agency on a route", quote(do: %{routes: [route(%{agency_id: ""})]})},
          {"a color that is not six hexadecimal digits",
           quote(do: %{routes: [route(%{color: "#28813F"})]})},
          {"a short name that is not a string", quote(do: %{routes: [route(%{short_name: 5})]})}
        ] do
      test "raises for #{name}" do
        assert_raise AssertionError, fn -> RouteRecords.build(fetch(unquote(overrides))) end
      end
    end
  end

  describe "decode/1" do
    test "accepts whatever build/1 accepts" do
      assert AlteredFetches.refused_by_decode(fetch(), %{
               build: &[RouteRecords.build(&1).value],
               decode: &RouteRecords.decode/1
             }) == []
    end

    test "returns the fetch a built record holds, the agency as its identifier" do
      assert {:ok, decoded} = RouteRecords.decode(RouteRecords.build(fetch()).value)

      assert %{
               id: "40",
               request_id: @request_id,
               fetched_at: ~U[2026-10-05 01:17:31Z],
               route_ids: ["40_100232", "40_100479"]
             } = decoded

      assert decoded.routes["40_100232"] == %{
               "id" => "40_100232",
               "agencyId" => "40",
               "shortName" => "522",
               "longName" => nil,
               "color" => "28813F"
             }
    end

    test "leaves out a route field this module does not document" do
      value =
        alter(RouteRecords.build(fetch()).value, ["data", "routes", Access.at(0)], fn route ->
          Map.put(route, "extra", true)
        end)

      assert {:ok, %{routes: %{"40_100232" => route}}} = RouteRecords.decode(value)
      refute is_map_key(route, "extra")
    end

    for {name, path, change} <- [
          {"an empty agency", quote(do: ["data", "agencyId"]), quote(do: fn _ -> "" end)},
          {"a request identifier that is not a UUID version 7", quote(do: ["data", "requestId"]),
           quote(do: fn _ -> "r1" end)},
          {"a fetch time that is not a time", quote(do: ["data", "fetchedAt"]),
           quote(do: fn _ -> "yesterday" end)},
          {"a route without a color", quote(do: ["data", "routes", Access.at(0)]),
           quote(do: &Map.delete(&1, "color"))},
          {"a repeated route", quote(do: ["data", "routes"]),
           quote(do: fn [route | _rest] -> [route, route] end)},
          {"a route identifier with a comma", quote(do: ["data", "routes", Access.at(0), "id"]),
           quote(do: fn _ -> "40_1,2" end)},
          {"a color that is not six hexadecimal digits",
           quote(do: ["data", "routes", Access.at(0), "color"]), quote(do: fn _ -> "green" end)}
        ] do
      test "rejects #{name}" do
        value = alter(RouteRecords.build(fetch()).value, unquote(path), unquote(change))

        assert RouteRecords.decode(value) == {:error, :schema_mismatch}
      end
    end

    test "names an event of another type" do
      value = alter(RouteRecords.build(fetch()).value, ["type"], fn _ -> "gobusgo.other.v1" end)

      assert RouteRecords.decode(value) == {:error, :unsupported_type}
    end

    test "rejects a value that is not JSON" do
      assert RouteRecords.decode("{") == {:error, :invalid_json}
    end
  end
end
