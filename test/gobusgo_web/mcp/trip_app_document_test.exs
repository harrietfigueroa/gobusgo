defmodule GobusgoWeb.Mcp.TripAppDocumentTest do
  # Renders the trip planner app's document for each region and reads its
  # credits: the transit data terms stand only where the region runs
  # OneBusAway, the counties' address credits only where it runs the county
  # address build, and the OpenStreetMap credit everywhere; and reads the
  # search center the app ranks by from the body. The document is pure, so
  # no endpoint and no setting takes part.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region
  alias GobusgoWeb.Mcp.TripAppDocument

  defp render(region) do
    TripAppDocument.render(%{
      origin: "https://gobusgo.example",
      script_path: "/assets/js/trip_app.js",
      stylesheet_path: "/assets/css/app.css",
      region: region
    })
  end

  # Each credit a source family brings, as text of the rendered document.
  @family_texts [
    one_bus_away: TransitProviders.entry("onebusaway").links.usage_agreement.url,
    one_bus_away: "Sound Transit",
    county_addresses: "King County",
    county_addresses: "Pierce County",
    county_addresses: "Snohomish County",
    county_addresses: "Street addresses"
  ]

  for region_name <- Region.names(),
      {family, text} <- @family_texts do
    test "the #{region_name} region's document says #{text} only where it runs #{family}" do
      region = Region.definition(unquote(region_name))

      assert String.contains?(render(region), unquote(text)) ==
               Credits.serves?(region, unquote(family))
    end
  end

  for region_name <- Region.names() do
    test "the #{region_name} region's document credits OpenStreetMap under the ODbL" do
      html = render(Region.definition(unquote(region_name)))

      assert html =~ "Places and street intersections © OpenStreetMap contributors"
      assert html =~ "opendatacommons.org/licenses/odbl/1-0/"
    end
  end

  test "the Washington DC region's document never names the Puget Sound region" do
    refute :washington_dc |> Region.definition() |> render() =~ "Puget Sound"
  end

  for region_name <- Region.names() do
    test "the #{region_name} region's document names the region's search center on its body" do
      %Region{search_center: %{lat: lat, lon: lon}} =
        region = Region.definition(unquote(region_name))

      [text] =
        region
        |> render()
        |> LazyHTML.from_document()
        |> LazyHTML.query("body")
        |> LazyHTML.attribute("data-search-center")

      assert JSON.decode!(text) == %{"lat" => lat, "lon" => lon}
    end
  end
end
