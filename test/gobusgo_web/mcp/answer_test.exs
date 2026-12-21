defmodule GobusgoWeb.Mcp.AnswerTest do
  # Reads the description every live-data tool and resource opens with, as a
  # pure function of its purpose and the region: the transit data credit
  # and the link to its terms follow the purpose only where the region runs
  # OneBusAway, whose data those terms cover.
  use ExUnit.Case, async: true

  alias Gobusgo.Region
  alias GobusgoWeb.AppInfo
  alias GobusgoWeb.Mcp.Answer
  alias GobusgoWeb.Mcp.ServerInfo

  @purpose "Every transit agency with coverage, with its identifier and its area."

  describe "description/2" do
    test "follows the purpose with the credit and the terms on the Puget Sound region" do
      assert Answer.description(Region.definition(:puget_sound), @purpose) ==
               @purpose <> " " <> ServerInfo.credit()
    end

    test "is the purpose alone on the Washington DC region" do
      assert Answer.description(Region.definition(:washington_dc), @purpose) == @purpose
    end

    for region_name <- Region.names() do
      test "links the terms on the #{region_name} region only where it runs OneBusAway" do
        region = Region.definition(unquote(region_name))
        description = Answer.description(region, @purpose)

        assert String.contains?(description, AppInfo.terms().url) ==
                 :one_bus_away in region.source_families
      end
    end
  end
end
