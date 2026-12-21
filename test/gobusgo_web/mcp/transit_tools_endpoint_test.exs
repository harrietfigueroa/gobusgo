defmodule GobusgoWeb.Mcp.TransitToolsEndpointTest do
  # Sends requests through the endpoint with Phoenix.ConnTest, the way an MCP
  # client does, to the registry the application is configured with, over
  # the application's global views, which the test fills with
  # Gobusgo.Test.TransitSeeds, and under each region setting, hence the
  # non-async case.
  use ExUnit.Case, async: false

  import Phoenix.ConnTest
  import Plug.Conn

  alias Gobusgo.Test.TransitSeeds
  alias GobusgoWeb.Mcp.StopHolds

  @moduletag capture_log: true

  @endpoint GobusgoWeb.Endpoint
  @legacy "2025-11-25"
  @transit_tool_names ["alerts", "arrivals", "arrivals_board", "find", "route", "vehicles"]
  @transit_resource_uris [
    "gobusgo://api/agencies",
    "gobusgo://api/routing/manifest",
    "ui://gobusgo/arrivals-board"
  ]

  setup do
    TransitSeeds.restart_views()

    on_exit(fn ->
      Enum.each(StopHolds.held_stop_ids(), &StopHolds.release/1)
      TransitSeeds.restart_views()
    end)

    :ok = TransitSeeds.agencies([{"1", "Metro Transit"}])
    :ok = TransitSeeds.routes("1", [{"1_100", "8", "Seattle Center - Capitol Hill"}])
    :ok = TransitSeeds.stops("1_100", [{"1_1", "Capitol Hill Station", "300"}])
    :ok = TransitSeeds.vehicles("1", [{"1_a", "1_100"}])
  end

  defp rpc(method, params) do
    message = %{"jsonrpc" => "2.0", "id" => 1, "method" => method, "params" => params}

    conn =
      build_conn()
      |> put_req_header("accept", "application/json, text/event-stream")
      |> put_req_header("content-type", "application/json")
      |> put_req_header("mcp-protocol-version", @legacy)
      |> post("/mcp", JSON.encode!(message))

    assert conn.status == 200
    JSON.decode!(conn.resp_body)
  end

  defp call(name, arguments) do
    rpc("tools/call", %{"name" => name, "arguments" => arguments})
  end

  for region_name <- Gobusgo.Region.names() do
    test "lists the six transit tools under #{region_name}, each with an output schema" do
      Gobusgo.Test.AppEnv.put(:region, name: Atom.to_string(unquote(region_name)))
      assert %{"result" => %{"tools" => tools}} = rpc("tools/list", %{})

      transit_tools = for tool <- tools, tool["name"] in @transit_tool_names, do: tool
      assert Enum.map(transit_tools, & &1["name"]) == @transit_tool_names
      assert Enum.all?(transit_tools, &is_map(&1["outputSchema"]))
    end

    test "lists the trip planning tool under #{region_name} with that region's description" do
      Gobusgo.Test.AppEnv.put(:region, name: Atom.to_string(unquote(region_name)))
      region = Gobusgo.Region.definition(unquote(region_name))
      assert %{"result" => %{"tools" => tools}} = rpc("tools/list", %{})

      [plan_trip] = for tool <- tools, tool["name"] == "plan_trip", do: tool
      assert plan_trip["description"] == GobusgoWeb.Mcp.Tools.PlanTrip.description(region)
    end
  end

  test "lists the two transit resources and the arrivals board" do
    assert %{"result" => %{"resources" => resources}} = rpc("resources/list", %{})

    uris =
      for resource <- resources, resource["uri"] in @transit_resource_uris, do: resource["uri"]

    assert uris == @transit_resource_uris
  end

  test "reads the agencies resource" do
    assert %{"result" => %{"contents" => [%{"text" => text}]}} =
             rpc("resources/read", %{"uri" => "gobusgo://api/agencies"})

    assert %{"data" => [%{"id" => "1"}]} = JSON.decode!(text)
  end

  test "calls find" do
    assert %{"result" => %{"structuredContent" => %{"data" => %{"stops" => [%{"id" => "1_1"}]}}}} =
             call("find", %{"query" => "capitol"})
  end

  test "calls route" do
    :ok = TransitSeeds.route_path("1_100", [{"Capitol Hill", ["1_1"]}])

    assert %{
             "result" => %{
               "structuredContent" => %{
                 "data" => %{"directions" => [%{"stops" => [%{"id" => "1_1"}]}]}
               }
             }
           } = call("route", %{"routeId" => "1_100"})
  end

  test "calls vehicles" do
    assert %{"result" => %{"structuredContent" => %{"data" => %{"vehicles" => [%{"id" => _id}]}}}} =
             call("vehicles", %{"agency" => ["1"]})
  end

  test "calls alerts for a route with an alert" do
    :ok =
      Gobusgo.Test.TransitSeeds.vehicle_situations("1", [
        %{
          id: "1_detour",
          summary: "Detour",
          description: nil,
          url: nil,
          reason: nil,
          creation_time_ms: nil,
          active_windows: [],
          affects: [%{agency_id: "1", route_id: "1_100", stop_id: nil}]
        }
      ])

    assert %{
             "result" => %{
               "structuredContent" => %{"data" => %{"alerts" => [%{"id" => "1_detour"}]}}
             }
           } = call("alerts", %{"route" => ["1_100"]})
  end

  test "answers a call to alerts with neither route nor stop as a tool error" do
    assert %{"result" => %{"isError" => true}} = call("alerts", %{})
  end

  test "calls arrivals for a stop with no fetch" do
    assert %{"result" => %{"structuredContent" => %{"data" => %{"status" => "fetching"}}}} =
             call("arrivals", %{"stopId" => "1_1"})
  end

  test "calls arrivals_board for a stop with no fetch, with the stop's name" do
    assert %{
             "result" => %{
               "structuredContent" => %{
                 "data" => %{"status" => "fetching", "stopName" => "Capitol Hill Station"}
               }
             }
           } = call("arrivals_board", %{"stopId" => "1_1"})
  end

  test "answers invalid params for a call whose arguments do not match" do
    assert %{"error" => %{"code" => -32_602}} = call("arrivals", %{})
    assert %{"error" => %{"code" => -32_602}} = call("vehicles", %{"agency" => "1"})
  end

  test "answers a tool error as a result flagged isError" do
    too_many = for number <- 1..51, do: "agency-#{number}"

    assert %{"result" => %{"isError" => true}} = call("vehicles", %{"agency" => too_many})
  end
end
