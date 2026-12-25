defmodule GobusgoWeb.Mcp.TripAppDocument do
  @moduledoc """
  The HTML document of the trip planner app, written from the origin its
  files are served from, the addresses of its bundle and stylesheet, and the
  credits the data carries. Everything here is pure.

  The document holds no script of its own: it loads the one bundle and the
  one stylesheet from the origin, and names the origin in `data-file-origin`
  so the bundle fetches the routing, places, address, and intersection files
  from the same place. It names the region's search center in
  `data-search-center`, the JSON of `{lat, lon}` the app's search ranks by
  until it knows an end or the rider's position. The credits are text the
  server writes, from `GobusgoWeb.AppInfo`, the source the Settings tab
  reads them from.

  The credits follow the region the document is for, as the Settings tab's
  do: those of the transit providers and of the counties whose addresses
  the region serves, and the OpenStreetMap credit everywhere.
  """

  alias Gobusgo.Region
  alias GobusgoWeb.AppInfo
  alias GobusgoWeb.Mcp.TransitCredits

  @title "Trip planner"

  @doc "The title of the document, which names no agency."
  @spec title() :: String.t()
  def title, do: @title

  @doc """
  The document for `files` and `region`: `origin`, the scheme and host the
  files are served from, `script_path`, and `stylesheet_path`, each a path
  that begins with a slash, and `region`, the region whose credits and
  search center it carries.
  """
  @spec render(%{
          origin: String.t(),
          script_path: String.t(),
          stylesheet_path: String.t(),
          region: Region.t()
        }) :: String.t()
  def render(%{
        origin: origin,
        script_path: script_path,
        stylesheet_path: stylesheet_path,
        region: region
      }) do
    """
    <!doctype html>
    <html lang="en">
    <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>#{escape(@title)}</title>
    <link rel="stylesheet" href="#{escape(origin <> stylesheet_path)}">
    <script defer src="#{escape(origin <> script_path)}"></script>
    </head>
    <body class="bg-white text-slate-900" data-file-origin="#{escape(origin)}" data-search-center="#{escape(JSON.encode!(region.search_center))}">
    <main id="mcp-trip-app" class="mcp-trip-app">
    <noscript><p>The trip planner needs scripts.</p></noscript>
    </main>
    <footer class="mcp-trip-credits">
    #{credits(region)}
    </footer>
    </body>
    </html>
    """
  end

  defp credits(%Region{} = region) do
    intersections = AppInfo.intersection_source()
    copyright = AppInfo.map_data_terms()

    osm_credit =
      ~s(<p>Places and street intersections © #{escape(intersections.credit)}, under the ) <>
        ~s(#{TransitCredits.link(intersections.license)}. ) <>
        ~s(#{TransitCredits.link(copyright)}</p>)

    paragraphs = TransitCredits.html(region) ++ [osm_credit] ++ address_credits(region)
    Enum.join(paragraphs, "\n")
  end

  defp address_credits(region) do
    case AppInfo.address_sources(region) do
      [] ->
        []

      sources ->
        credits =
          Enum.map_join(sources, "; ", fn %{operator: operator, terms: terms} ->
            "#{escape(operator)}, #{TransitCredits.link(terms)}"
          end)

        [~s(<p>Street addresses: #{credits}</p>)]
    end
  end

  defp escape(text) do
    text |> Phoenix.HTML.html_escape() |> Phoenix.HTML.safe_to_string()
  end
end
