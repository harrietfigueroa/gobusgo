defmodule GobusgoWeb.WebAppManifestController do
  @moduledoc """
  Serves the web app manifest of the region the instance serves, which
  `GobusgoWeb.WebAppManifest` writes.

  The answer is `application/manifest+json` with `cache-control: public`
  and a strong `etag`, the quoted lowercase hexadecimal SHA-256 of the body,
  and a request that names that tag in `if-none-match` is answered `304`
  with no body. The route runs through no pipeline, so a request is answered
  whatever media types it accepts.
  """

  use Phoenix.Controller, formats: []

  alias Gobusgo.Config
  alias GobusgoWeb.WebAppManifest

  @content_type "application/manifest+json"

  @doc "Answers the manifest, or that the client holds it already."
  @spec show(Plug.Conn.t(), map()) :: Plug.Conn.t()
  def show(conn, _params) do
    {:ok, region} = Config.region()
    content = WebAppManifest.content(region)
    digest = Base.encode16(:crypto.hash(:sha256, content), case: :lower)
    etag = ~s(") <> digest <> ~s(")
    conn = conn |> put_resp_header("cache-control", "public") |> put_resp_header("etag", etag)

    if etag in get_req_header(conn, "if-none-match") do
      send_resp(conn, 304, "")
    else
      conn |> put_resp_content_type(@content_type, nil) |> send_resp(200, content)
    end
  end
end
