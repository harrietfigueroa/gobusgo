defmodule GobusgoWeb.Mcp.TransitCredits do
  @moduledoc """
  The credits of the transit providers a region serves, as the MCP server
  writes them: `text/1` for a client that reads text, and `html/1` for the
  documents of its apps. Both word them with `GobusgoWeb.AppInfo`, as the
  info panel does, and both hold nothing for a region that serves no
  transit provider. Everything here is pure.
  """

  alias Gobusgo.Region
  alias GobusgoWeb.AppInfo

  @doc """
  The sentence that credits each transit provider of `region`, with the
  address of its terms and, after it, the statement the provider requires
  with the address the statement links, and the sentence of one that has
  still to answer whether its data may be passed on.
  """
  @spec text(Region.t()) :: String.t()
  def text(%Region{} = region) do
    region |> AppInfo.transit_credits([]) |> Enum.map_join(" ", &sentence/1)
  end

  defp sentence(credit) do
    sentences = [provision(credit), statement(credit.required_credit), credit.unanswered]
    sentences |> Enum.reject(&is_nil/1) |> Enum.join(" ")
  end

  defp statement(nil), do: nil
  defp statement(%{text: text, url: url}), do: "#{text} (#{url})."

  defp provision(%{lead: lead, terms: nil}), do: lead

  defp provision(%{lead: lead, terms: %{name: name, url: url}, trail: trail}),
    do: "#{lead} #{name} (#{url}) #{trail}"

  @doc "The paragraphs of `text/1`, with each address as the target of a link."
  @spec html(Region.t()) :: [String.t()]
  def html(%Region{} = region) do
    region |> AppInfo.transit_credits([]) |> Enum.flat_map(&paragraphs/1)
  end

  defp paragraphs(credit) do
    [paragraph(credit)] ++
      statement_paragraphs(credit.required_credit) ++ unanswered_paragraphs(credit.unanswered)
  end

  defp statement_paragraphs(nil), do: []

  defp statement_paragraphs(%{text: text, url: url}),
    do: ["<p>#{link(%{name: text, url: url})}</p>"]

  defp unanswered_paragraphs(nil), do: []
  defp unanswered_paragraphs(text), do: ["<p>#{escape(text)}</p>"]

  defp paragraph(%{lead: lead, terms: nil}), do: "<p>#{escape(lead)}</p>"

  defp paragraph(%{lead: lead, terms: terms, trail: trail}),
    do: "<p>#{escape(lead)} #{link(terms)} #{escape(trail)}</p>"

  @doc "A link to `target.url` that opens beside the app and reads `target.name`."
  @spec link(%{required(:name) => String.t(), required(:url) => String.t()}) :: String.t()
  def link(%{name: name, url: url}) do
    ~s(<a class="inline-target" href="#{escape(url)}" target="_blank" rel="noopener noreferrer">#{escape(name)}</a>)
  end

  defp escape(text) do
    text |> Phoenix.HTML.html_escape() |> Phoenix.HTML.safe_to_string()
  end
end
