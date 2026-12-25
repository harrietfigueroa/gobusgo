defmodule Gobusgo.Credits.CreditedFilesTest do
  # Verifies that the files outside the server's code that state a provider's
  # name, link, credit, or license state the datastore's: the README, the
  # development guide, the public OpenAPI document, and the credit the
  # browser shows under its search results. Each is read as text.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits.Providers

  @readme File.read!("README.md")
  @development_guide File.read!("docs/development.md")
  @search_source File.read!("assets/js/where_to.js")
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

  describe "README.md" do
    test "links Lime's terms at their address and at no other address of Lime's" do
      %{url: url} = Providers.entry("lime").links.usage_agreement

      assert Regex.scan(~r{https://[a-z.]*li\.me[^\s>)|]*}, @readme) == [[url]]
    end

    test "names Lime's terms" do
      assert readme_row("Shared bikes and scooters") =~
               Providers.entry("lime").links.usage_agreement.name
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

  describe "priv/openapi.json" do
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
