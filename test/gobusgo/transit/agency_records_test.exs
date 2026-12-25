defmodule Gobusgo.Transit.AgencyRecordsTest do
  # Verifies the published form of a feed's fetch as a pure function of the
  # fetch: expected keys and events are written out by hand and compared with
  # the decoded records.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Test.AlteredFetches
  alias Gobusgo.Transit.AgencyRecords

  @request_id "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10"
  @feed_id "metro"
  @topic "transit.agencies.state"
  @source "/gobusgo/processor/test/agencies"
  @headers [{"content-type", "application/cloudevents+json"}]

  defp agency(id, name) do
    %{
      id: id,
      name: name,
      url: "https://#{id}.example.test",
      timezone: "America/Los_Angeles",
      coverage: %{lat: 47.5, lon: -122.25, lat_span: 0.5, lon_span: 0.75}
    }
  end

  defp fetch(agencies) do
    %{
      feed_id: @feed_id,
      source: @source,
      fetched_at: ~U[2026-10-02 03:15:00Z],
      request_id: @request_id,
      agencies: agencies
    }
  end

  describe "build/1 agency records" do
    test "holds one record per agency, in identifier order, keyed by feed and identifier" do
      %{agencies: records} =
        AgencyRecords.build(
          fetch([agency("40", "Regional Transit"), agency("1", "Metro Transit")])
        )

      assert Enum.map(records, &Map.take(&1, [:topic, :key, :headers])) == [
               %{topic: @topic, key: "agency/metro/1", headers: @headers},
               %{topic: @topic, key: "agency/metro/40", headers: @headers}
             ]
    end

    test "carries the agency, its feed, the fetch time, and the request identifier as a CloudEvent" do
      %{agencies: [record]} = AgencyRecords.build(fetch([agency("1", "Metro Transit")]))

      assert JSON.decode!(record.value) == %{
               "specversion" => "1.0",
               "id" => "#{@request_id}/agency/metro/1",
               "source" => @source,
               "type" => "gobusgo.agency.processed.v2",
               "time" => "2026-10-02T03:15:00Z",
               "subject" => "1",
               "datacontenttype" => "application/json",
               "partitionkey" => "agency/metro/1",
               "data" => %{
                 "agency" => %{
                   "id" => "1",
                   "name" => "Metro Transit",
                   "url" => "https://1.example.test",
                   "timezone" => "America/Los_Angeles",
                   "coverage" => %{
                     "lat" => 47.5,
                     "lon" => -122.25,
                     "latSpan" => 0.5,
                     "lonSpan" => 0.75
                   }
                 },
                 "feedId" => @feed_id,
                 "fetchedAt" => "2026-10-02T03:15:00Z",
                 "requestId" => @request_id
               }
             }
    end

    test "is empty for a fetch without agencies" do
      assert %{agencies: []} = AgencyRecords.build(fetch([]))
    end
  end

  describe "build/1 manifest record" do
    test "names every agency of the fetch, sorted, under the feed's manifest key" do
      %{manifest: record} =
        AgencyRecords.build(
          fetch([agency("40", "Regional Transit"), agency("1", "Metro Transit")])
        )

      assert Map.take(record, [:topic, :key, :headers]) ==
               %{topic: @topic, key: "manifest/metro", headers: @headers}

      assert JSON.decode!(record.value) == %{
               "specversion" => "1.0",
               "id" => "#{@request_id}/manifest/metro",
               "source" => @source,
               "type" => "gobusgo.agency.fetch.completed.v2",
               "time" => "2026-10-02T03:15:00Z",
               "subject" => @feed_id,
               "datacontenttype" => "application/json",
               "partitionkey" => "manifest/metro",
               "data" => %{
                 "agencyIds" => ["1", "40"],
                 "feedId" => @feed_id,
                 "fetchedAt" => "2026-10-02T03:15:00Z",
                 "requestId" => @request_id
               }
             }
    end

    test "lists no agency for a fetch without agencies" do
      %{manifest: record} = AgencyRecords.build(fetch([]))

      assert JSON.decode!(record.value)["data"]["agencyIds"] == []
    end
  end

  describe "build/1 keys" do
    test "shares no key between two feeds that name the same agency" do
      keys =
        for feed_id <- ["bus", "rail"] do
          fetch = %{fetch([agency("1", "Metro Transit")]) | feed_id: feed_id}
          %{agencies: agencies, manifest: manifest} = AgencyRecords.build(fetch)
          Enum.map(agencies ++ [manifest], & &1.key)
        end

      assert keys == [["agency/bus/1", "manifest/bus"], ["agency/rail/1", "manifest/rail"]]
    end
  end

  describe "build/1 determinism" do
    test "yields the same bytes whatever the order of the agencies" do
      agencies = [agency("40", "Regional Transit"), agency("1", "Metro Transit")]

      assert AgencyRecords.build(fetch(agencies)) ==
               AgencyRecords.build(fetch(Enum.reverse(agencies)))
    end
  end

  describe "build/1 assertions" do
    for {description, feed_id} <- [{"empty", ""}, {"holding a slash", "metro/bus"}] do
      test "raises for a feed identifier that is #{description}" do
        assert_raise AssertionError, ~r/feed identifier/, fn ->
          AgencyRecords.build(%{fetch([]) | feed_id: unquote(feed_id)})
        end
      end
    end

    test "raises for a request identifier that is not a UUID version 7" do
      assert_raise AssertionError, ~r/request identifier/, fn ->
        AgencyRecords.build(%{fetch([]) | request_id: "request"})
      end
    end

    test "raises for an agency listed twice" do
      assert_raise AssertionError, ~r/unique/, fn ->
        AgencyRecords.build(fetch([agency("1", "Metro Transit"), agency("1", "Metro Transit")]))
      end
    end

    for {description, id} <- [
          {"is empty", ""},
          {"holds a comma", "1,2"},
          {"is longer than a filter value", String.duplicate("a", 129)}
        ] do
      test "raises for an agency identifier that #{description}" do
        assert_raise AssertionError, ~r/agency identifier/, fn ->
          AgencyRecords.build(fetch([agency(unquote(id), "Metro Transit")]))
        end
      end
    end

    test "raises for an agency whose name is not a string" do
      assert_raise AssertionError, fn -> AgencyRecords.build(fetch([agency("1", nil)])) end
    end
  end

  describe "decode/1" do
    defp rewritten(record, change) do
      record.value |> JSON.decode!() |> change.() |> JSON.encode!()
    end

    test "accepts whatever build/1 accepts" do
      build = fn fetch ->
        %{agencies: agencies, manifest: manifest} = AgencyRecords.build(fetch)
        Enum.map([manifest | agencies], & &1.value)
      end

      assert AlteredFetches.refused_by_decode(fetch([agency("1", "Metro Transit")]), %{
               build: build,
               decode: &AgencyRecords.decode/1
             }) == []
    end

    test "returns the agency, its feed, the fetch time, and the request identifier of an agency record" do
      %{agencies: [record]} = AgencyRecords.build(fetch([agency("1", "Metro Transit")]))

      assert AgencyRecords.decode(record.value) ==
               {:ok,
                {:agency,
                 %{
                   feed_id: @feed_id,
                   request_id: @request_id,
                   fetched_at: ~U[2026-10-02 03:15:00Z],
                   agency: %{
                     "id" => "1",
                     "name" => "Metro Transit",
                     "url" => "https://1.example.test",
                     "timezone" => "America/Los_Angeles",
                     "coverage" => %{
                       "lat" => 47.5,
                       "lon" => -122.25,
                       "latSpan" => 0.5,
                       "lonSpan" => 0.75
                     }
                   }
                 }}}
    end

    test "returns the membership and the provenance of a manifest record" do
      %{manifest: record} =
        AgencyRecords.build(
          fetch([agency("40", "Regional Transit"), agency("1", "Metro Transit")])
        )

      assert AgencyRecords.decode(record.value) ==
               {:ok,
                {:manifest,
                 %{
                   feed_id: @feed_id,
                   request_id: @request_id,
                   fetched_at: ~U[2026-10-02 03:15:00Z],
                   agency_ids: ["1", "40"]
                 }}}
    end

    test "drops agency fields it does not know" do
      %{agencies: [record]} = AgencyRecords.build(fetch([agency("1", "Metro Transit")]))
      value = rewritten(record, &put_in(&1, ["data", "agency", "phone"], "555"))

      assert {:ok, {:agency, %{agency: agency}}} = AgencyRecords.decode(value)
      refute is_map_key(agency, "phone")
    end

    test "returns invalid_json for a value that is not JSON" do
      assert AgencyRecords.decode("{not json") == {:error, :invalid_json}
    end

    test "returns unsupported_type for an event of another type" do
      %{manifest: record} = AgencyRecords.build(fetch([]))
      value = rewritten(record, &Map.put(&1, "type", "gobusgo.agency.fetch.completed.v1"))

      assert AgencyRecords.decode(value) == {:error, :unsupported_type}
    end

    for {description, change} <- [
          {"a value that is not a CloudEvent", quote(do: &Map.delete(&1, "specversion"))},
          {"an agency without a name",
           quote(do: &(pop_in(&1, ["data", "agency", "name"]) |> elem(1)))},
          {"an agency with an empty identifier",
           quote(do: &put_in(&1, ["data", "agency", "id"], ""))},
          {"an agency identifier with a comma",
           quote(do: &put_in(&1, ["data", "agency", "id"], "1,2"))},
          {"a fetch time that is not a time",
           quote(do: &put_in(&1, ["data", "fetchedAt"], "yesterday"))},
          {"a record that names no feed",
           quote(do: &(pop_in(&1, ["data", "feedId"]) |> elem(1)))},
          {"a feed identifier with a slash",
           quote(do: &put_in(&1, ["data", "feedId"], "metro/bus"))},
          {"a request identifier that is not a UUID version 7",
           quote(do: &put_in(&1, ["data", "requestId"], "request"))}
        ] do
      test "returns schema_mismatch for #{description}" do
        %{agencies: [record]} = AgencyRecords.build(fetch([agency("1", "Metro Transit")]))

        assert AgencyRecords.decode(rewritten(record, unquote(change))) ==
                 {:error, :schema_mismatch}
      end
    end

    test "returns schema_mismatch for a manifest whose agency identifiers are not strings" do
      %{manifest: record} = AgencyRecords.build(fetch([agency("1", "Metro Transit")]))
      value = rewritten(record, &put_in(&1, ["data", "agencyIds"], [1]))

      assert AgencyRecords.decode(value) == {:error, :schema_mismatch}
    end

    test "returns schema_mismatch for a manifest that names an identifier with a comma" do
      %{manifest: record} = AgencyRecords.build(fetch([agency("1", "Metro Transit")]))
      value = rewritten(record, &put_in(&1, ["data", "agencyIds"], ["1,2"]))

      assert AgencyRecords.decode(value) == {:error, :schema_mismatch}
    end
  end
end
