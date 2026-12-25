defmodule GobusgoWeb.CreditedProviders do
  @moduledoc """
  The providers the credits popup lists for a region, under a heading per
  kind, each as the texts and links its entry shows: what it is used for,
  the credit its terms require, the sentence that credits it with what its
  terms say, its disclaimers, the papers that describe an algorithm, its
  site, its usage agreement, and its licenses. Everything here is pure.

  The entries are those `Gobusgo.Credits.credited/2` gives, so a provider
  the region holds back is in no group, and a kind with no provider to
  credit has no group.
  """

  alias Gobusgo.Credits
  alias Gobusgo.Credits.Entry
  alias Gobusgo.Region
  alias GobusgoWeb.AppInfo

  @kinds [
    transit: "Transit agencies and data sources",
    data: "Other data providers",
    software: "Software",
    algorithm: "Algorithms"
  ]

  @typedoc """
  One provider. `statement` is the sentence that credits it, or `nil` for
  one whose links say all there is. `site` is `nil` for an algorithm whose
  papers are its only address. `license_note` says that no license is
  published, and is `nil` beside a license.
  """
  @type provider :: %{
          id: String.t(),
          name: String.t(),
          used_for: String.t(),
          credit: Entry.credit() | nil,
          statement: String.t() | nil,
          disclaimers: [Entry.disclaimer()],
          works: [Entry.work()],
          site: Entry.link() | nil,
          usage_agreement: Entry.link() | nil,
          licenses: [Entry.license()],
          license_note: String.t() | nil
        }

  @type group :: %{kind: Entry.kind(), title: String.t(), providers: [provider(), ...]}

  @doc """
  The groups of `region`, in display order. A provider that serves the data
  of other agencies is credited with `agencies`, as
  `GobusgoWeb.AppInfo.transit_credits/2` takes them.
  """
  @spec groups(Region.t(), [%{name: String.t()}]) :: [group()]
  def groups(%Region{} = region, agencies) when is_list(agencies) do
    statements = statements(region, agencies)

    for {kind, title} <- @kinds,
        [_first | _rest] = entries <- [Credits.credited(region, kind)] do
      %{kind: kind, title: title, providers: Enum.map(entries, &provider(&1, statements))}
    end
  end

  defp provider(%Entry{links: links} = entry, statements) do
    %{
      id: entry.id,
      name: entry.name,
      used_for: entry.used_for,
      credit: entry.credit,
      statement: Map.get(statements, entry.id, entry.summary),
      disclaimers: entry.disclaimers,
      works: entry.works,
      site: site(entry),
      usage_agreement: links.usage_agreement,
      licenses: links.licenses,
      license_note: license_note(entry)
    }
  end

  # The sentence of each provider that has more to say than its summary, by
  # the provider's identifier.
  defp statements(region, agencies) do
    transit =
      for credit <- AppInfo.transit_credits(region, agencies),
          do: {credit.id, transit_statement(credit)}

    addresses =
      for source <- AppInfo.address_sources(region), do: {source.id, address_statement(source)}

    Map.new([{"openstreetmap", AppInfo.map_data_source()} | transit ++ addresses])
  end

  defp transit_statement(%{lead: lead, terms: nil}), do: lead

  defp transit_statement(%{lead: lead, terms: %{name: terms_name}, trail: trail}),
    do: "#{lead} #{terms_name} #{trail}"

  defp address_statement(%{operator: operator, layer: layer, terms: terms, summary: summary}) do
    ~s(Street addresses are from #{operator}'s "#{layer}" layer, under the #{terms.name}. ) <>
      summary
  end

  defp site(%Entry{links: %{site: url}, works: works}) do
    %URI{host: host} = URI.parse(url)

    case Enum.any?(works, &(&1.url == url)) do
      true -> nil
      false -> %{name: host, url: url}
    end
  end

  defp license_note(%Entry{links: %{licenses: [_first | _rest]}}), do: nil
  defp license_note(%Entry{kind: :algorithm}), do: "No license is published for the method."

  defp license_note(%Entry{links: %{usage_agreement: nil}}),
    do: "No usage agreement and no license are published."

  defp license_note(%Entry{}), do: "No license is published apart from the usage agreement."
end
