defmodule Gobusgo.Transit.RouteScheduleRecordsTest do
  # Verifies the published form of a route schedule as a pure function of a
  # fetch: the record is built from the fetch Gobusgo.Test.ScheduleFetch
  # writes out, and decode/1 is driven with the record build/1 produces, then
  # altered one rule at a time.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.CloudEvent
  alias Gobusgo.Test.ScheduleFetch
  alias Gobusgo.Transit.CompactSchedule
  alias Gobusgo.Transit.RouteScheduleRecords

  @request_id "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10"
  @fetched_at ~U[2026-11-06 23:15:00Z]

  defp value, do: RouteScheduleRecords.build(ScheduleFetch.fetch()).value

  defp alter_data(value, key, new) do
    event = JSON.decode!(value)
    Gobusgo.CanonicalJson.encode(put_in(event, ["data", key], new))
  end

  describe "build/1" do
    test "goes to the schedule state topic under the route and the service date" do
      assert %{topic: "transit.schedules.state", key: "schedules/19_41/2026-11-07"} =
               RouteScheduleRecords.build(ScheduleFetch.fetch())
    end

    test "yields the same bytes for a repeated build" do
      assert RouteScheduleRecords.build(ScheduleFetch.fetch()) ==
               RouteScheduleRecords.build(ScheduleFetch.fetch())
    end

    test "holds the route's stops once and each trip's stops as indexes" do
      {:ok, %{data: data}} = CloudEvent.decode(value())
      [first_trip | _trips] = data["trips"]
      [first_stop_time | _stop_times] = hd(ScheduleFetch.fetch().trips).stop_times

      assert Enum.at(data["stopIds"], hd(first_trip["stopIndexes"])) == first_stop_time.stop_id
    end

    test "holds a fetch as one CloudEvent with the documented fields" do
      stop_time = %{
        stop_id: "19_1",
        arrival_s: 88_380,
        departure_s: 88_390,
        arrival_enabled: false,
        departure_enabled: true
      }

      trip = %{id: "19_t", route_id: "19_42", headsign: nil, stop_times: [stop_time]}
      %{value: value} = RouteScheduleRecords.build(ScheduleFetch.fetch(%{trips: [trip]}))

      assert JSON.decode!(value) == %{
               "specversion" => "1.0",
               "id" => "#{@request_id}/schedules/19_41/2026-11-07",
               "source" => "/gobusgo/processor/test/schedules",
               "type" => "gobusgo.route.schedule.processed.v2",
               "time" => "2026-11-06T23:15:00Z",
               "subject" => "19_41",
               "partitionkey" => "schedules/19_41/2026-11-07",
               "datacontenttype" => "application/json",
               "data" => %{
                 "routeId" => "19_41",
                 "serviceDate" => "2026-11-07",
                 "serviceDayStartMs" => 1_794_038_400_000,
                 "stopIds" => ["19_1"],
                 "trips" => [
                   %{
                     "id" => "19_t",
                     "routeId" => "19_42",
                     "headsign" => nil,
                     "stopIndexes" => [0],
                     "arrivalS" => [88_380],
                     "departureS" => [88_390],
                     "arrivalEnabled" => [false],
                     "departureEnabled" => [true]
                   }
                 ],
                 "fetchedAt" => "2026-11-06T23:15:00Z",
                 "requestId" => @request_id
               }
             }
    end

    for {name, overrides} <- [
          {"an empty route identifier", %{route_id: ""}},
          {"a request identifier that is not a UUID version 7", %{request_id: "request"}}
        ] do
      test "refuses #{name}" do
        fetch = ScheduleFetch.fetch(unquote(Macro.escape(overrides)))

        assert_raise AssertionError, fn -> RouteScheduleRecords.build(fetch) end
      end
    end
  end

  describe "decode/1" do
    test "returns the fetch with its schedule packed" do
      assert {:ok,
              %{
                id: "19_41",
                service_date: ~D[2026-11-07],
                request_id: @request_id,
                fetched_at: @fetched_at,
                schedule: %{
                  route_id: "19_41",
                  service_day_start_ms: 1_794_038_400_000,
                  stop_time_count: 64
                }
              }} = RouteScheduleRecords.decode(value())
    end

    test "gives back the stop times the fetch holds" do
      {:ok, %{schedule: compact}} = RouteScheduleRecords.decode(value())

      assert Enum.map(compact.trips, &CompactSchedule.stop_times(compact, &1)) ==
               Enum.map(ScheduleFetch.fetch().trips, & &1.stop_times)
    end

    test "returns unsupported type for an event of another type" do
      value =
        CloudEvent.record("transit.schedules.state", %{
          id: "other",
          source: "/other",
          type: CloudEvent.type(%{name: "other.thing", version: 1}),
          time: @fetched_at,
          subject: "19_41",
          partition_key: "other",
          data: %{}
        }).value

      assert RouteScheduleRecords.decode(value) == {:error, :unsupported_type}
    end

    for {name, key, new} <- [
          {"a service date that is not a date", "serviceDate", "tomorrow"},
          {"an empty route identifier", "routeId", ""},
          {"a request identifier that is not a UUID version 7", "requestId", "request"},
          {"a service day start that is not a whole number", "serviceDayStartMs", 1.5},
          {"trips that are not a list", "trips", "none"}
        ] do
      test "returns a schema mismatch for #{name}" do
        assert RouteScheduleRecords.decode(alter_data(value(), unquote(key), unquote(new))) ==
                 {:error, :schema_mismatch}
      end
    end

    test "returns a schema mismatch for a trip that names a stop the route does not have" do
      assert RouteScheduleRecords.decode(alter_data(value(), "stopIds", [])) ==
               {:error, :schema_mismatch}
    end
  end
end
