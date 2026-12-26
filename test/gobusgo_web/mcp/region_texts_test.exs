defmodule GobusgoWeb.Mcp.RegionTextsTest do
  # Reads what the MCP server lists and serves under each region setting:
  # every live-data tool and resource description, and the documents of the
  # two apps, link the transit data terms only where the configured region
  # runs OneBusAway, and the trip planning tool's description gives an
  # intersection of the configured region as its example. The cases set the
  # application environment, which every process reads, so they run apart
  # from the concurrent tests and put the setting back.
  use ExUnit.Case, async: false

  alias Gobusgo.Credits
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region
  alias GobusgoWeb.Mcp.Resources
  alias GobusgoWeb.Mcp.Tools

  @terms_url TransitProviders.entry("onebusaway").links.usage_agreement.url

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

  @app_resources [Resources.TripApp, Resources.ArrivalsBoard]

  @plan_trip_examples %{puget_sound: "Pine and 3rd", washington_dc: "14th and U"}

  setup do
    configured = Application.fetch_env(:gobusgo, :region)

    on_exit(fn ->
      case configured do
        {:ok, env} -> Application.put_env(:gobusgo, :region, env)
        :error -> Application.delete_env(:gobusgo, :region)
      end
    end)
  end

  for region_name <- Region.names(), module <- @live_data_modules do
    test "#{inspect(module)} links the terms under #{region_name} only where it runs OneBusAway" do
      Application.put_env(:gobusgo, :region, name: Atom.to_string(unquote(region_name)))
      region = Region.definition(unquote(region_name))
      %{"description" => description} = unquote(module).definition()

      assert String.contains?(description, @terms_url) == Credits.serves?(region, :one_bus_away)
    end
  end

  for region_name <- Region.names(), module <- @app_resources do
    test "#{inspect(module)} reads a document under #{region_name} that links the terms only where it runs OneBusAway" do
      Application.put_env(:gobusgo, :region, name: Atom.to_string(unquote(region_name)))
      region = Region.definition(unquote(region_name))
      {:ok, html} = unquote(module).read()

      assert String.contains?(html, @terms_url) == Credits.serves?(region, :one_bus_away)
    end
  end

  for {region_name, example} <- @plan_trip_examples do
    test "Tools.PlanTrip gives an intersection of #{region_name} as its example and none of another region" do
      Application.put_env(:gobusgo, :region, name: Atom.to_string(unquote(region_name)))
      %{"description" => description} = Tools.PlanTrip.definition()
      other_examples = Map.values(Map.delete(@plan_trip_examples, unquote(region_name)))

      assert description =~ ~s(an intersection such as "#{unquote(example)}")
      refute Enum.any?(other_examples, &String.contains?(description, &1))
    end
  end

  test "Tools.PlanTrip keeps the Puget Sound description as it was before regions" do
    Application.put_env(:gobusgo, :region, name: "puget_sound")
    %{"description" => description} = Tools.PlanTrip.definition()

    assert description ==
             "Plans a public transit trip in the Puget Sound region between two places the rider " <>
               "names, as they said them: a stop, a place, a street address, or an intersection " <>
               "such as \"Pine and 3rd\". The rider's device finds the places and the journeys " <>
               "and shows them to the rider, who chooses one; the chosen journey comes back as " <>
               "context. When the app finds both ends itself, the journeys it found reach the " <>
               "model as context, and a journey the rider chooses replaces them. " <>
               ~s(Resolve a reference such as "there", "home", or "my office" to the place ) <>
               "the rider named earlier in the conversation. Pass only the words that name " <>
               "the place, and drop filler such as \"the bus stop by\". Never add a city, a " <>
               "state, a ZIP code, or any other word the rider did not use. When an end is " <>
               "missing, or names a kind of place rather than a place, such as \"somewhere " <>
               "to eat\" or \"the hospital\", ask the rider in the chat before calling." <>
               " When the rider names no " <>
               ~s(start or says only "here", leave from out or pass "here": the app uses the ) <>
               "device's location where the host allows it and otherwise asks the rider where they are."
  end
end
