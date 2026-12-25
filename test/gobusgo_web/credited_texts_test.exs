defmodule GobusgoWeb.CreditedTextsTest do
  # Pins the texts in which the server states a credit, terms, or a license,
  # for each region: the info panel, the credits popup with agencies and
  # with none, what the MCP endpoint says of itself and of its tools and
  # resources, the documents of the two MCP apps, the map's attribution, and
  # the notice and the license parts of the published manifests. Each is
  # rendered or published and compared, byte for byte,
  # with a file under test/fixtures/credited_texts/, one directory per
  # region. The region, the public host, and the commit are application
  # settings, hence the non-async case.
  #
  # `mix test --only write_expected_credited_texts` writes the files from what
  # the surfaces state now, for a change that means to alter them; read their
  # diff before committing it. The tag is excluded from every other run, one
  # of `write_expected` included.
  use ExUnit.Case, async: false

  import Phoenix.ConnTest
  import Phoenix.LiveViewTest
  import Plug.Conn

  alias Gobusgo.Deleter
  alias Gobusgo.Intersections
  alias Gobusgo.Places
  alias Gobusgo.Reader
  alias Gobusgo.Region
  alias Gobusgo.Test.AppEnv
  alias Gobusgo.Test.IntersectionFixture
  alias Gobusgo.Test.PlaceFixture
  alias Gobusgo.Test.WalkGraphFixture
  alias Gobusgo.WalkGraph
  alias Gobusgo.Writer
  alias GobusgoWeb.AppInfoPanel
  alias GobusgoWeb.CreditsDialog

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @endpoint GobusgoWeb.Endpoint
  @expected_directory Path.expand("../fixtures/credited_texts", __DIR__)

  @built_at ~U[2026-11-10 22:00:00Z]
  @source_date "2026-11-08T21:21:00Z"
  @protocol_version "2025-11-25"
  @public_host "gobusgo.example"
  @revision "0123456789abcdef0123456789abcdef01234567"

  @agencies [
    %{id: "1", name: "Metro Transit", url: "https://metro.example.test/about"},
    %{id: "40", name: "Sound Transit", url: ""}
  ]
  @bounds %{"south" => 47.0, "west" => -123.0, "north" => 48.0, "east" => -122.0}
  @basemap_manifest %{
    "snapshot" => "20261004",
    "archives" => [%{"name" => "basemap-20261004-01.pmtiles", "bounds" => @bounds}],
    "agencies" => []
  }

  # Each file of a region's directory, with the surface whose text it holds.
  @surfaces [
    {"info_panel.html", :info_panel},
    {"credits_popup.html", :credits_popup},
    {"credits_popup_with_agencies.html", :credits_popup_with_agencies},
    {"map_attribution.html", :map_attribution},
    {"mcp_instructions.text", :mcp_instructions},
    {"mcp_tool_descriptions.text", :mcp_tool_descriptions},
    {"mcp_resource_descriptions.text", :mcp_resource_descriptions},
    {"mcp_arrivals_board.html", :mcp_arrivals_board},
    {"mcp_trip_app.html", :mcp_trip_app},
    {"places_notice.text", :places_notice},
    {"places_manifest_license.text", :places_manifest_license},
    {"intersections_manifest_license.text", :intersections_manifest_license},
    {"walk_graph_manifest_license.text", :walk_graph_manifest_license}
  ]

  setup %{tmp_dir: tmp_dir} do
    AppEnv.put(:basemap, dir: tmp_dir)
    AppEnv.put(:donation, [])
    AppEnv.put(:public, host: @public_host, required: true)
    AppEnv.put(:revision, revision: @revision)
    AppEnv.put(:shared_vehicles, [])
    File.write!(Path.join(tmp_dir, "manifest.json"), JSON.encode!(@basemap_manifest))
  end

  for region_name <- Region.names(), {file_name, surface} <- @surfaces do
    test "the #{region_name} region states the same #{surface}", %{tmp_dir: tmp_dir} do
      put_region(unquote(region_name))
      text = text(unquote(surface), tmp_dir)

      assert text == File.read!(expected_path(unquote(region_name), unquote(file_name)))
    end
  end

  for region_name <- Region.names() do
    @tag :write_expected_credited_texts
    test "writes the expected files of the #{region_name} region", %{tmp_dir: tmp_dir} do
      put_region(unquote(region_name))

      for {file_name, surface} <- @surfaces do
        path = expected_path(unquote(region_name), file_name)
        File.mkdir_p!(Path.dirname(path))
        File.write!(path, text(surface, tmp_dir))
      end
    end
  end

  defp put_region(region_name), do: AppEnv.put(:region, name: Atom.to_string(region_name))

  defp expected_path(region_name, file_name),
    do: Path.join([@expected_directory, Atom.to_string(region_name), file_name])

  defp text(:info_panel, _tmp_dir) do
    {:ok, region} = Gobusgo.Config.region()
    render_component(&AppInfoPanel.content/1, offline_archive: nil, region: region)
  end

  defp text(:credits_popup, _tmp_dir), do: credits_popup([])
  defp text(:credits_popup_with_agencies, _tmp_dir), do: credits_popup(@agencies)

  defp text(:map_attribution, _tmp_dir) do
    {:ok, _view, html} = live(build_conn(), "/vehicles")

    [attribution] =
      html
      |> LazyHTML.from_document()
      |> LazyHTML.query("[data-attribution]")
      |> LazyHTML.attribute("data-attribution")

    attribution
  end

  defp text(:mcp_instructions, _tmp_dir) do
    %{"instructions" => instructions} =
      rpc("initialize", %{
        "protocolVersion" => @protocol_version,
        "capabilities" => %{},
        "clientInfo" => %{"name" => "test", "version" => "1"}
      })

    instructions
  end

  defp text(:mcp_tool_descriptions, _tmp_dir) do
    %{"tools" => tools} = rpc("tools/list", %{})
    descriptions(tools, "name")
  end

  defp text(:mcp_resource_descriptions, _tmp_dir) do
    %{"resources" => resources} = rpc("resources/list", %{})
    descriptions(resources, "uri")
  end

  defp text(:mcp_arrivals_board, _tmp_dir), do: resource("ui://gobusgo/arrivals-board")

  # The search center is JSON of a map whose keys follow the order the
  # virtual machine created their atoms in, which differs between runs, and it
  # states no credit, so its attribute is left out.
  defp text(:mcp_trip_app, _tmp_dir) do
    document = resource("ui://gobusgo/plan-trip")
    without_center = String.replace(document, ~r/ data-search-center="[^"]*"/, "")
    assert without_center != document
    without_center
  end

  defp text(:places_notice, tmp_dir) do
    publish_places(tmp_dir)
    File.read!(Path.join(tmp_dir, "places/NOTICE.txt"))
  end

  defp text(:places_manifest_license, tmp_dir) do
    publish_places(tmp_dir)
    tmp_dir |> Path.join("places/manifest.json") |> File.read!() |> license_parts()
  end

  defp text(:intersections_manifest_license, tmp_dir) do
    request = %{
      source_date: @source_date,
      streets: IntersectionFixture.streets(),
      intersection_count: 5,
      built_at: @built_at
    }

    {:ok, published} = Intersections.Publication.publish(request, storage(tmp_dir))
    tmp_dir |> Path.join(published.manifest_destination) |> File.read!() |> license_parts()
  end

  defp text(:walk_graph_manifest_license, tmp_dir) do
    pieces =
      for %{class: class, points: points} <- WalkGraphFixture.pieces(:west) do
        {class, for({lat, lon} <- points, into: <<>>, do: <<lat::signed-32, lon::signed-32>>)}
      end

    request = %{
      source_date: @source_date,
      tiles: %{{4_761, -8_156} => pieces},
      built_at: @built_at
    }

    {:ok, published} = WalkGraph.Publication.publish(request, storage(tmp_dir))
    tmp_dir |> Path.join(published.manifest_destination) |> File.read!() |> license_parts()
  end

  defp credits_popup(agencies) do
    {:ok, region} = Gobusgo.Config.region()
    render_component(&CreditsDialog.dialog/1, agencies: agencies, region: region)
  end

  defp rpc(method, params) do
    message = %{"jsonrpc" => "2.0", "id" => 1, "method" => method, "params" => params}

    conn =
      build_conn()
      |> put_req_header("accept", "application/json, text/event-stream")
      |> put_req_header("content-type", "application/json")
      |> put_req_header("mcp-protocol-version", @protocol_version)
      |> post("/mcp", JSON.encode!(message))

    %{"result" => result} = conn |> response(200) |> JSON.decode!()
    result
  end

  defp resource(uri) do
    %{"contents" => [%{"text" => text}]} = rpc("resources/read", %{"uri" => uri})
    text
  end

  # Each entry's `key` on a line of its own over its description, with a
  # blank line between entries, in the order the endpoint lists them.
  defp descriptions([_entry | _rest] = entries, key) do
    Enum.map_join(entries, "\n", fn %{"description" => description} = entry ->
      Map.fetch!(entry, key) <> "\n" <> description <> "\n"
    end)
  end

  defp publish_places(tmp_dir) do
    request = %{source_date: @source_date, places: PlaceFixture.places(), built_at: @built_at}
    {:ok, _published} = Places.Publication.publish(request, storage(tmp_dir))
  end

  defp storage(tmp_dir) do
    [
      read_options: [backend: Reader.LocalFile, base_dir: tmp_dir],
      write_options: [backend: Writer.LocalFile, base_dir: tmp_dir],
      delete_options: [backend: Deleter.LocalFile, base_dir: tmp_dir]
    ]
  end

  # The manifest's own bytes of its credit and its license, each on a line of
  # its own. The rest of a manifest names hashes and sizes of gzip streams,
  # which follow the zlib that wrote them.
  defp license_parts(manifest) do
    parts = Regex.scan(~r/"attribution":"[^"]*"|"license":\{[^}]*\}/, manifest)
    assert parts != []
    Enum.map_join(parts, fn [part] -> part <> "\n" end)
  end
end
