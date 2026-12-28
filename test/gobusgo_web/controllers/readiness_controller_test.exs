defmodule GobusgoWeb.ReadinessControllerTest do
  # Sends requests through the endpoint with Phoenix.ConnTest. The agency
  # view is filled the way the application fills it, from a stored response
  # that is processed, and the two route views are seeded with the records
  # their processors build. The tile archive process is given an archive by
  # `record/2`, built a chosen time before the request. Each test restarts the
  # application's views and the tile archive process, which are global state,
  # hence the non-async case. A tile process that is slow to answer, as while
  # it reads a large archive, is stood in for by a suspended one.
  use ExUnit.Case, async: false

  import Phoenix.ConnTest
  import Plug.Conn

  alias Gobusgo.Credits.Permission
  alias Gobusgo.Gtfs.FeedProgress
  alias Gobusgo.OneBusAway.AgencyBatch
  alias Gobusgo.OneBusAway.RawAgencyResponse
  alias Gobusgo.Transit.RoutePathView
  alias Gobusgo.Transit.RouteView
  alias Gobusgo.Region
  alias Gobusgo.Test.AppEnv
  alias Gobusgo.Test.Regions
  alias Gobusgo.Test.RouteViewSeeds
  alias Gobusgo.Transit.AgencyView
  alias Gobusgo.Writer
  alias GobusgoWeb.RouteStopTiles
  alias GobusgoWeb.RouteStopTiles.Build

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @endpoint GobusgoWeb.Endpoint
  @fixture_path Path.expand("../../fixtures/one_bus_away/agencies_with_coverage.json", __DIR__)
  @fixture_agency_ids ["1", "40", "77"]
  @fetched_at ~U[2026-10-02 03:15:00Z]
  @request_id "0199c4a2-7e1b-7a3f-9d20-000000000001"
  @problem_content_type "application/problem+json; charset=utf-8"
  @content_sha256 :crypto.hash(:sha256, "features")
  @current_age_seconds 60
  # The request reads the clock after the test does, so the age it reports is
  # at most this much more than the one the test recorded.
  @age_slack_seconds 5

  setup %{tmp_dir: tmp_dir} do
    AppEnv.isolate_data(tmp_dir)
    restart_views()
    on_exit(&restart_views/0)
  end

  defp restart_views do
    for child <- [AgencyView, RouteView, RoutePathView, RouteStopTiles, FeedProgress] do
      :ok = Supervisor.terminate_child(Gobusgo.Supervisor, child)
      {:ok, _pid} = Supervisor.restart_child(Gobusgo.Supervisor, child)
    end
  end

  defp note_attempted(feed_ids) do
    for feed_id <- feed_ids, do: :ok = FeedProgress.note_attempted(FeedProgress, feed_id)
  end

  defp record_tiles(age_seconds) do
    built_at = DateTime.add(DateTime.utc_now(), -age_seconds, :second)

    :ok =
      RouteStopTiles.record(RouteStopTiles, %{
        destination:
          RouteStopTiles.destination(%{built_at: built_at, content_sha256: @content_sha256}),
        content_sha256: @content_sha256,
        built_at: built_at
      })
  end

  defp stop_tiles, do: :ok = Supervisor.terminate_child(Gobusgo.Supervisor, RouteStopTiles)

  defp suspend_tiles, do: :ok = :sys.suspend(RouteStopTiles)

  defp fill_views(tmp_dir) do
    process_agencies(tmp_dir)
    seed_routes(%{"40" => ["40_a"]})
    RouteViewSeeds.route_path(RoutePathView, %{route_id: "40_a", fetched_at: @fetched_at})
  end

  defp assert_age(body, age_seconds) do
    assert body["tilesAgeSeconds"] >= age_seconds
    assert body["tilesAgeSeconds"] <= age_seconds + @age_slack_seconds
  end

  defp process_agencies(tmp_dir) do
    response = %{
      agencies: [],
      envelope: @fixture_path |> File.read!() |> JSON.decode!(),
      fetched_at: @fetched_at,
      host: "oba.example.test",
      http_status: 200,
      method: "GET"
    }

    stored = RawAgencyResponse.build(%{response: response, request_id: @request_id})
    :ok = Writer.write(Map.take(stored, [:destination, :content]), base_dir: tmp_dir)

    {:ok, _result} =
      AgencyBatch.process(stored.destination, read_options: [base_dir: tmp_dir])
  end

  defp seed_routes(route_ids_by_agency) do
    for agency_id <- @fixture_agency_ids do
      RouteViewSeeds.routes(RouteView, %{
        agency_id: agency_id,
        route_ids: Map.get(route_ids_by_agency, agency_id, []),
        fetched_at: @fetched_at
      })
    end
  end

  describe "GET /ready" do
    test "answers 503 problem details while the agency view has no fetch" do
      conn = get(build_conn(), "/ready")

      assert json_response(conn, 503) == %{
               "type" => "about:blank",
               "title" => "Service Unavailable",
               "status" => 503,
               "detail" => "No agency fetch is available yet.",
               "tiles" => "none"
             }

      assert get_resp_header(conn, "content-type") == [@problem_content_type]
      assert get_resp_header(conn, "retry-after") == ["5"]
    end

    test "answers 503 with the count of route items that have no attempt", %{tmp_dir: tmp_dir} do
      process_agencies(tmp_dir)
      seed_routes(%{"40" => ["40_a", "40_b"]})
      RouteViewSeeds.route_path(RoutePathView, %{route_id: "40_a", fetched_at: @fetched_at})

      conn = get(build_conn(), "/ready")

      assert json_response(conn, 503)["detail"] ==
               "1 route item has not been fetched yet."

      assert get_resp_header(conn, "retry-after") == ["5"]
    end

    test "answers 200 once every agency and every listed route has a fetch", %{
      tmp_dir: tmp_dir
    } do
      fill_views(tmp_dir)

      conn = get(build_conn(), "/ready")

      assert %{"status" => "ready"} = json_response(conn, 200)
      assert get_resp_header(conn, "content-type") == ["application/json; charset=utf-8"]
    end

    test "reports no tile archive while the process holds none", %{tmp_dir: tmp_dir} do
      fill_views(tmp_dir)

      conn = get(build_conn(), "/ready")

      assert json_response(conn, 200) == %{"status" => "ready", "tiles" => "none"}
    end

    for {tiles, age_seconds} <- [
          {"current", quote(do: @current_age_seconds)},
          {"stale", quote(do: Build.renewal_age_seconds() + @current_age_seconds)}
        ] do
      test "reports a #{tiles} tile archive with its age and stays ready", %{tmp_dir: tmp_dir} do
        fill_views(tmp_dir)
        age_seconds = unquote(age_seconds)
        record_tiles(age_seconds)

        body = build_conn() |> get("/ready") |> json_response(200)

        assert %{"status" => "ready", "tiles" => unquote(tiles)} = body
        assert_age(body, age_seconds)
      end
    end

    test "reports a tile archive whose name holds no build time as stale with no age", %{
      tmp_dir: tmp_dir
    } do
      fill_views(tmp_dir)

      :ok =
        RouteStopTiles.record(RouteStopTiles, %{
          destination: RouteStopTiles.prefix() <> "/dt=2026-10-05/other.pmtiles",
          content_sha256: @content_sha256,
          built_at: DateTime.utc_now()
        })

      conn = get(build_conn(), "/ready")

      assert json_response(conn, 200) == %{"status" => "ready", "tiles" => "stale"}
    end

    test "reports the tile archive while the views are filling, and stays 503" do
      stale_age_seconds = Build.renewal_age_seconds() + @current_age_seconds
      record_tiles(stale_age_seconds)

      conn = get(build_conn(), "/ready")
      body = json_response(conn, 503)

      assert %{"status" => 503, "detail" => "No agency fetch is available yet."} = body
      assert body["tiles"] == "stale"
      assert_age(body, stale_age_seconds)
      assert get_resp_header(conn, "retry-after") == ["5"]
    end

    for {state, silence} <- [
          {"does not answer in time", quote(do: suspend_tiles())},
          {"is not running", quote(do: stop_tiles())}
        ] do
      test "stays ready with no tile archive while the tile process #{state}", %{
        tmp_dir: tmp_dir
      } do
        fill_views(tmp_dir)
        unquote(silence)

        conn = get(build_conn(), "/ready")

        assert json_response(conn, 200) == %{"status" => "ready", "tiles" => "none"}
      end

      test "stays 503 while the views are filling and the tile process #{state}" do
        unquote(silence)

        conn = get(build_conn(), "/ready")

        assert %{"status" => 503, "tiles" => "none"} = json_response(conn, 503)
      end
    end

    test "is not logged" do
      assert GobusgoWeb.Endpoint.log_level(%Plug.Conn{request_path: "/ready"}) == false
    end

    for {region_name, detail} <- [
          puget_sound: "No agency fetch is available yet.",
          washington_dc: "3 transit feeds have not been attempted yet."
        ] do
      test "answers 503 under #{region_name} while no view holds a fetch" do
        AppEnv.put(:region, name: Atom.to_string(unquote(region_name)))

        conn = get(build_conn(), "/ready")

        assert json_response(conn, 503)["detail"] == unquote(detail)
        assert get_resp_header(conn, "retry-after") == ["5"]
      end
    end

    test "names the one feed of washington_dc that is left" do
      AppEnv.put(:region, name: "washington_dc")
      note_attempted(["fairfax", "art"])

      conn = get(build_conn(), "/ready")

      assert json_response(conn, 503)["detail"] == "1 transit feed has not been attempted yet."
    end

    test "waits for no feed of washington_dc whose provider is not permitted" do
      Regions.put(
        Regions.with_permissions(%{
          region: Region.definition(:washington_dc),
          id: "vre",
          permissions: Permission.every_use({:refused, ~D[2026-12-25]})
        })
      )

      note_attempted(["fairfax", "art"])

      conn = get(build_conn(), "/ready")

      assert json_response(conn, 200)["status"] == "ready"
    end

    test "answers ready under puget_sound while OneBusAway's data is not permitted" do
      Regions.put(
        Regions.with_permissions(%{
          region: Region.definition(:puget_sound),
          id: "onebusaway",
          permissions: Permission.every_use({:refused, ~D[2026-12-25]})
        })
      )

      conn = get(build_conn(), "/ready")

      assert json_response(conn, 200)["status"] == "ready"
    end

    test "answers ready under washington_dc once every feed was attempted, with the tile fields beside the status" do
      AppEnv.put(:region, name: "washington_dc")
      note_attempted(["fairfax", "art", "vre"])

      conn = get(build_conn(), "/ready")

      assert json_response(conn, 200) == %{"status" => "ready", "tiles" => "none"}
    end
  end
end
