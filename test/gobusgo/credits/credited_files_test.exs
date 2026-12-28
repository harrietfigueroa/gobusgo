defmodule Gobusgo.Credits.CreditedFilesTest do
  # Verifies that the files outside the server's code that state a provider's
  # name, link, credit, or license state the datastore's: the README, the
  # development guide, the public OpenAPI document, the credit the browser
  # shows under its search results, and the screen of the iOS app; and that
  # the README and the server guide say whether Lime's data is read. Each is
  # read as text.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits
  alias Gobusgo.Credits.Providers
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region
  alias GobusgoWeb.AppInfo

  @readme File.read!("README.md")
  @server_guide File.read!("docs/server.md")
  @development_guide File.read!("docs/development.md")
  @search_source File.read!("assets/js/where_to.js")
  @ios_screen File.read!("ios/Gobusgo/Gobusgo/SnapshotScreen.swift")
  @openapi "priv/openapi.json" |> File.read!() |> JSON.decode!()

  # The one license of an entry that has one.
  defp license(id) do
    [license] = Providers.entry(id).links.licenses
    license
  end

  defp readme_row(text) do
    rows = for "|" <> _rest = line <- String.split(@readme, "\n"), line =~ text, do: line
    assert [row] = rows, "README.md must hold one table row with #{text}"
    row
  end

  # The Swift string `name` holds between its triple quotes, each line that
  # ends in a backslash joined to the next, with the terms' name put in.
  defp swift_text(name, terms_name) do
    pattern = Regex.compile!("private let #{name} = \"\"\"\n(.*?)\n  \"\"\"", "s")
    [_match, text] = Regex.run(pattern, @ios_screen)

    text
    |> String.replace(~r/\\\n\s*/, "")
    |> String.replace("\\(termsName)", terms_name)
    |> String.trim()
  end

  # A credit as Markdown says it: its sentence with the terms linked, what the
  # provider requires, linked, and that it has not answered, where it has not.
  defp markdown(%{lead: lead, terms: terms, trail: trail} = credit) do
    sentence =
      case terms do
        nil -> lead
        %{name: name, url: url} -> "#{lead} [#{name}](#{url}) #{trail}"
      end

    required =
      case credit.required_credit do
        nil -> nil
        %{text: text, url: url} -> "[#{text}](#{url})."
      end

    Enum.reject([sentence, required, credit.unanswered], &is_nil/1)
  end

  describe "README.md" do
    test "links Lime's terms at their address and at no other address of Lime's" do
      %{url: url} = Providers.entry("lime").links.usage_agreement

      assert Regex.scan(~r{https://[a-z.]*li\.me[^\s>)|]*}, @readme) == [[url]]
    end

    test "names Lime's terms" do
      assert readme_row("Shared bikes and scooters") =~
               Providers.entry("lime").links.usage_agreement.name
    end

    test "says the shared bikes and scooters are off, as Lime's entry decides" do
      off = readme_row("Shared bikes and scooters") =~ "switched off"
      assert off == not Credits.servable?(Providers.entry("lime"))
    end

    test "links the terms of the Puget Sound region's transit data" do
      %{name: name, url: url} = TransitProviders.entry("onebusaway").links.usage_agreement
      assert readme_row("Transit schedules, vehicles") =~ "[#{name}](#{url})"
    end

    for %{id: id, name: name} <- Credits.served_transit(Region.definition(:washington_dc)) do
      test "links the site, the terms, and the required credit of #{name}" do
        %{links: links, credit: credit} = entry = TransitProviders.entry(unquote(id))
        row = readme_row("| #{unquote(name)}")

        for %{url: url} <-
              [%{url: links.site}, links.usage_agreement, credit] |> Enum.reject(&is_nil/1),
            do: assert(row =~ "](#{url})")

        assert row =~ "has not yet answered" == Credits.unanswered?(entry)
      end
    end

    for name <- ["Metrorail", "Metrobus"] do
      test "has no row for #{name}, which is not served" do
        refute @readme =~ unquote(name)
      end
    end

    test "credits OpenStreetMap with its credit, linked" do
      %{text: "© " <> holder, url: url} = Providers.entry("openstreetmap").credit
      assert readme_row("Basemap, places, and intersections") =~ "© [#{holder}](#{url})"
    end

    test "links the license of OpenStreetMap's data" do
      %{name: name, url: url} = license("openstreetmap")
      assert readme_row("Basemap, places, and intersections") =~ "[#{name}](#{url})"
    end

    test "links Protomaps" do
      %{name: name, links: %{site: site}} = Providers.entry("protomaps")
      assert readme_row("Basemap, places, and intersections") =~ "[#{name}](#{site})"
    end

    for %{id: id, name: name} <- Providers.of_source_family(:county_addresses) do
      test "links the terms of #{name}'s addresses" do
        %{url: url} = Providers.entry(unquote(id)).links.usage_agreement
        assert readme_row("Address points") =~ "](#{url})"
      end
    end

    for %{id: id, name: name} <- Providers.of_kind(:software) do
      test "states the licenses of #{name}" do
        %{links: %{licenses: licenses}} = Providers.entry(unquote(id))
        row = readme_row(unquote(name))
        for license <- licenses, do: assert(row =~ license.name)
      end
    end

    for %{id: id, name: name} <- Providers.of_kind(:algorithm) do
      test "links where #{name} is published" do
        %{links: %{site: site}, works: works} = Providers.entry(unquote(id))
        row = readme_row("| #{unquote(name)} |")
        for address <- [site | Enum.map(works, & &1.url)], do: assert(row =~ "](#{address})")
      end
    end
  end

  describe "docs/server.md" do
    test "says the shared bikes and scooters are off, as Lime's entry decides" do
      off = @server_guide =~ "| Shared bikes and scooters, switched off |"
      assert off == not Credits.servable?(Providers.entry("lime"))
    end
  end

  describe "docs/development.md" do
    test "links the license the places and intersection files are offered under" do
      %{name: name, url: url} = license("openstreetmap")
      assert @development_guide =~ "[#{name}](#{url})"
    end
  end

  describe "assets/js/where_to.js" do
    test "credits OpenStreetMap by its name, linked to the address of its credit" do
      %{name: name, credit: %{url: url}} = Providers.entry("openstreetmap")

      assert [[_line, link_text, href]] =
               Regex.scan(
                 ~r/export const OSM_CREDIT = .*linkText: "([^"]*)", href: "([^"]*)"/,
                 @search_source
               )

      assert {link_text, href} == {name, url}
    end
  end

  describe "ios/Gobusgo/Gobusgo/SnapshotScreen.swift" do
    test "states the credit of the Puget Sound region's transit data" do
      [credit] = AppInfo.transit_credits(Region.definition(:puget_sound), [])
      %{lead: lead, terms: %{name: name}, trail: trail} = credit

      assert @ios_screen =~ ~s(let termsName = "#{name}")
      assert swift_text("provision", name) == "#{lead} #{name} #{trail}"
    end

    test "links the terms of the Puget Sound region's transit data" do
      %{url: url} = TransitProviders.entry("onebusaway").links.usage_agreement

      assert @ios_screen =~ ~s("#{url}")
    end

    test "states the application's independence as the Puget Sound page does" do
      disclaimer = AppInfo.disclaimer(Region.definition(:puget_sound))

      assert swift_text("disclaimer", "") == disclaimer
    end
  end

  describe "priv/openapi.json" do
    test "states the credit of the Puget Sound region's transit data and links its terms" do
      [credit] = AppInfo.transit_credits(Region.definition(:puget_sound), [])
      %{lead: lead, terms: %{name: name, url: url}, trail: trail} = credit

      assert @openapi["info"]["description"] =~
               String.trim_leading(lead, "Transit data ") <> " [#{name}](#{url}) #{trail}"
    end

    for %{id: id, name: name} <- Credits.served_transit(Region.definition(:washington_dc)) do
      test "states the credit of #{name}" do
        credits = AppInfo.transit_credits(Region.definition(:washington_dc), [])
        credit = Enum.find(credits, &(&1.id == unquote(id)))

        for text <- markdown(credit), do: assert(@openapi["info"]["description"] =~ text)
      end
    end

    for {place, path} <- [
          {"the Agencies tag", quote(do: ["tags", Access.at(0), "externalDocs"])},
          {"the routing manifest", ["paths", "/api/routing/manifest", "get", "externalDocs"]}
        ] do
      test "links the transit data terms from #{place}" do
        %{name: name, url: url} = TransitProviders.entry("onebusaway").links.usage_agreement

        assert get_in(@openapi, unquote(path)) == %{"description" => name, "url" => url}
      end
    end

    for schema <- ["IntersectionsManifest", "WalkGraphManifest"] do
      test "states the credit and the license of the #{schema}" do
        %{"attribution" => attribution, "license" => %{"properties" => stated}} =
          @openapi["components"]["schemas"][unquote(schema)]["properties"]

        %{name: name, url: url} = license("openstreetmap")

        assert attribution["const"] == Providers.entry("openstreetmap").credit.text
        assert {stated["name"]["const"], stated["url"]["const"]} == {name, url}
      end
    end
  end
end
