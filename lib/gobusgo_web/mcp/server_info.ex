defmodule GobusgoWeb.Mcp.ServerInfo do
  @moduledoc """
  What the MCP server says of itself: its name and version, its
  capabilities, and the instructions every client reads. Everything here is
  pure.

  The name carries no agency's name, which the data terms forbid. The
  instructions name the region the server is given. Where that region
  serves transit providers, they also credit each, in the words of
  `GobusgoWeb.Mcp.TransitCredits`, and ask the client to pass on what the
  providers' terms ask for: the terms, to whoever it gives the data to, and
  a required statement, wherever it shows the data.
  """

  alias Gobusgo.Region
  alias GobusgoWeb.AppInfo
  alias GobusgoWeb.Mcp.TransitCredits

  @name "gobusgo"
  @version Mix.Project.config()[:version]

  # Both capabilities are declared whatever the registry holds, with no
  # `listChanged` and no `subscribe`, the features that need a notification
  # from the server to the client.
  # https://modelcontextprotocol.io/specification/2025-11-25/server/tools#capabilities — checked 2026-11-11
  @capabilities %{"tools" => %{}, "resources" => %{}}

  @pass_on_terms "Provide these terms to anyone you give the data to."
  @pass_on_statements "Display each provider's statement and its link wherever you show its data."

  @doc "The name and the version of the server."
  @spec implementation() :: %{String.t() => String.t()}
  def implementation, do: %{"name" => @name, "version" => @version}

  @doc "The capabilities the server declares."
  @spec capabilities() :: %{String.t() => map()}
  def capabilities, do: @capabilities

  @doc "The instructions a client reads on connecting to the server of `region`."
  @spec instructions(Region.t()) :: String.t()
  def instructions(%Region{display_name: display_name} = region) do
    opening = "Gobusgo serves transit data for the #{display_name} region."

    case AppInfo.transit_credits(region, []) do
      [] -> opening
      credits -> Enum.join([opening, TransitCredits.text(region) | pass_on(credits)], " ")
    end
  end

  defp pass_on(credits) do
    terms = if Enum.any?(credits, &(&1.terms != nil)), do: [@pass_on_terms], else: []

    statements =
      if Enum.any?(credits, &(&1.required_credit != nil)), do: [@pass_on_statements], else: []

    terms ++ statements
  end
end
