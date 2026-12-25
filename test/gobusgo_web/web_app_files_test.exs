defmodule GobusgoWeb.WebAppFilesTest do
  # Sends requests for the web app manifest, its icons, and the service
  # worker through the endpoint with Phoenix.ConnTest. The manifest is
  # written for the configured region, so the cases that set the region put
  # the setting back; the icons are checked in; the service worker is built,
  # so a stand-in is written where the build writes it when no build has, and
  # removed afterwards. The stand-in and the region are global state, hence
  # the non-async case.
  use ExUnit.Case, async: false

  import Phoenix.ConnTest
  import Plug.Conn

  alias Gobusgo.Region
  alias GobusgoWeb.WebAppManifest

  @moduletag capture_log: true

  @endpoint GobusgoWeb.Endpoint
  @stand_in "self.addEventListener(\"fetch\", () => {})\n"
  @manifest_path "/manifest.webmanifest"
  @puget_sound_path Path.expand("../fixtures/web_app/puget_sound.webmanifest", __DIR__)

  setup do
    configured = Application.fetch_env(:gobusgo, :region)

    on_exit(fn ->
      case configured do
        {:ok, env} -> Application.put_env(:gobusgo, :region, env)
        :error -> Application.delete_env(:gobusgo, :region)
      end
    end)
  end

  setup do
    path = Application.app_dir(:gobusgo, "priv/static/sw.js")

    if File.exists?(path) do
      :ok
    else
      File.write!(path, @stand_in)
      on_exit(fn -> File.rm!(path) end)
    end
  end

  defp manifest do
    build_conn() |> get("/manifest.webmanifest") |> response(200) |> JSON.decode!()
  end

  describe "GET /manifest.webmanifest" do
    test "answers as a web app manifest" do
      conn = get(build_conn(), "/manifest.webmanifest")

      assert get_resp_header(conn, "content-type") == ["application/manifest+json"]
    end

    test "answers Puget Sound's manifest byte for byte as the file it was checked in as" do
      Application.put_env(:gobusgo, :region, name: "puget_sound")

      assert build_conn() |> get(@manifest_path) |> response(200) ==
               File.read!(@puget_sound_path)
    end

    for region_name <- Region.names() do
      test "answers the #{region_name} region's manifest under that region's setting" do
        Application.put_env(:gobusgo, :region, name: Atom.to_string(unquote(region_name)))
        content = WebAppManifest.content(Region.definition(unquote(region_name)))

        assert build_conn() |> get(@manifest_path) |> response(200) == content
      end
    end

    test "lets a shared cache keep it" do
      conn = get(build_conn(), @manifest_path)

      assert get_resp_header(conn, "cache-control") == ["public"]
    end

    test "tags the body with its SHA-256 as a strong etag" do
      conn = get(build_conn(), @manifest_path)

      digest = Base.encode16(:crypto.hash(:sha256, conn.resp_body), case: :lower)
      assert get_resp_header(conn, "etag") == [~s(") <> digest <> ~s(")]
    end

    test "answers 304 with no body to a request that names the current tag" do
      [etag] = build_conn() |> get(@manifest_path) |> get_resp_header("etag")

      conn = build_conn() |> put_req_header("if-none-match", etag) |> get(@manifest_path)

      assert conn.status == 304
      assert conn.resp_body == ""
    end

    test "answers 200 to a request that names another tag" do
      conn = build_conn() |> put_req_header("if-none-match", ~s("other")) |> get(@manifest_path)

      assert conn.status == 200
    end

    test "answers HEAD with the headers of GET and no body" do
      get_conn = get(build_conn(), @manifest_path)
      head_conn = head(build_conn(), @manifest_path)

      assert head_conn.status == 200
      assert head_conn.resp_body == ""
      assert get_resp_header(head_conn, "etag") == get_resp_header(get_conn, "etag")
      assert get_resp_header(head_conn, "content-type") == ["application/manifest+json"]
    end

    test "answers whatever media types the request accepts" do
      conn = build_conn() |> put_req_header("accept", "text/html") |> get(@manifest_path)

      assert conn.status == 200
    end

    test "is not logged" do
      assert GobusgoWeb.Endpoint.log_level(%Plug.Conn{request_path: @manifest_path}) == false
    end

    test "opens the vehicle page in a window of its own, with the whole site in scope" do
      assert %{"start_url" => "/vehicles", "scope" => "/", "display" => "standalone"} = manifest()
    end

    test "names the application" do
      assert %{"name" => "Gobusgo", "short_name" => "Gobusgo"} = manifest()
    end

    test "names a theme and a background color" do
      assert %{"theme_color" => "#" <> _theme, "background_color" => "#" <> _background} =
               manifest()
    end

    test "launches on the dark theme's page color" do
      %{"dark" => dark} = "assets/js/theme_colors.json" |> File.read!() |> JSON.decode!()

      assert manifest()["background_color"] == dark
    end

    for size <- ["192x192", "512x512"] do
      test "names an icon of #{size}" do
        icons = manifest()["icons"]

        assert Enum.any?(icons, &(&1["sizes"] == unquote(size) and &1["purpose"] == "any"))
      end
    end

    test "names a maskable icon" do
      assert Enum.any?(manifest()["icons"], &(&1["purpose"] == "maskable"))
    end

    test "names icons the endpoint serves as PNG images" do
      for %{"src" => src} <- manifest()["icons"] do
        conn = get(build_conn(), src)

        assert conn.status == 200, src
        assert get_resp_header(conn, "content-type") == ["image/png"], src
      end
    end
  end

  describe "GET /icons/apple-touch-icon.png" do
    test "answers a PNG image" do
      conn = get(build_conn(), "/icons/apple-touch-icon.png")

      assert conn.status == 200
      assert get_resp_header(conn, "content-type") == ["image/png"]
    end
  end

  describe "GET /sw.js" do
    test "answers the service worker as JavaScript" do
      conn = get(build_conn(), "/sw.js")

      assert conn.status == 200
      assert [content_type] = get_resp_header(conn, "content-type")
      assert content_type =~ "javascript"
    end

    test "has a cache revalidate the service worker on every use" do
      conn = get(build_conn(), "/sw.js")

      assert get_resp_header(conn, "cache-control") == ["no-cache"]
    end
  end
end
