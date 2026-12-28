defmodule GobusgoWeb.Mcp.AnswerTest do
  # Reads the description every live-data tool and resource opens with, as a
  # pure function of its purpose and the region: the transit data credit
  # follows the purpose where the region serves a transit provider, and the
  # link to OneBusAway's terms only where the region runs OneBusAway.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region
  alias Gobusgo.Test.Regions
  alias GobusgoWeb.Mcp.Answer
  alias GobusgoWeb.Mcp.TransitCredits

  @terms_url TransitProviders.entry("onebusaway").links.usage_agreement.url
  @purpose "Every transit agency with coverage, with its identifier and its area."

  describe "description/2" do
    test "follows the purpose with the credit and the terms on the Puget Sound region" do
      region = Region.definition(:puget_sound)

      assert Answer.description(region, @purpose) ==
               @purpose <> " " <> TransitCredits.text(region)
    end

    test "follows the purpose with the credit of each agency on the Washington DC region" do
      region = Region.definition(:washington_dc)
      description = Answer.description(region, @purpose)

      assert description == @purpose <> " " <> TransitCredits.text(region)

      for %{name: name} <- Credits.served_transit(region), do: assert(description =~ name)
    end

    test "is the purpose alone on a region that serves no transit provider" do
      assert Answer.description(Regions.washington_dc_serving([]), @purpose) == @purpose
    end

    for region_name <- Region.names() do
      test "links the terms on the #{region_name} region only where it runs OneBusAway" do
        region = Region.definition(unquote(region_name))
        description = Answer.description(region, @purpose)

        assert String.contains?(description, @terms_url) ==
                 Credits.serves?(region, :one_bus_away)
      end
    end
  end
end
