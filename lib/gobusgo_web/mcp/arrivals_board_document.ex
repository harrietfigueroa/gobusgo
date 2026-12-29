defmodule GobusgoWeb.Mcp.ArrivalsBoardDocument do
  @moduledoc """
  The HTML document of the arrivals board app, written from the origin its
  files are served from and the addresses of its bundle and stylesheet.
  Everything here is pure.

  The document holds no script of its own: it loads the one bundle and the
  one stylesheet from the origin, and names the origin in `data-file-origin`
  for the routing files the bundle fetches. The credits are text the server
  writes, from `GobusgoWeb.Mcp.TransitCredits`.

  In a region with no live arrival source the document says so in
  `data-live-arrivals="none"`, so that the board's list of departures sends
  no one to the `arrivals` tool for live times.

  The document credits the transit providers of its region in a footer of
  its own, which a region that serves none does without.
  """

  alias Gobusgo.Credits
  alias Gobusgo.Region
  alias GobusgoWeb.Mcp.TransitCredits

  @title "Arrivals board"

  @doc "The title of the document, which names no agency."
  @spec title() :: String.t()
  def title, do: @title

  @doc """
  The document for `files` and `region`: `origin`, the scheme and host the
  files are served from, `script_path`, and `stylesheet_path`, each a path
  that begins with a slash, and `region`, the region whose credits it
  carries.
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
    <body class="bg-white text-slate-900" data-file-origin="#{escape(origin)}"#{live_arrivals(region)}>
    <main id="mcp-arrivals-board" class="mcp-trip-app">
    <noscript><p>The arrivals board needs scripts.</p></noscript>
    </main>
    #{footer(region)}</body>
    </html>
    """
  end

  defp live_arrivals(%Region{} = region) do
    case Credits.serves?(region, :one_bus_away) do
      true -> ""
      false -> ~s( data-live-arrivals="none")
    end
  end

  defp footer(%Region{} = region) do
    case TransitCredits.html(region) do
      [] ->
        ""

      paragraphs ->
        ~s(<footer class="mcp-trip-credits">\n#{Enum.join(paragraphs, "\n")}\n</footer>\n)
    end
  end

  defp escape(text) do
    text |> Phoenix.HTML.html_escape() |> Phoenix.HTML.safe_to_string()
  end
end
