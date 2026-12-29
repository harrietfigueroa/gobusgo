defmodule GobusgoWeb.Mcp.ArrivalsBoardDocumentTest do
  # Renders the arrivals board app's document for each region and reads its
  # credit: OneBusAway's terms stand only where the region runs OneBusAway,
  # and a region with no credit to give has no credits footer.
  # The document is pure, so no endpoint and no setting takes part.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region
  alias Gobusgo.Test.Regions
  alias GobusgoWeb.Mcp.ArrivalsBoardDocument

  @terms_url TransitProviders.entry("onebusaway").links.usage_agreement.url

  defp render(region) do
    ArrivalsBoardDocument.render(%{
      origin: "https://gobusgo.example",
      script_path: "/assets/js/arrivals_board.js",
      stylesheet_path: "/assets/css/app.css",
      region: region
    })
  end

  for region_name <- Region.names(),
      text <- [@terms_url, "Sound Transit", "Puget Sound"] do
    test "the #{region_name} region's document says #{text} only where it runs OneBusAway" do
      region = Region.definition(unquote(region_name))

      assert String.contains?(render(region), unquote(text)) ==
               Credits.serves?(region, :one_bus_away)
    end
  end

  for region_name <- Region.names() do
    test "the #{region_name} region's document says that arrivals has no live time only where it has none" do
      region = Region.definition(unquote(region_name))

      assert String.contains?(render(region), ~s( data-live-arrivals="none")) !=
               Credits.serves?(region, :one_bus_away)
    end

    test "the #{region_name} region's document has a credits footer" do
      assert render(Region.definition(unquote(region_name))) =~ "mcp-trip-credits"
    end

    test "the #{region_name} region's document holds the element the script fills" do
      assert render(Region.definition(unquote(region_name))) =~
               ~s(<main id="mcp-arrivals-board")
    end
  end

  test "a region that serves no transit provider has no credits footer" do
    refute render(Regions.washington_dc_serving([])) =~ "mcp-trip-credits"
  end
end
