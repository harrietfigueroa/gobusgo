defmodule GobusgoWeb.Mcp.RegionTextsTest do
  # Reads what the MCP server lists and serves under each region setting:
  # every live-data tool and resource description, and the documents of the
  # two apps, link the transit data terms only where the configured region
  # runs OneBusAway. The cases set the application environment, which every
  # process reads, so they run apart from the concurrent tests and put the
  # setting back.
  use ExUnit.Case, async: false

  alias Gobusgo.Region
  alias GobusgoWeb.AppInfo
  alias GobusgoWeb.Mcp.Resources
  alias GobusgoWeb.Mcp.Tools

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

      assert String.contains?(description, AppInfo.terms().url) ==
               :one_bus_away in region.source_families
    end
  end

  for region_name <- Region.names(), module <- @app_resources do
    test "#{inspect(module)} reads a document under #{region_name} that links the terms only where it runs OneBusAway" do
      Application.put_env(:gobusgo, :region, name: Atom.to_string(unquote(region_name)))
      region = Region.definition(unquote(region_name))
      {:ok, html} = unquote(module).read()

      assert String.contains?(html, AppInfo.terms().url) ==
               :one_bus_away in region.source_families
    end
  end
end
