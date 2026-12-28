defmodule GobusgoWeb.CreditedProvidersTest do
  # Verifies what the credits popup lists, as a pure function of a region and
  # the agencies it is given: the groups and the names under each, that a
  # provider held back is in none, that an agency whose data a provider
  # serves has an entry of its own and one that is a provider has one entry,
  # and what an entry says of its terms, its licenses, and a permission that
  # was asked for and not given. The regions are values, so nothing here
  # reads a setting.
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

  @metro %{id: "1", name: "Metro Transit", url: "https://metro.example.test/about"}
  @sound %{id: "40", name: "Sound Transit", url: "http://sound.example.test"}

  defp names(region) do
    for %{title: title, providers: providers} <- CreditedProviders.groups(region, []),
        do: {title, Enum.map(providers, & &1.name)}
  end

  # The entries under the transit heading, which must be the first group.
  defp transit(region, agencies) do
    [%{kind: :transit, providers: providers} | _rest] =
      CreditedProviders.groups(region, agencies)

    providers
  end

  # The entry of `agency` in Puget Sound.
  defp agency_entry(agency) do
    [_onebusaway, entry] = transit(Region.definition(:puget_sound), [agency])
    entry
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
      [%{providers: [onebusaway | _agencies]} | _rest] =
        CreditedProviders.groups(Region.definition(:puget_sound), [@metro])

      assert onebusaway.statement ==
               ~s(Transit data is provided on an "as is" basis by the following transit ) <>
                 "agencies: Metro Transit, under the Transit Data Terms of Use of Sound " <>
                 "Transit's Open Transit Data program, and served by OneBusAway."
    end
  end

  describe "the agencies whose data a provider serves" do
    test "follow the provider, by name and then by identifier" do
      agencies = [
        @sound,
        %{@metro | id: "3"},
        @metro,
        %{id: "95", name: "Amtrak", url: "https://amtrak.example.test"}
      ]

      entries = transit(Region.definition(:puget_sound), agencies)

      assert Enum.map(entries, &{&1.id, &1.name}) == [
               {"onebusaway", "OneBusAway"},
               {"agency-95", "Amtrak"},
               {"agency-1", "Metro Transit"},
               {"agency-3", "Metro Transit"},
               {"agency-40", "Sound Transit"}
             ]
    end

    test "leave the provider alone while there are none" do
      assert [%{name: "OneBusAway"}] = transit(Region.definition(:puget_sound), [])
    end

    test "are under the transit heading alone" do
      region = Region.definition(:puget_sound)
      [_transit | with_agencies] = CreditedProviders.groups(region, [@metro, @sound])
      [_transit | without_agencies] = CreditedProviders.groups(region, [])

      assert with_agencies == without_agencies
    end

    test "say which provider their data comes through and under which terms" do
      assert agency_entry(@metro).statement ==
               "This agency's data comes through OneBusAway and is provided under the " <>
                 "Transit Data Terms of Use."
    end

    test "link the provider's usage agreement" do
      assert agency_entry(@metro).usage_agreement ==
               TransitProviders.entry("onebusaway").links.usage_agreement
    end

    for {scheme, url} <- [
          {"https", "https://metro.example.test/about"},
          {"http", "http://metro.example.test/about"}
        ] do
      test "link the website of their record, named by its host: #{scheme}" do
        url = unquote(url)

        assert agency_entry(%{@metro | url: url}).site ==
                 %{name: "metro.example.test", url: url}
      end
    end

    for {address, url} <- [
          {"no address", ""},
          {"a script", "javascript:alert(1)"},
          {"a script written as a web address", "javascript://metro.example.test/%0Aalert(1)"},
          {"a data address", "data:text/html,<script>alert(1)</script>"},
          {"an address with no scheme", "//metro.example.test"},
          {"an address with no host", "https:///about"},
          {"a text that is no address", "https://metro example test"}
        ] do
      test "link no website for #{address}" do
        assert agency_entry(%{@metro | url: unquote(url)}).site == nil
      end
    end

    test "have no entry where no provider serves the data of others" do
      agency = %{id: "ferry", name: "Ferry", url: "https://ferry.example.test"}
      region = Regions.washington_dc_with_fairfax()

      assert [%{id: "fairfax"}] = transit(region, [agency])
    end
  end

  describe "an agency that is a listed provider" do
    setup do
      fairfax = %{id: "fairfax", name: "Fairfax Connector", url: "https://feed.example.test"}
      %{fairfax: fairfax}
    end

    test "shows once, with its provider entry's details", %{fairfax: fairfax} do
      region = Regions.washington_dc_with_fairfax()

      assert transit(region, [fairfax]) == transit(region, [])
    end

    test "shows once beside a provider of other agencies' data", %{fairfax: fairfax} do
      region = Regions.washington_dc_with_fairfax()
      onebusaway = TransitProviders.entry("onebusaway")
      region = %{region | providers: [onebusaway | region.providers]}

      assert Enum.map(transit(region, [@metro, fairfax]), & &1.id) ==
               ["onebusaway", "fairfax", "agency-1"]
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
