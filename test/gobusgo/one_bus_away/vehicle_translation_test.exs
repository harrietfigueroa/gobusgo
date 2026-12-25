defmodule Gobusgo.OneBusAway.VehicleTranslationTest do
  # Verifies the translation of a parsed fetch as a pure function: the
  # vehicles are those the requester's parser reads from a fixture cut from a
  # stored `vehicles-for-agency` response of agency 40, and the published and
  # learned forms are written out by hand.
  use ExUnit.Case, async: true

  alias Gobusgo.OneBusAway.Situations
  alias Gobusgo.OneBusAway.Vehicles
  alias Gobusgo.OneBusAway.VehicleTranslation

  @fixture_path Path.expand("../../fixtures/one_bus_away/vehicles_for_agency.json", __DIR__)
  @situations_path Path.expand("../../fixtures/one_bus_away/situations.json", __DIR__)
  @fetched_at ~U[2026-10-02 23:25:10Z]
  @request_id "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10"

  defp parsed do
    data = @fixture_path |> File.read!() |> JSON.decode!() |> Map.fetch!("data")
    {:ok, vehicles} = Vehicles.parse(data)

    %{
      agency_id: "40",
      destination: "raw/oba/vehicles-for-agency/dt=2026-10-02/agency=40/file.json.gz",
      fetched_at: @fetched_at,
      data_sha256: String.duplicate("ab", 32),
      request_id: @request_id,
      vehicles: vehicles,
      situations: [],
      situation_rejected_count: 0
    }
  end

  defp record_vehicle(overrides) do
    parsed = parsed()
    vehicle = Map.merge(hd(parsed.vehicles), overrides)
    %{vehicles: [translated]} = VehicleTranslation.record_fetch(%{parsed | vehicles: [vehicle]})
    translated
  end

  describe "alert_fetch/1" do
    test "gives the agency the situations of the response as alerts, in the response's order" do
      %{situations: situations} =
        @situations_path |> File.read!() |> JSON.decode!() |> Situations.parse()

      fetch = VehicleTranslation.alert_fetch(%{parsed() | situations: situations})

      assert Map.delete(fetch, :alerts) == %{
               scope: :agency,
               id: "40",
               source: "/gobusgo/processor/oba/vehicles-for-agency",
               request_id: @request_id,
               fetched_at: @fetched_at
             }

      assert Enum.map(fetch.alerts, & &1.id) == Enum.map(situations, & &1.id)
    end
  end

  describe "record_fetch/1" do
    test "names the agency, the processor, and the fetch, and nothing of the stored response" do
      fetch = VehicleTranslation.record_fetch(parsed())

      assert Map.delete(fetch, :vehicles) == %{
               agency_id: "40",
               source: "/gobusgo/processor/oba/vehicles-for-agency",
               request_id: @request_id,
               fetched_at: @fetched_at
             }
    end

    test "holds the published fields of a vehicle that serves a trip" do
      assert %{vehicles: [vehicle | _rest]} = VehicleTranslation.record_fetch(parsed())

      assert vehicle == %{
               id: "40_41605",
               active_trip_id: "40_1655020",
               route_id: "40_574",
               route_short_name: "574",
               route_long_name: "Lakewood - Federal Way",
               trip_headsign: "Federal Way Downtown Station",
               position: %{lat: 47.316389, lon: -122.304008},
               heading_degrees: 273,
               last_known_location: %{lat: 47.3177375793457, lon: -122.2967300415039},
               last_location_update_time_ms: 1_790_985_895_000,
               predicted: true,
               schedule_deviation_seconds: 666,
               next_stop_id: "3_2442",
               next_stop_time_offset_seconds: 378,
               service_day_start_ms: 1_790_924_400_000
             }
    end

    test "leaves what comes from a trip nil for a vehicle that serves none" do
      %{vehicles: vehicles} = VehicleTranslation.record_fetch(parsed())

      assert %{
               active_trip_id: nil,
               position: nil,
               heading_degrees: nil,
               predicted: nil,
               service_day_start_ms: nil,
               last_location_update_time_ms: 1_790_970_852_000
             } = Enum.find(vehicles, &(&1.id == "40_9636"))
    end

    test "keeps the report time 0 of a vehicle that has never reported a location" do
      assert record_vehicle(%{last_location_update_time_ms: 0}).last_location_update_time_ms === 0
    end

    test "takes the heading from the estimated position's orientation, never the last reported one" do
      vehicle = record_vehicle(%{orientation: 180, last_known_orientation: 90})

      assert vehicle.heading_degrees == 270
    end
  end

  describe "heading_degrees/1" do
    for {name, orientation, heading} <- [
          {"east", 0, 90},
          {"north", 90, 0},
          {"west", 180, 270},
          {"south", 270, 180},
          {"north-east as a fraction", 45.0, 45},
          {"a fraction of a degree short of east", 359.6, 90},
          {"a fraction of a degree west of north", 90.4, 0},
          {"an angle of a full turn or more", 450, 0},
          {"an angle below zero", -90, 180}
        ] do
      test "is #{heading} degrees clockwise from north for an orientation of #{name}" do
        assert VehicleTranslation.heading_degrees(unquote(orientation)) === unquote(heading)
      end
    end

    test "is absent for a vehicle with no orientation supplied" do
      assert VehicleTranslation.heading_degrees(nil) == nil
    end
  end

  describe "pace_fetch/1" do
    test "holds each vehicle's trip and last report" do
      assert %{agency_id: "40", vehicles: [reported, never_reported | _rest]} =
               VehicleTranslation.pace_fetch(parsed())

      assert reported == %{
               id: "40_41605",
               trip_id: "40_1655020",
               route_id: "40_574",
               service_day_start_ms: 1_790_924_400_000,
               reported_location: %{lat: 47.3177375793457, lon: -122.2967300415039},
               reported_at_ms: 1_790_985_895_000
             }

      assert %{reported_location: nil, reported_at_ms: 0} = never_reported
    end
  end
end
