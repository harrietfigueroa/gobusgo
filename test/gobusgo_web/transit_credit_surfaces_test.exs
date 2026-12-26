defmodule GobusgoWeb.TransitCreditSurfacesTest do
  # Serves the Washington DC region with Fairfax Connector permitted and read
  # by a source, and reads every surface that credits transit providers: the
  # info panel, its credits popup, what the MCP endpoint says of itself and
  # of each live-data tool and resource, and the documents of its two apps.
  # The panel must hold the statement Fairfax's license has displayed, with
  # the address it links, and each of the others that statement and the
  # terms. With Virginia Railway Express served as well, which has not
  # answered whether its data may be passed on, each surface that credits it
  # in a sentence must say so. The region is an application setting, hence
  # the non-async case.
  use ExUnit.Case, async: false

  import Phoenix.LiveViewTest

  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Test.Regions
  alias GobusgoWeb.AppInfoPanel
  alias GobusgoWeb.CreditsDialog
  alias GobusgoWeb.Mcp.Resources
  alias GobusgoWeb.Mcp.ServerInfo
  alias GobusgoWeb.Mcp.Tools

  @statement "Visit fairfaxconnector.com for more information"
  @statement_url "http://www.fairfaxconnector.com"
  @terms_url TransitProviders.entry("fairfax").links.usage_agreement.url
  @vre_unanswered "Virginia Railway Express has not yet answered whether its data may be passed on."

  @live_data_modules [
    Tools.Alerts,
    Tools.Arrivals,
    Tools.ArrivalsBoard,
    Tools.Find,
    Tools.Route,
    Tools.Vehicles,
    Resources.Agencies,
    Resources.RoutingManifest
  ]

  setup do
    region = Regions.washington_dc_with_fairfax()
    Regions.put(region)
    %{region: region}
  end

  defp panel(region) do
    (&AppInfoPanel.content/1)
    |> render_component(offline_archive: nil, region: region)
    |> LazyHTML.from_fragment()
  end

  defp popup(region) do
    (&CreditsDialog.dialog/1)
    |> render_component(agencies: [], region: region)
    |> LazyHTML.from_fragment()
  end

  defp linked(html, url) do
    html |> LazyHTML.query(~s(a[href="#{url}"])) |> LazyHTML.text() |> String.trim()
  end

  test "the info panel shows the statement, linked, outside every disclosure", %{region: region} do
    html = panel(region)

    assert linked(html, @statement_url) == @statement
    assert html |> LazyHTML.query("details a[href='#{@statement_url}']") |> Enum.empty?()
  end

  test "the credits popup shows the statement, linked", %{region: region} do
    assert region |> popup() |> linked(@statement_url) == @statement
  end

  test "the credits popup links the terms", %{region: region} do
    assert region |> popup() |> linked(@terms_url) ==
             TransitProviders.entry("fairfax").links.usage_agreement.name
  end

  test "the info panel's caption names the provider", %{region: region} do
    assert region
           |> panel()
           |> LazyHTML.query("#app-info-credits .message-caption")
           |> LazyHTML.text() ==
             "Fairfax Connector · map data © OpenStreetMap contributors"
  end

  test "the MCP instructions credit the data and ask to pass on the terms and the statement",
       %{region: region} do
    assert ServerInfo.instructions(region) ==
             "Gobusgo serves transit data for the Washington DC region. " <>
               ~s(Transit data is provided on an "as is" basis by Fairfax Connector, under the ) <>
               "Terms and Conditions of License Agreement to Use Transportation Data " <>
               "(#{@terms_url}) of Fairfax County, Virginia. #{@statement} (#{@statement_url}). " <>
               "Provide these terms to anyone you give the data to. " <>
               "Display each provider's statement and its link wherever you show its data."
  end

  for module <- @live_data_modules do
    test "#{inspect(module)} describes its data with the statement, its address, and the terms" do
      %{"description" => description} = unquote(module).definition()

      assert description =~ "#{@statement} (#{@statement_url})."
      assert description =~ @terms_url
    end
  end

  for module <- [Resources.TripApp, Resources.ArrivalsBoard] do
    test "#{inspect(module)} reads a document that links the statement and the terms" do
      {:ok, document} = unquote(module).read()
      html = LazyHTML.from_document(document)

      assert linked(html, @statement_url) == @statement
      assert linked(html, @terms_url) != ""
    end
  end

  describe "with a provider that has not answered" do
    setup do
      region = Regions.washington_dc_serving(["fairfax", "vre"])
      Regions.put(region)
      %{region: region}
    end

    test "the credits popup says so in its entry", %{region: region} do
      entry = region |> popup() |> LazyHTML.query("#credits-provider-vre") |> LazyHTML.text()
      assert entry =~ @vre_unanswered
    end

    for module <- @live_data_modules do
      test "#{inspect(module)} says so in its description" do
        assert unquote(module).definition()["description"] =~ @vre_unanswered
      end
    end

    for module <- [Resources.TripApp, Resources.ArrivalsBoard] do
      test "#{inspect(module)} reads a document that says so" do
        {:ok, document} = unquote(module).read()
        assert document |> LazyHTML.from_document() |> LazyHTML.text() =~ @vre_unanswered
      end
    end
  end
end
