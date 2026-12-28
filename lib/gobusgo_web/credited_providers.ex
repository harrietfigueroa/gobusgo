defmodule GobusgoWeb.CreditedProviders do
  @moduledoc """
  The providers the credits popup lists for a region, under a heading per
  kind, each as the texts and links its entry shows: what it is used for,
  the credit its terms require, the sentence that credits it with what its
  terms say, its disclaimers, the papers that describe an algorithm, its
  site, its usage agreement, and its licenses. Everything here is pure.

  The providers are those `Gobusgo.Credits.credited/2` gives, so a provider
  the region holds back is in no group, and a kind with no provider to
  credit has no group.

  Where a transit provider serves the data of other agencies, each of the
  agencies given has an entry of its own after the providers', in name order
  and in identifier order within one name. It says which provider the
  agency's data comes through and under which terms, and links those terms
  and the agency's own website. An agency whose identifier is that of a
  transit provider is that provider, whose entry stands for it.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Credits
  alias Gobusgo.Credits.Entry
  alias Gobusgo.Region
  alias Gobusgo.Transit.AlertRecords
  alias GobusgoWeb.AppInfo

  @kinds [
    transit: "Transit agencies and data sources",
    data: "Other data providers",
    software: "Software",
    algorithm: "Algorithms"
  ]

  @agency_id_prefix "agency-"

  @typedoc """
  An agency of the agency view. `url` is the address its source states,
  which can be any text.
  """
  @type agency :: %{id: String.t(), name: String.t(), url: String.t()}

  @typedoc """
  One entry: a provider, or an agency whose data a provider serves.
  `used_for` is `nil` for an agency, whose provider's entry says it.
  `statement` is the sentence that credits it, or `nil` for one whose links
  say all there is. `site` is `nil` for an algorithm whose papers are its
  only address and for an agency that states no `http` or `https` address.
  `license_note` says that no license is published, and is `nil` beside a
  license and for an agency.
  """
  @type provider :: %{
          id: String.t(),
          name: String.t(),
          used_for: String.t() | nil,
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
  `GobusgoWeb.AppInfo.transit_credits/2` takes them, and is followed by an
  entry for each. A region serves at most one such provider.
  """
  @spec groups(Region.t(), [agency()]) :: [group()]
  def groups(%Region{} = region, agencies) when is_list(agencies) do
    statements = statements(region, agencies)

    for {kind, title} <- @kinds,
        [_first | _rest] = entries <- [Credits.credited(region, kind)] do
      providers = Enum.map(entries, &provider(&1, statements))
      %{kind: kind, title: title, providers: providers ++ agency_entries(entries, agencies)}
    end
  end

  defp agency_entries(entries, agencies) do
    provider_ids = Enum.map(entries, & &1.id)
    others = Enum.reject(agencies, &(&1.id in provider_ids))

    case Enum.filter(entries, &serves_others?/1) do
      [] ->
        []

      [server | rest] ->
        Assert.condition(rest == [], "more than one provider serves other agencies' data")
        sorted = Enum.sort_by(others, &{&1.name, &1.id})
        Enum.map(sorted, &agency_entry(&1, server))
    end
  end

  defp serves_others?(%Entry{provision: %{agencies: agencies}}), do: is_binary(agencies)
  defp serves_others?(%Entry{provision: nil}), do: false

  defp agency_entry(%{id: id, name: name, url: url}, %Entry{links: links} = server) do
    %{
      id: @agency_id_prefix <> id,
      name: name,
      used_for: nil,
      credit: nil,
      statement: agency_statement(server),
      disclaimers: [],
      works: [],
      site: agency_site(url),
      usage_agreement: links.usage_agreement,
      licenses: [],
      license_note: nil
    }
  end

  defp agency_statement(%Entry{name: server_name, links: %{usage_agreement: nil}}),
    do: "This agency's data comes through #{server_name}."

  defp agency_statement(%Entry{name: server_name, links: %{usage_agreement: terms}}) do
    "This agency's data comes through #{server_name} and is provided under the #{terms.name}."
  end

  defp agency_site(url) do
    case AlertRecords.link?(url) do
      true -> site_link(url)
      false -> nil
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

  defp transit_statement(%{unanswered: nil} = credit), do: provision(credit)
  defp transit_statement(%{unanswered: text} = credit), do: "#{provision(credit)} #{text}"

  defp provision(%{lead: lead, terms: nil}), do: lead

  defp provision(%{lead: lead, terms: %{name: terms_name}, trail: trail}),
    do: "#{lead} #{terms_name} #{trail}"

  defp address_statement(%{operator: operator, layer: layer, terms: terms, summary: summary}) do
    ~s(Street addresses are from #{operator}'s "#{layer}" layer, under the #{terms.name}. ) <>
      summary
  end

  defp site(%Entry{links: %{site: url}, works: works}) do
    case Enum.any?(works, &(&1.url == url)) do
      true -> nil
      false -> site_link(url)
    end
  end

  defp site_link(url) do
    %URI{host: host} = URI.parse(url)
    %{name: host, url: url}
  end

  defp license_note(%Entry{links: %{licenses: [_first | _rest]}}), do: nil
  defp license_note(%Entry{kind: :algorithm}), do: "No license is published for the method."

  defp license_note(%Entry{links: %{usage_agreement: nil}}),
    do: "No usage agreement and no license are published."

  defp license_note(%Entry{}), do: "No license is published apart from the usage agreement."
end
