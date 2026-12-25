defmodule GobusgoWeb.AgencyJSONTest do
  # Verifies the bodies against fetches written out by hand: each agency
  # carries the documented fields alone, whatever else its record holds.
  use ExUnit.Case, async: true

  alias GobusgoWeb.AgencyJSON

  @documented %{
    "id" => "1",
    "name" => "Metro Transit",
    "url" => "https://metro.example.test",
    "timezone" => "America/Los_Angeles",
    "coverage" => %{"lat" => 47.5, "lon" => -122.25, "latSpan" => 0.5, "lonSpan" => 0.75}
  }

  defp grown do
    @documented |> Map.put("phone", "555") |> put_in(["coverage", "area"], 1.0)
  end

  defp fetch do
    %{
      request_id: "0199c4a2-7e1b-7a3f-9d20-000000000001",
      fetched_at: ~U[2026-10-02 03:15:00Z],
      agency_ids: ["1"],
      agencies: %{"1" => grown()}
    }
  end

  test "index/1 leaves out a field the API does not document" do
    assert AgencyJSON.index(fetch())["data"] == [@documented]
  end

  test "show/1 leaves out a field the API does not document" do
    assert AgencyJSON.show(%{agency: grown(), fetch: fetch()})["data"] == @documented
  end
end
