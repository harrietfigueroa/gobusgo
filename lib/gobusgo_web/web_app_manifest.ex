defmodule GobusgoWeb.WebAppManifest do
  @moduledoc """
  The web app manifest a browser installs the site from, written for the
  region the instance serves. Everything here is pure.

  The text is a template with its layout written out, an icon to a line,
  and the description its one encoded value, so one region's manifest
  differs from another's in the description alone.
  """

  alias Gobusgo.Region

  @doc """
  The manifest of `region` as the bytes a response carries: its description
  names the region and the modes of transit it serves, and every other
  field is the same in every region.
  """
  @spec content(Region.t()) :: String.t()
  def content(%Region{} = region) do
    description =
      "#{region.display_name} #{modes(region.name)} on a map, with arrivals at each stop."

    """
    {
      "name": "Gobusgo",
      "short_name": "Gobusgo",
      "description": #{JSON.encode!(description)},
      "start_url": "/vehicles",
      "scope": "/",
      "display": "standalone",
      "theme_color": "#ffffff",
      "background_color": "#0f172a",
      "icons": [
        {"src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
        {"src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
        {"src": "/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"}
      ]
    }
    """
  end

  defp modes(:puget_sound), do: "buses, trains, and ferries"
  defp modes(:washington_dc), do: "buses and trains"
end
