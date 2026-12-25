defmodule Gobusgo.OneBusAway.ArrivalTranslationTest do
  # Verifies the translation of a parsed fetch as a pure function: the
  # arrivals are those the requester's parser reads from a live
  # `arrivals-and-departures-for-stop` response, and the published form is
  # written out by hand.
  use ExUnit.Case, async: true

  alias Gobusgo.OneBusAway.Arrivals
  alias Gobusgo.OneBusAway.ArrivalTranslation
  alias Gobusgo.OneBusAway.Situations

  @fixture_path Path.expand(
                  "../../fixtures/one_bus_away/arrivals_and_departures_for_stop.json",
                  __DIR__
                )
  @fetched_at ~U[2026-10-07 02:19:53Z]
  @situations_path Path.expand("../../fixtures/one_bus_away/situations.json", __DIR__)
  @request_id "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10"

  defp parsed do
    data = @fixture_path |> File.read!() |> JSON.decode!() |> Map.fetch!("data")
    {:ok, arrivals} = Arrivals.parse(data, "95_7")

    %{
      stop_id: "95_7",
      destination:
        "raw/oba/arrivals-and-departures-for-stop/dt=2026-10-07/stop=95_7/file.json.gz",
      fetched_at: @fetched_at,
      data_sha256: String.duplicate("ab", 32),
      request_id: @request_id,
      arrivals: arrivals,
      situations: [],
      situation_rejected_count: 0
    }
  end

  defp translated(trip_id) do
    %{arrivals: arrivals} = ArrivalTranslation.record_fetch(parsed())
    Enum.find(arrivals, &(&1.trip_id == trip_id))
  end

  describe "alert_fetch/1" do
    test "gives the stop the situations of the response as alerts, in the response's order" do
      %{situations: situations} =
        @situations_path |> File.read!() |> JSON.decode!() |> Situations.parse()

      fetch = ArrivalTranslation.alert_fetch(%{parsed() | situations: situations})

      assert Map.delete(fetch, :alerts) == %{
               scope: :stop,
               id: "95_7",
               source: "/gobusgo/processor/oba/arrivals-and-departures-for-stop",
               request_id: @request_id,
               fetched_at: @fetched_at
             }

      assert Enum.map(fetch.alerts, & &1.id) == Enum.map(situations, & &1.id)
    end
  end

  describe "record_fetch/1" do
    test "names the stop, the processor, and the fetch, and nothing of the stored response" do
      fetch = ArrivalTranslation.record_fetch(parsed())

      assert Map.delete(fetch, :arrivals) == %{
               stop_id: "95_7",
               source: "/gobusgo/processor/oba/arrivals-and-departures-for-stop",
               request_id: @request_id,
               fetched_at: @fetched_at
             }
    end

    test "keeps the arrivals in the response's order" do
      %{arrivals: arrivals} = ArrivalTranslation.record_fetch(parsed())

      assert Enum.map(arrivals, & &1.trip_id) ==
               ["95_74310062611", "95_37510062616", "95_73510062616", "95_47310062611"]
    end

    test "holds the published fields of an arrival whose vehicle is on its trip" do
      assert translated("95_47310062611") == %{
               trip_id: "95_47310062611",
               service_day_start_ms: 1_791_270_000_000,
               stop_sequence: 1,
               route_id: "95_47",
               route_short_name: "Bremerton - Seattle",
               route_long_name: "Bremerton - Seattle",
               trip_headsign: "Seattle",
               arrival_enabled: true,
               scheduled_arrival_time_ms: 1_791_340_800_000,
               scheduled_departure_time_ms: 1_791_340_800_000,
               predicted_arrival_time_ms: 1_791_340_620_000,
               predicted_departure_time_ms: nil,
               vehicle_id: "95_74",
               vehicle_schedule_deviation_seconds: -180
             }
    end

    test "gives no deviation for an arrival that names no vehicle" do
      source = Enum.find(parsed().arrivals, &(&1.trip_id == "95_73510062616"))
      assert %{vehicle_id: nil, vehicle_schedule_deviation_seconds: 0} = source

      assert %{vehicle_id: nil, vehicle_schedule_deviation_seconds: nil} =
               translated("95_73510062616")
    end
  end
end
