defmodule Gobusgo.Transit.AlertRecordsTest do
  # Verifies the published form of one fetch of alerts as a pure function of
  # its input, for a fetch of an agency and one of a stop: the expected keys
  # and event are written out by hand and compared with the decoded record.
  # Then alters one rule at a time to check that the record is refused, and
  # checks that a decode under one scope passes over the other scope's
  # record, as the fetch view requires.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Test.AlteredFetches
  alias Gobusgo.Transit.AlertRecords

  @request_id "0199c4a2-7e1b-7a3f-9d20-000000000001"
  @fetched_at ~U[2026-10-15 16:10:00Z]
  @source "/gobusgo/processor/test/alerts"

  @odd_alerts [
    {"a blank summary", %{summary: " "}},
    {"a url that is not http or https", %{url: "ftp://example.test"}},
    {"a url without a host", %{url: "https://"}},
    {"an affect that names nothing",
     %{affects: [%{agency_id: nil, route_id: nil, stop_id: nil}]}},
    {"an affect whose agency is empty",
     %{affects: [%{agency_id: "", route_id: nil, stop_id: "1"}]}},
    {"an affect whose route holds a comma",
     %{affects: [%{agency_id: nil, route_id: "40_1,2", stop_id: nil}]}}
  ]

  defp route_wide_alert do
    %{
      id: "40_21008",
      summary: "Link shuttle buses replace 2 Line trains.",
      description: "Plan ahead.\nUse the 1 Line.",
      url: "https://example.test/disruptions",
      creation_time_ms: 1_792_080_593_599,
      active_windows: [%{from_ms: 1_792_231_200_000, to_ms: 1_792_402_200_000}],
      affects: [%{agency_id: "40", route_id: "40_2LINE", stop_id: nil}]
    }
  end

  # An alert whose every nullable field is null, at a stop of a route.
  defp bare_alert do
    %{
      id: "29_74873",
      summary: "Stop closed.",
      description: nil,
      url: nil,
      creation_time_ms: nil,
      active_windows: [%{from_ms: nil, to_ms: nil}],
      affects: [%{agency_id: nil, route_id: "40_532", stop_id: "1_67655"}]
    }
  end

  defp alerts, do: [route_wide_alert(), bare_alert()]

  defp agency_fetch(overrides \\ %{}) do
    Map.merge(
      %{
        scope: :agency,
        id: "40",
        source: @source,
        request_id: @request_id,
        fetched_at: @fetched_at,
        alerts: alerts()
      },
      overrides
    )
  end

  defp stop_fetch, do: agency_fetch(%{scope: :stop, id: "1_67655"})

  defp rewritten(record, change) do
    record.value |> JSON.decode!() |> change.() |> JSON.encode!()
  end

  describe "build/1" do
    test "holds every alert of an agency's fetch as one CloudEvent under the agency's key" do
      record = AlertRecords.build(agency_fetch())

      assert record.topic == "transit.alerts.state"
      assert record.key == "agency/40"

      assert JSON.decode!(record.value) == %{
               "specversion" => "1.0",
               "id" => "#{@request_id}/agency/40",
               "source" => @source,
               "type" => "gobusgo.agency.alerts.processed.v2",
               "time" => "2026-10-15T16:10:00Z",
               "subject" => "40",
               "datacontenttype" => "application/json",
               "partitionkey" => "agency/40",
               "data" => %{
                 "agencyId" => "40",
                 "alerts" => [
                   %{
                     "id" => "40_21008",
                     "summary" => "Link shuttle buses replace 2 Line trains.",
                     "description" => "Plan ahead.\nUse the 1 Line.",
                     "url" => "https://example.test/disruptions",
                     "creationTimeMs" => 1_792_080_593_599,
                     "activeWindows" => [
                       %{"fromMs" => 1_792_231_200_000, "toMs" => 1_792_402_200_000}
                     ],
                     "affects" => [
                       %{"agencyId" => "40", "routeId" => "40_2LINE", "stopId" => nil}
                     ]
                   },
                   %{
                     "id" => "29_74873",
                     "summary" => "Stop closed.",
                     "description" => nil,
                     "url" => nil,
                     "creationTimeMs" => nil,
                     "activeWindows" => [%{"fromMs" => nil, "toMs" => nil}],
                     "affects" => [
                       %{"agencyId" => nil, "routeId" => "40_532", "stopId" => "1_67655"}
                     ]
                   }
                 ],
                 "fetchedAt" => "2026-10-15T16:10:00Z",
                 "requestId" => @request_id
               }
             }
    end

    test "names the stop of a stop's fetch in the key, the id, and the type" do
      record = AlertRecords.build(stop_fetch())
      event = JSON.decode!(record.value)

      assert record.key == "stop/1_67655"
      assert event["id"] == @request_id <> "/stop/1_67655"
      assert event["type"] == "gobusgo.stop.alerts.processed.v2"
      assert event["source"] == @source
      assert event["data"]["stopId"] == "1_67655"
    end

    test "holds no alert for a fetch without alerts" do
      record = AlertRecords.build(agency_fetch(%{alerts: []}))

      assert JSON.decode!(record.value)["data"]["alerts"] == []
    end

    test "yields the same bytes for the same fetch" do
      assert AlertRecords.build(agency_fetch()) == AlertRecords.build(agency_fetch())
    end

    for {name, overrides} <- [
          {"an empty agency", %{id: ""}},
          {"an agency with a comma", %{id: "40,1"}},
          {"an empty stop", %{scope: :stop, id: ""}},
          {"a request identifier that is no UUID version 7", %{request_id: "request"}}
        ] do
      test "raises for #{name}" do
        fetch = agency_fetch(unquote(Macro.escape(overrides)))

        assert_raise AssertionError, fn -> AlertRecords.build(fetch) end
      end
    end

    for {name, changes} <- @odd_alerts do
      test "raises for an alert with #{name}" do
        alert = Map.merge(route_wide_alert(), unquote(Macro.escape(changes)))

        assert_raise AssertionError, fn ->
          AlertRecords.build(agency_fetch(%{alerts: [alert]}))
        end
      end
    end

    test "raises for an alert identifier that repeats" do
      fetch = agency_fetch(%{alerts: [bare_alert(), bare_alert()]})

      assert_raise AssertionError, fn -> AlertRecords.build(fetch) end
    end

    test "raises for more alerts than a fetch holds" do
      count = AlertRecords.alert_count_max() + 1
      alerts = for index <- 1..count, do: %{bare_alert() | id: "id-#{index}"}

      assert_raise AssertionError, fn -> AlertRecords.build(agency_fetch(%{alerts: alerts})) end
    end
  end

  describe "decode/2" do
    for scope <- [:agency, :stop] do
      test "accepts whatever build/1 accepts under the scope #{scope}" do
        fetch = agency_fetch(%{scope: unquote(scope), alerts: [route_wide_alert()]})

        assert AlteredFetches.refused_by_decode(fetch, %{
                 build: &[AlertRecords.build(&1).value],
                 decode: &AlertRecords.decode(&1, unquote(scope))
               }) == []
      end
    end

    for {scope, id} <- [agency: "40", stop: "1_67655"] do
      test "reads back the fetch a record of the scope #{scope} holds" do
        record = AlertRecords.build(agency_fetch(%{scope: unquote(scope), id: unquote(id)}))

        assert AlertRecords.decode(record.value, unquote(scope)) ==
                 {:ok,
                  %{
                    id: unquote(id),
                    request_id: @request_id,
                    fetched_at: @fetched_at,
                    alerts: alerts()
                  }}
      end
    end

    test "passes over the other scope's record" do
      assert AlertRecords.decode(AlertRecords.build(stop_fetch()).value, :agency) ==
               {:error, :unsupported_type}

      assert AlertRecords.decode(AlertRecords.build(agency_fetch()).value, :stop) ==
               {:error, :unsupported_type}
    end

    test "refuses a value that is not JSON" do
      assert AlertRecords.decode("{", :agency) == {:error, :invalid_json}
    end

    for {name, path, value} <- [
          {"an empty agency", ["data", "agencyId"], ""},
          {"a request identifier that is no UUID version 7", ["data", "requestId"], "request"},
          {"a fetch time that is no time", ["data", "fetchedAt"], "soon"}
        ] do
      test "refuses a record with #{name}" do
        value =
          rewritten(
            AlertRecords.build(agency_fetch()),
            &put_in(&1, unquote(path), unquote(value))
          )

        assert AlertRecords.decode(value, :agency) == {:error, :schema_mismatch}
      end
    end

    test "refuses a record whose alert identifiers repeat" do
      value =
        rewritten(AlertRecords.build(agency_fetch()), fn event ->
          update_in(event, ["data", "alerts"], fn [first | _rest] -> [first, first] end)
        end)

      assert AlertRecords.decode(value, :agency) == {:error, :schema_mismatch}
    end

    for {name, field, value} <- [
          {"a blank summary", "summary", " "},
          {"a url that is not http or https", "url", "ftp://example.test"},
          {"an affect that names nothing", "affects",
           [%{"agencyId" => nil, "routeId" => nil, "stopId" => nil}]},
          {"an affect whose route holds a comma", "affects",
           [%{"agencyId" => nil, "routeId" => "40_1,2", "stopId" => nil}]}
        ] do
      test "refuses a record with an alert with #{name}" do
        path = ["data", "alerts", Access.at(0), unquote(field)]
        new = unquote(Macro.escape(value))
        value = rewritten(AlertRecords.build(agency_fetch()), &put_in(&1, path, new))

        assert AlertRecords.decode(value, :agency) == {:error, :schema_mismatch}
      end
    end

    for field <- ["id", "summary", "activeWindows", "affects"] do
      test "refuses a record with an alert whose #{field} is null" do
        path = ["data", "alerts", Access.at(0), unquote(field)]
        value = rewritten(AlertRecords.build(agency_fetch()), &put_in(&1, path, nil))

        assert AlertRecords.decode(value, :agency) == {:error, :schema_mismatch}
      end
    end
  end
end
