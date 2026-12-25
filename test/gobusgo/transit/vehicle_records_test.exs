defmodule Gobusgo.Transit.VehicleRecordsTest do
  # Verifies the published form of one agency's vehicle fetch as a pure
  # function of its input: expected keys and events are written out by hand
  # and compared with the decoded records, for a vehicle that supplies every
  # field and for one that supplies only its identifier.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Test.AlteredFetches
  alias Gobusgo.Transit.VehicleRecords

  @request_id "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10"
  @topic "transit.vehicles.state"
  @source "/gobusgo/processor/test/vehicles"
  @headers [{"content-type", "application/cloudevents+json"}]

  defp reported(id) do
    %{
      id: id,
      active_trip_id: "1_15436438",
      route_id: "1_100214",
      route_short_name: "44",
      route_long_name: "Ballard - Montlake",
      trip_headsign: "University District",
      position: %{lat: 47.66, lon: -122.34},
      heading_degrees: 248,
      last_known_location: %{lat: 47.65, lon: -122.33},
      last_location_update_time_ms: 1_289_590_005_000,
      predicted: true,
      schedule_deviation_seconds: -95,
      next_stop_id: "1_29247",
      next_stop_time_offset_seconds: 140,
      service_day_start_ms: 1_289_548_800_000
    }
  end

  defp bare(id) do
    %{
      id: id,
      active_trip_id: nil,
      route_id: nil,
      route_short_name: nil,
      route_long_name: nil,
      trip_headsign: nil,
      position: nil,
      heading_degrees: nil,
      last_known_location: nil,
      last_location_update_time_ms: nil,
      predicted: nil,
      schedule_deviation_seconds: nil,
      next_stop_id: nil,
      next_stop_time_offset_seconds: nil,
      service_day_start_ms: nil
    }
  end

  defp fetch(vehicles) do
    %{
      agency_id: "1",
      source: @source,
      fetched_at: ~U[2026-10-02 03:15:00Z],
      request_id: @request_id,
      vehicles: vehicles
    }
  end

  defp rewritten(record, change) do
    record.value |> JSON.decode!() |> change.() |> JSON.encode!()
  end

  describe "build/1 vehicle records" do
    test "holds one record per vehicle, in identifier order, keyed by agency and vehicle" do
      %{vehicles: records} = VehicleRecords.build(fetch([bare("1_4207"), bare("1_1001")]))

      assert Enum.map(records, &Map.take(&1, [:topic, :key, :headers])) == [
               %{topic: @topic, key: "vehicle/1/1_1001", headers: @headers},
               %{topic: @topic, key: "vehicle/1/1_4207", headers: @headers}
             ]
    end

    test "carries every supplied field, the agency, and the fetch as a CloudEvent" do
      %{vehicles: [record]} = VehicleRecords.build(fetch([reported("1_4207")]))

      assert JSON.decode!(record.value) == %{
               "specversion" => "1.0",
               "id" => "#{@request_id}/vehicle/1/1_4207",
               "source" => @source,
               "type" => "gobusgo.vehicle.processed.v2",
               "time" => "2026-10-02T03:15:00Z",
               "subject" => "1_4207",
               "datacontenttype" => "application/json",
               "partitionkey" => "vehicle/1/1_4207",
               "data" => %{
                 "vehicle" => %{
                   "id" => "1_4207",
                   "agencyId" => "1",
                   "activeTripId" => "1_15436438",
                   "routeId" => "1_100214",
                   "routeShortName" => "44",
                   "routeLongName" => "Ballard - Montlake",
                   "tripHeadsign" => "University District",
                   "position" => %{"lat" => 47.66, "lon" => -122.34},
                   "headingDegrees" => 248,
                   "lastKnownLocation" => %{"lat" => 47.65, "lon" => -122.33},
                   "lastLocationUpdateTimeMs" => 1_289_590_005_000,
                   "predicted" => true,
                   "scheduleDeviationSeconds" => -95,
                   "nextStopId" => "1_29247",
                   "nextStopTimeOffsetSeconds" => 140,
                   "serviceDayStartMs" => 1_289_548_800_000
                 },
                 "fetchedAt" => "2026-10-02T03:15:00Z",
                 "requestId" => @request_id
               }
             }
    end

    test "carries a field the source did not supply as null" do
      %{vehicles: [record]} = VehicleRecords.build(fetch([bare("1_4207")]))

      assert JSON.decode!(record.value)["data"]["vehicle"] == %{
               "id" => "1_4207",
               "agencyId" => "1",
               "activeTripId" => nil,
               "routeId" => nil,
               "routeShortName" => nil,
               "routeLongName" => nil,
               "tripHeadsign" => nil,
               "position" => nil,
               "headingDegrees" => nil,
               "lastKnownLocation" => nil,
               "lastLocationUpdateTimeMs" => nil,
               "predicted" => nil,
               "scheduleDeviationSeconds" => nil,
               "nextStopId" => nil,
               "nextStopTimeOffsetSeconds" => nil,
               "serviceDayStartMs" => nil
             }
    end

    test "keeps a zero location update time apart from one that was not supplied" do
      vehicle = %{bare("1_4207") | last_location_update_time_ms: 0}
      %{vehicles: [record]} = VehicleRecords.build(fetch([vehicle]))

      assert JSON.decode!(record.value)["data"]["vehicle"]["lastLocationUpdateTimeMs"] === 0
    end

    test "is empty for a fetch without vehicles" do
      assert %{vehicles: []} = VehicleRecords.build(fetch([]))
    end
  end

  describe "build/1 manifest record" do
    test "names the agency and every vehicle of the fetch, sorted, under the agency's key" do
      %{manifest: record} = VehicleRecords.build(fetch([bare("1_4207"), bare("1_1001")]))

      assert Map.take(record, [:topic, :key, :headers]) ==
               %{topic: @topic, key: "manifest/1", headers: @headers}

      assert JSON.decode!(record.value) == %{
               "specversion" => "1.0",
               "id" => "#{@request_id}/manifest/1",
               "source" => @source,
               "type" => "gobusgo.vehicle.fetch.completed.v2",
               "time" => "2026-10-02T03:15:00Z",
               "subject" => "1",
               "datacontenttype" => "application/json",
               "partitionkey" => "manifest/1",
               "data" => %{
                 "agencyId" => "1",
                 "vehicleIds" => ["1_1001", "1_4207"],
                 "fetchedAt" => "2026-10-02T03:15:00Z",
                 "requestId" => @request_id
               }
             }
    end
  end

  describe "build/1 determinism" do
    test "yields the same bytes whatever the order of the vehicles" do
      vehicles = [reported("1_4207"), bare("1_1001")]

      assert VehicleRecords.build(fetch(vehicles)) ==
               VehicleRecords.build(fetch(Enum.reverse(vehicles)))
    end
  end

  describe "build/1 assertions" do
    test "raises for a request identifier that is not a UUID version 7" do
      assert_raise AssertionError, ~r/request identifier/, fn ->
        VehicleRecords.build(%{fetch([]) | request_id: "request"})
      end
    end

    test "raises for an empty agency identifier" do
      assert_raise AssertionError, ~r/agency identifier/, fn ->
        VehicleRecords.build(%{fetch([]) | agency_id: ""})
      end
    end

    test "raises for an agency identifier with a comma" do
      assert_raise AssertionError, ~r/agency identifier/, fn ->
        VehicleRecords.build(%{fetch([]) | agency_id: "1,40"})
      end
    end

    test "raises for a vehicle whose route holds a comma" do
      assert_raise AssertionError, ~r/route/, fn ->
        VehicleRecords.build(fetch([%{reported("1_4207") | route_id: "1_1,2"}]))
      end
    end

    test "raises for a vehicle listed twice" do
      assert_raise AssertionError, ~r/unique/, fn ->
        VehicleRecords.build(fetch([bare("1_4207"), bare("1_4207")]))
      end
    end
  end

  describe "decode/1" do
    test "returns the vehicle, its agency, and its fetch for a vehicle record" do
      %{vehicles: [record]} = VehicleRecords.build(fetch([reported("1_4207")]))

      assert VehicleRecords.decode(record.value) ==
               {:ok,
                {:vehicle,
                 %{
                   request_id: @request_id,
                   fetched_at: ~U[2026-10-02 03:15:00Z],
                   agency_id: "1",
                   vehicle: %{
                     "id" => "1_4207",
                     "agencyId" => "1",
                     "activeTripId" => "1_15436438",
                     "routeId" => "1_100214",
                     "routeShortName" => "44",
                     "routeLongName" => "Ballard - Montlake",
                     "tripHeadsign" => "University District",
                     "position" => %{"lat" => 47.66, "lon" => -122.34},
                     "headingDegrees" => 248,
                     "lastKnownLocation" => %{"lat" => 47.65, "lon" => -122.33},
                     "lastLocationUpdateTimeMs" => 1_289_590_005_000,
                     "predicted" => true,
                     "scheduleDeviationSeconds" => -95,
                     "nextStopId" => "1_29247",
                     "nextStopTimeOffsetSeconds" => 140,
                     "serviceDayStartMs" => 1_289_548_800_000
                   }
                 }}}
    end

    test "returns null for every field a vehicle record did not supply" do
      %{vehicles: [record]} = VehicleRecords.build(fetch([bare("1_4207")]))

      assert {:ok, {:vehicle, %{vehicle: vehicle}}} = VehicleRecords.decode(record.value)
      assert vehicle["position"] == nil
      assert vehicle["lastKnownLocation"] == nil
      assert vehicle["lastLocationUpdateTimeMs"] == nil
      assert vehicle["predicted"] == nil
    end

    for field <- ~w(id agencyId activeTripId routeId routeShortName routeLongName tripHeadsign
                    position headingDegrees lastKnownLocation lastLocationUpdateTimeMs predicted
                    scheduleDeviationSeconds nextStopId nextStopTimeOffsetSeconds
                    serviceDayStartMs) do
      test "returns schema_mismatch for a vehicle without its #{field} key" do
        %{vehicles: [record]} = VehicleRecords.build(fetch([reported("1_4207")]))

        value =
          rewritten(record, fn event ->
            update_in(event, ["data", "vehicle"], &Map.delete(&1, unquote(field)))
          end)

        assert VehicleRecords.decode(value) == {:error, :schema_mismatch}
      end
    end

    test "accepts whatever build/1 accepts" do
      build = fn fetch ->
        %{vehicles: vehicles, manifest: manifest} = VehicleRecords.build(fetch)
        Enum.map([manifest | vehicles], & &1.value)
      end

      assert AlteredFetches.refused_by_decode(fetch([reported("1_4207")]), %{
               build: build,
               decode: &VehicleRecords.decode/1
             }) == []
    end

    for degrees <- [0, 359] do
      test "returns a heading of #{degrees} degrees" do
        vehicle = %{reported("1_4207") | heading_degrees: unquote(degrees)}
        %{vehicles: [record]} = VehicleRecords.build(fetch([vehicle]))

        assert {:ok, {:vehicle, %{vehicle: %{"headingDegrees" => unquote(degrees)}}}} =
                 VehicleRecords.decode(record.value)
      end
    end

    test "returns the membership and the provenance of a manifest record" do
      %{manifest: record} = VehicleRecords.build(fetch([bare("1_4207"), bare("1_1001")]))

      assert VehicleRecords.decode(record.value) ==
               {:ok,
                {:manifest,
                 %{
                   request_id: @request_id,
                   fetched_at: ~U[2026-10-02 03:15:00Z],
                   agency_id: "1",
                   vehicle_ids: ["1_1001", "1_4207"]
                 }}}
    end

    test "drops vehicle and position fields it does not know" do
      %{vehicles: [record]} = VehicleRecords.build(fetch([reported("1_4207")]))

      value =
        rewritten(record, fn event ->
          event
          |> put_in(["data", "vehicle", "occupancyStatus"], "FULL")
          |> put_in(["data", "vehicle", "position", "altitude"], 12.5)
        end)

      assert {:ok, {:vehicle, %{vehicle: vehicle}}} = VehicleRecords.decode(value)
      refute is_map_key(vehicle, "occupancyStatus")
      assert vehicle["position"] == %{"lat" => 47.66, "lon" => -122.34}
    end

    test "returns invalid_json for a value that is not JSON" do
      assert VehicleRecords.decode("{not json") == {:error, :invalid_json}
    end

    test "returns unsupported_type for an event of another type" do
      %{manifest: record} = VehicleRecords.build(fetch([]))
      value = rewritten(record, &Map.put(&1, "type", "gobusgo.vehicle.fetch.completed.v1"))

      assert VehicleRecords.decode(value) == {:error, :unsupported_type}
    end

    for {description, change} <- [
          {"a value that is not a CloudEvent", quote(do: &Map.delete(&1, "specversion"))},
          {"a vehicle with an empty identifier",
           quote(do: &put_in(&1, ["data", "vehicle", "id"], ""))},
          {"a vehicle with an empty agency identifier",
           quote(do: &put_in(&1, ["data", "vehicle", "agencyId"], ""))},
          {"a vehicle whose route holds a comma",
           quote(do: &put_in(&1, ["data", "vehicle", "routeId"], "1_1,2"))},
          {"a position without a longitude",
           quote(do: &put_in(&1, ["data", "vehicle", "position"], %{"lat" => 47.5}))},
          {"a latitude that is not a number",
           quote(do: &put_in(&1, ["data", "vehicle", "position", "lat"], "north"))},
          {"a location update time that is not an integer",
           quote(do: &put_in(&1, ["data", "vehicle", "lastLocationUpdateTimeMs"], 1.5))},
          {"a negative location update time",
           quote(do: &put_in(&1, ["data", "vehicle", "lastLocationUpdateTimeMs"], -1))},
          {"a heading that is not an integer",
           quote(do: &put_in(&1, ["data", "vehicle", "headingDegrees"], 90.5))},
          {"a heading of a full turn",
           quote(do: &put_in(&1, ["data", "vehicle", "headingDegrees"], 360))},
          {"a negative heading",
           quote(do: &put_in(&1, ["data", "vehicle", "headingDegrees"], -1))},
          {"a schedule deviation that is not an integer",
           quote(do: &put_in(&1, ["data", "vehicle", "scheduleDeviationSeconds"], 12.5))},
          {"a next stop that is not a string",
           quote(do: &put_in(&1, ["data", "vehicle", "nextStopId"], 29_247))},
          {"an empty next stop", quote(do: &put_in(&1, ["data", "vehicle", "nextStopId"], ""))},
          {"a service day start that is not an integer",
           quote(do: &put_in(&1, ["data", "vehicle", "serviceDayStartMs"], 1.5))},
          {"a negative service day start",
           quote(do: &put_in(&1, ["data", "vehicle", "serviceDayStartMs"], -1))},
          {"a next stop time offset that is not an integer",
           quote(do: &put_in(&1, ["data", "vehicle", "nextStopTimeOffsetSeconds"], "soon"))},
          {"a predicted flag that is not a boolean",
           quote(do: &put_in(&1, ["data", "vehicle", "predicted"], "yes"))},
          {"a fetch time that is not a time",
           quote(do: &put_in(&1, ["data", "fetchedAt"], "yesterday"))},
          {"a request identifier that is not a UUID version 7",
           quote(do: &put_in(&1, ["data", "requestId"], "request"))}
        ] do
      test "returns schema_mismatch for #{description}" do
        %{vehicles: [record]} = VehicleRecords.build(fetch([reported("1_4207")]))

        assert VehicleRecords.decode(rewritten(record, unquote(change))) ==
                 {:error, :schema_mismatch}
      end
    end

    for {description, change} <- [
          {"vehicle identifiers that are not strings",
           quote(do: &put_in(&1, ["data", "vehicleIds"], [1]))},
          {"an empty agency identifier", quote(do: &put_in(&1, ["data", "agencyId"], ""))},
          {"an agency identifier with a comma",
           quote(do: &put_in(&1, ["data", "agencyId"], "1,40"))}
        ] do
      test "returns schema_mismatch for a manifest with #{description}" do
        %{manifest: record} = VehicleRecords.build(fetch([bare("1_4207")]))

        assert VehicleRecords.decode(rewritten(record, unquote(change))) ==
                 {:error, :schema_mismatch}
      end
    end
  end

  describe "tombstones/1" do
    test "returns one empty-valued record per vehicle, under the vehicle's key" do
      assert VehicleRecords.tombstones(%{agency_id: "40", vehicle_ids: ["40_b", "40_a"]}) == [
               %{
                 topic: "transit.vehicles.state",
                 key: "vehicle/40/40_b",
                 value: "",
                 headers: []
               },
               %{
                 topic: "transit.vehicles.state",
                 key: "vehicle/40/40_a",
                 value: "",
                 headers: []
               }
             ]
    end

    test "returns no record for no vehicle" do
      assert VehicleRecords.tombstones(%{agency_id: "40", vehicle_ids: []}) == []
    end

    test "raises for an empty vehicle identifier" do
      assert_raise Gobusgo.Assert.AssertionError, fn ->
        VehicleRecords.tombstones(%{agency_id: "40", vehicle_ids: [""]})
      end
    end
  end
end
