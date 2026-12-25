defmodule GobusgoWeb.Mcp.ServerInfoTest do
  # Reads the instructions the server gives a client for each region, as a
  # pure function of the region: they name the region, and carry the
  # transit data terms only where the region runs OneBusAway, whose data
  # those terms cover.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region
  alias GobusgoWeb.Mcp.ServerInfo
  alias GobusgoWeb.Mcp.TransitCredits

  @terms_url TransitProviders.entry("onebusaway").links.usage_agreement.url

  for {region_name, sentence} <- [
        puget_sound: "Gobusgo serves transit data for the Puget Sound region.",
        washington_dc: "Gobusgo serves transit data for the Washington DC region."
      ] do
    test "the #{region_name} region's instructions open by naming the region" do
      instructions = ServerInfo.instructions(Region.definition(unquote(region_name)))

      assert String.starts_with?(instructions, unquote(sentence))
    end
  end

  test "the Puget Sound region's instructions credit the data, link the terms, and ask to pass them on" do
    region = Region.definition(:puget_sound)

    assert ServerInfo.instructions(region) ==
             "Gobusgo serves transit data for the Puget Sound region. " <>
               TransitCredits.text(region) <>
               " Provide these terms to anyone you give the data to."
  end

  for word <- [@terms_url, "Sound Transit", "OneBusAway", "Puget Sound", "terms"] do
    test "the Washington DC region's instructions never say #{word}" do
      refute ServerInfo.instructions(Region.definition(:washington_dc)) =~ unquote(word)
    end
  end
end
