defmodule GobusgoWeb.AppInfoPanelTest do
  # Renders the info panel with the credits popup its button opens, for each
  # region, and reads which sections and credits they hold: a source
  # family's credit and the text of how its data is used stand only where the
  # region runs that family, and the texts that name a region name the one
  # given. Both are rendered as function components, so no page and no view
  # takes part.
  use ExUnit.Case, async: true

  import Phoenix.LiveViewTest

  alias Gobusgo.Credits
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region
  alias Gobusgo.Test.Regions
  alias GobusgoWeb.AppInfo
  alias GobusgoWeb.AppInfoPanel
  alias GobusgoWeb.CreditsDialog

  defp render_panel(region) do
    render_component(&AppInfoPanel.content/1, offline_archive: nil, region: region) <>
      render_component(&CreditsDialog.dialog/1, agencies: [], region: region)
  end

  defp count(html, selector) do
    html |> LazyHTML.from_fragment() |> LazyHTML.query(selector) |> Enum.count()
  end

  defp text(html) do
    html |> LazyHTML.from_fragment() |> LazyHTML.text() |> String.replace(~r/\s+/, " ")
  end

  @terms_link ~s(a[href="#{TransitProviders.entry("onebusaway").links.usage_agreement.url}"])

  # Each section or credit a source family brings, as a selector of the
  # rendered panel.
  @family_selectors [
    one_bus_away: "#app-info-data-use",
    one_bus_away: "#credits-provider-onebusaway " <> @terms_link,
    county_addresses: "#credits-provider-king",
    county_addresses: "#credits-provider-pierce",
    county_addresses: "#credits-provider-snohomish",
    lime_seattle: "#app-info-shared-vehicles"
  ]

  for region_name <- Region.names(),
      {family, selector} <- @family_selectors do
    test "the #{region_name} region's panel holds #{selector} only where it runs #{family}" do
      region = Region.definition(unquote(region_name))
      expected_count = if Credits.serves?(region, unquote(family)), do: 1, else: 0

      assert region |> render_panel() |> count(unquote(selector)) == expected_count
    end
  end

  for {region, count} <- [
        {quote(do: Regions.puget_sound_with_lime()), 1},
        {quote(do: Region.definition(:puget_sound)), 0}
      ] do
    test "holds the shared vehicles section #{count} times for #{Macro.to_string(region)}" do
      assert unquote(region) |> render_panel() |> count("#app-info-shared-vehicles") ==
               unquote(count)
    end
  end

  test "the Puget Sound region's panel never names Lime while its data is not permitted" do
    refute :puget_sound |> Region.definition() |> render_panel() |> text() =~ "Lime"
  end

  test "credits a provider that publishes no terms with a sentence and no link" do
    html = render_panel(Regions.washington_dc_serving(["art"]))

    assert text(html) =~ "Transit data is provided by Arlington Transit."
    assert count(html, ~s(#credits-provider-art p a)) == 0
  end

  for region_name <- Region.names() do
    test "the #{region_name} region's panel names the region in its headline" do
      region = Region.definition(unquote(region_name))

      assert region |> render_panel() |> text() =~ AppInfo.about(region).headline
    end

    test "the #{region_name} region's panel credits OpenStreetMap for the map and intersections" do
      html = render_panel(Region.definition(unquote(region_name)))

      assert count(html, "#credits-intersection-source") == 1
      assert text(html) =~ "Map data © OpenStreetMap contributors"
    end

    test "the #{region_name} region's panel lists what needs a connection on that region" do
      region = Region.definition(unquote(region_name))

      items =
        region
        |> render_panel()
        |> LazyHTML.from_fragment()
        |> LazyHTML.query("#app-info-offline-needs-connection li")
        |> Enum.map(&LazyHTML.text/1)

      assert items == AppInfo.offline(region).needs_connection
    end
  end

  for word <- ["Puget Sound", "Sound Transit", "OneBusAway", "Lime", "King County", "Scooters"] do
    test "the Washington DC region's panel never says #{word}" do
      refute :washington_dc |> Region.definition() |> render_panel() |> text() =~ unquote(word)
    end
  end
end
