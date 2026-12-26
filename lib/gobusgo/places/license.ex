defmodule Gobusgo.Places.License do
  alias Gobusgo.Credits.Providers

  @openstreetmap Providers.entry("openstreetmap")
  @license hd(@openstreetmap.links.licenses)
  @attribution @openstreetmap.credit.text
  @attribution_uri @openstreetmap.credit.url
  @notice_destination "places/NOTICE.txt"
  @manifest_path "/places/manifest.json"

  @moduledoc """
  The license the places file is offered under, as values.

  Everything here is pure: the text of the notice stored beside the manifest
  and the `license` object of the manifest both come from OpenStreetMap's
  entry of `Gobusgo.Credits.Providers`, so they cannot name different
  licenses.

  The places file is a Derivative Database of OpenStreetMap, offered under
  the #{@license.name} (#{@license.url}), credited "#{@attribution}"
  (#{@attribution_uri}). The whole database is the file the manifest at
  `#{@manifest_path}` names, which is free to download.
  """

  @type entry :: %{String.t() => String.t()}

  @doc "The address of the manifest that names the current places file."
  @spec manifest_path() :: String.t()
  def manifest_path, do: @manifest_path

  @doc "The destination the notice is stored at."
  @spec notice_destination() :: String.t()
  def notice_destination, do: @notice_destination

  @doc "The `license` object of the manifest."
  @spec manifest_entry() :: entry()
  def manifest_entry do
    %{
      "name" => @license.identifier,
      "uri" => @license.url,
      "attribution" => @attribution,
      "attributionUri" => @attribution_uri,
      "notice" => @notice_destination
    }
  end

  @doc "The text of the notice stored beside the manifest."
  @spec notice_text() :: String.t()
  def notice_text do
    """
    The places file is a Derivative Database of #{@openstreetmap.name}, offered under the #{@license.name} (#{@license.url}).

    #{@attribution}, #{@attribution_uri}

    The whole database is the file that the manifest at #{@manifest_path} names. It is free to download there.

    The places file is not under the license of the Gobusgo repository.
    """
  end
end
