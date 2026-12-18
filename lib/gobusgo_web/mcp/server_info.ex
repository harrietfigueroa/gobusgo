defmodule GobusgoWeb.Mcp.ServerInfo do
  @moduledoc """
  What the MCP server says of itself: its name and version, its
  capabilities, and the instructions every client reads. Everything here is
  pure.

  The name carries no agency's name, which the data terms forbid. The
  instructions name the region the server is given. Where that region runs
  OneBusAway, whose data the terms cover, they also credit the transit data
  and link the terms with the wording and the address of
  `GobusgoWeb.AppInfo`, the ones the info panel shows, and ask the client to
  pass the terms on to whoever it gives the data to.
  """

  alias Gobusgo.Region
  alias GobusgoWeb.AppInfo

  @name "gobusgo"
  @version Mix.Project.config()[:version]

  # Both capabilities are declared whatever the registry holds, with no
  # `listChanged` and no `subscribe`, the features that need a notification
  # from the server to the client.
  # https://modelcontextprotocol.io/specification/2025-11-25/server/tools#capabilities — checked 2026-11-11
  @capabilities %{"tools" => %{}, "resources" => %{}}

  @pass_on "Provide these terms to anyone you give the data to."

  @doc "The name and the version of the server."
  @spec implementation() :: %{String.t() => String.t()}
  def implementation, do: %{"name" => @name, "version" => @version}

  @doc "The capabilities the server declares."
  @spec capabilities() :: %{String.t() => map()}
  def capabilities, do: @capabilities

  @doc """
  The sentence that credits the transit data as provided "as is" and links
  the data terms, in the wording of the info panel.
  """
  @spec credit() :: String.t()
  def credit do
    %{lead: lead, trail: trail} = AppInfo.provision()
    %{name: terms_name, url: terms_url} = AppInfo.terms()

    lead <>
      AppInfo.agencies_credit([]) <>
      ", under the #{terms_name} (#{terms_url}) " <> trail
  end

  @doc "The instructions a client reads on connecting to the server of `region`."
  @spec instructions(Region.t()) :: String.t()
  def instructions(%Region{display_name: display_name, source_families: source_families}) do
    opening = "Gobusgo serves transit data for the #{display_name} region."

    case :one_bus_away in source_families do
      true -> Enum.join([opening, credit(), @pass_on], " ")
      false -> opening
    end
  end
end
