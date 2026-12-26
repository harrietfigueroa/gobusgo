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

  Asking for the terms to go with the data reads as leave to pass the data
  on, so it covers only the providers that permit it: one that has still to
  answer is left out, and the others are then named.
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
    statements =
      if Enum.any?(credits, &(&1.required_credit != nil)), do: [@pass_on_statements], else: []

    pass_on_terms(credits) ++ statements
  end

  defp pass_on_terms(credits) do
    {unanswered, permitted} = Enum.split_with(credits, &(&1.unanswered != nil))
    names = for %{terms: %{}, name: name} <- permitted, do: name

    case {names, unanswered} do
      {[], _unanswered} ->
        []

      {_names, []} ->
        [@pass_on_terms]

      {names, _unanswered} ->
        ["Provide the terms of #{Enum.join(names, ", ")} to anyone you give their data to."]
    end
  end
end
