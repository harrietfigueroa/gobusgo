defmodule GobusgoWeb.CreditedProvidersTest do
  # Verifies what the credits popup lists, as a pure function of a region and
  # the agencies it is given: the groups and the names under each, that a
  # provider held back is in none, and what an entry says of its terms, its
  # licenses, and a permission that was asked for and not given. The regions
  # are values, so nothing here reads a setting.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region
  alias Gobusgo.Test.Regions
  alias GobusgoWeb.CreditedProviders

  @software [
    "MapLibre GL JS",
    "PMTiles",
    "Protomaps basemap styles",
    "fflate",
    "Noto Sans fonts and Protomaps map icons",
    "Phoenix and Phoenix LiveView"
  ]
  @algorithms [
    "TheTransitClock",
    "Google's encoded polyline format",
    "Connection Scan Algorithm",
    "A* search",
    "Dijkstra's algorithm",
    "Ramer-Douglas-Peucker line simplification"
  ]

  defp names(region) do
    for %{title: title, providers: providers} <- CreditedProviders.groups(region, []),
        do: {title, Enum.map(providers, & &1.name)}
  end

  defp provider(region, id) do
    providers = Enum.flat_map(CreditedProviders.groups(region, []), & &1.providers)
    Enum.find(providers, &(&1.id == id))
  end

  describe "groups/2" do
    test "lists what Puget Sound serves under four headings, without Lime, which is held back" do
      assert names(Region.definition(:puget_sound)) == [
               {"Transit agencies and data sources", ["OneBusAway"]},
               {"Other data providers",
                ["OpenStreetMap", "Protomaps", "King County", "Pierce County", "Snohomish County"]},
               {"Software", @software},
               {"Algorithms", @algorithms}
             ]
    end

    test "lists no transit heading on a region that serves no transit provider" do
      assert names(Region.definition(:washington_dc)) == [
               {"Other data providers", ["OpenStreetMap", "Protomaps"]},
               {"Software", @software},
               {"Algorithms", @algorithms}
             ]
    end

    test "leaves out the agencies whose permission has not come, once a source reads them" do
      region = Regions.washington_dc_serving(["fairfax", "art", "vre", "metrorail", "metrobus"])

      assert {"Transit agencies and data sources",
              ["Fairfax Connector", "Arlington Transit", "Virginia Railway Express"]} in names(
               region
             )
    end

    test "lists Lime once it is permitted" do
      assert %{name: "Lime"} = provider(Regions.puget_sound_with_lime(), "lime")
    end

    test "names the agencies given in the statement of a provider of several agencies' data" do
      [%{providers: [onebusaway]} | _rest] =
        CreditedProviders.groups(Region.definition(:puget_sound), [%{name: "Metro Transit"}])

      assert onebusaway.statement ==
               ~s(Transit data is provided on an "as is" basis by the following transit ) <>
                 "agencies: Metro Transit, under the Transit Data Terms of Use of Sound " <>
                 "Transit's Open Transit Data program, and served by OneBusAway."
    end
  end

  describe "a provider" do
    test "holds the credit its terms require, word for word, with its link" do
      fairfax = provider(Regions.washington_dc_with_fairfax(), "fairfax")
      assert fairfax.credit == TransitProviders.entry("fairfax").credit
    end

    test "is never said to have given a permission that is pending" do
      vre = provider(Regions.washington_dc_serving(["vre"]), "vre")
      refute inspect(vre) =~ ~r/permi|grant|allow|approv|authori/i
    end

    for {id, note} <- [
          {"fairfax", "No license is published apart from the usage agreement."},
          {"art", "No usage agreement and no license are published."},
          {"dijkstra", "No license is published for the method."}
        ] do
      test "with no license says so: #{id}" do
        region = Regions.washington_dc_serving(["fairfax", "art"])
        assert %{licenses: [], license_note: unquote(note)} = provider(region, unquote(id))
      end
    end

    test "with a license holds no note beside it" do
      assert %{licenses: [%{name: "Open Database License 1.0"}], license_note: nil} =
               provider(Region.definition(:washington_dc), "openstreetmap")
    end

    test "names its site by its host" do
      assert provider(Region.definition(:washington_dc), "protomaps").site ==
               %{name: "protomaps.com", url: "https://protomaps.com"}
    end

    test "known by its papers alone holds them and no site" do
      assert %{site: nil, works: [%{authors: "Urs Ramer"}, %{authors: "David H. Douglas" <> _}]} =
               provider(Region.definition(:washington_dc), "ramer-douglas-peucker")
    end
  end
end
