defmodule GobusgoWeb.Mcp.ServerInfoTest do
  # Reads the instructions the server gives a client for each region, as a
  # pure function of the region: they name the region, credit each transit
  # provider it serves, and carry OneBusAway's terms only where the region
  # runs OneBusAway. The invitation to pass data on covers only the providers
  # that are not still to answer whether it may be.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region
  alias Gobusgo.Test.Regions
  alias GobusgoWeb.Mcp.ServerInfo
  alias GobusgoWeb.Mcp.TransitCredits

  @terms_url TransitProviders.entry("onebusaway").links.usage_agreement.url
  @invitation "Provide these terms to anyone you give the data to."
  @vre_unanswered "Virginia Railway Express has not yet answered whether its data may be passed on."

  defp serving(ids), do: ids |> Regions.washington_dc_serving() |> ServerInfo.instructions()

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

  test "the instructions invite to pass on the data of permitted providers in the same words" do
    assert serving(["fairfax", "art"]) =~ @invitation
  end

  test "the instructions say of a provider that has not answered that it has not" do
    assert serving(["vre"]) =~ @vre_unanswered
  end

  test "the instructions invite to pass on nothing where the only provider has not answered" do
    refute serving(["vre"]) =~ "to anyone you give"
  end

  test "the invitation names the providers it covers beside one that has not answered" do
    instructions = serving(["fairfax", "art", "vre"])

    assert instructions =~
             "Provide the terms of Fairfax Connector to anyone you give their data to."

    refute instructions =~ @invitation
  end

  for word <- [@terms_url, "Sound Transit", "OneBusAway", "Puget Sound"] do
    test "the Washington DC region's instructions never say #{word}" do
      refute ServerInfo.instructions(Region.definition(:washington_dc)) =~ unquote(word)
    end
  end

  test "the instructions never say terms on a region that serves no transit provider" do
    refute serving([]) =~ "terms"
  end
end
