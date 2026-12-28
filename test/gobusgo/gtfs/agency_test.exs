defmodule Gobusgo.Gtfs.AgencyTest do
  # Verifies the agency read from a feed's agency.txt, on small files written
  # out by hand in the shapes feeds have, and what the file is refused for,
  # by the line at fault.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs.Agency
  alias Gobusgo.Gtfs.ServiceDays
  alias Gobusgo.Transit.AgencyRecords

  @header "agency_id,agency_name,agency_url,agency_timezone\n"
  @row "30080,Arlington Transit ART,http://www.arlingtontransit.com,America/New_York\n"

  defp read(content, feed_id \\ "art") do
    Agency.read(%{
      feed_id: feed_id,
      chunks: %{"agency.txt" => [content]},
      service_days: ServiceDays.wanted(~U[2026-12-27 17:00:00Z], "America/New_York")
    })
  end

  test "the agency has the feed's address and zone, and its own identifier in the feed" do
    assert {:ok,
            %{
              id: "art",
              feed_agency_id: "30080",
              url: "http://www.arlingtontransit.com",
              timezone: "America/New_York"
            }} = read(@header <> @row)
  end

  test "the agency has the name its provider is credited by" do
    assert {:ok, %{name: "Arlington Transit"}} = read(@header <> @row)
  end

  for {name, agency_name} <- [
        {"in other case", "ARLINGTON TRANSIT"},
        {"with spaces around it", " Arlington Transit "}
      ] do
    test "the provider's name #{name} is accepted" do
      row = String.replace(@row, "Arlington Transit ART", unquote(agency_name))
      assert {:ok, %{name: "Arlington Transit"}} = read(@header <> row)
    end
  end

  test "an absent agency_id is absent" do
    content =
      "agency_name,agency_url,agency_timezone\nArlington Transit,http://a.example,US/Eastern\n"

    assert {:ok, %{id: "art", feed_agency_id: nil}} = read(content)
  end

  test "a zone whose clocks agree with the region's is accepted as the feed writes it" do
    row = "30068,Fairfax Connector,http://www.fairfaxcounty.gov/connector/routes/,US/Eastern\n"
    assert {:ok, %{timezone: "US/Eastern"}} = read(@header <> row, "fairfax")
  end

  test "the agency with a coverage is one the records take" do
    {:ok, agency} = read(@header <> @row)
    coverage = %{lat: 38.88, lon: -77.1, lat_span: 0.08, lon_span: 0.11}

    %{agencies: [record], manifest: manifest} =
      AgencyRecords.build(%{
        feed_id: "art",
        source: "/gobusgo/processor/gtfs/schedule",
        request_id: "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10",
        fetched_at: ~U[2026-12-27 17:00:00Z],
        agencies: [Map.put(agency, :coverage, coverage)]
      })

    assert {:ok, {:agency, %{agency: %{"id" => "art", "name" => "Arlington Transit"}}}} =
             AgencyRecords.decode(record.value)

    assert {:ok, {:manifest, %{agency_ids: ["art"]}}} = AgencyRecords.decode(manifest.value)
  end

  describe "agency.txt is refused for" do
    for {name, row, reason} <- [
          {"no name", "30080,,http://a.example,America/New_York",
           {:missing_value, "agency_name"}},
          {"no address", "30080,Arlington Transit,,America/New_York",
           {:missing_value, "agency_url"}},
          {"another agency's name", "30080,Metrobus,http://a.example,America/New_York",
           {:other_agency, "Metrobus"}},
          {"no zone", "30080,Arlington Transit,http://a.example,", :unknown_time_zone},
          {"a zone no database holds", "30080,Arlington Transit,http://a.example,Eastern",
           :unknown_time_zone},
          {"a zone with another offset", "30080,Arlington Transit,http://a.example,US/Central",
           {:other_service_day_start, ~D[2026-12-26]}}
        ] do
      test name do
        assert read(@header <> unquote(row) <> "\n") ==
                 {:error, %{file: "agency.txt", line: 2, reason: unquote(Macro.escape(reason))}}
      end
    end

    test "a second agency" do
      assert read(@header <> @row <> @row) ==
               {:error, %{file: "agency.txt", line: 3, reason: :several_agencies}}
    end

    test "no agency" do
      assert read(@header) == {:error, {:no_row, "agency.txt"}}
    end
  end

  test "a feed without agency.txt is refused" do
    assert Agency.read(%{feed_id: "art", chunks: %{}, service_days: []}) ==
             {:error, {:missing_file, "agency.txt"}}
  end
end
