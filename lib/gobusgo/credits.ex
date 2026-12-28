defmodule Gobusgo.Credits do
  @moduledoc """
  The one answer to whose data a region's instance fetches and shows. The
  providers are the entries of `Gobusgo.Credits.TransitProviders` and
  `Gobusgo.Credits.Providers`, a region holds those listed for it, and
  `served/1` gives the ones it may use. Everything here is pure.

  A provider is served when its entry names the source family that reads it
  and the state it holds for every use permits it, as
  `Gobusgo.Credits.Permission.permits?/1` says: the views feed the pages,
  the published files, and the interfaces alike, so a provider
  whose data may not go to one of them goes to none. One that is not served
  is not fetched, not rebuilt from what is stored, and not credited.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Credits.Entry
  alias Gobusgo.Credits.Permission
  alias Gobusgo.Credits.Providers
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region

  @doc "Every provider's entry, the transit providers first."
  @spec all() :: [Entry.t(), ...]
  def all, do: TransitProviders.all() ++ Providers.all()

  @doc "The entries listed for the region named `region_name`, in display order."
  @spec listed(Region.name()) :: [Entry.t()]
  def listed(region_name) when is_atom(region_name) do
    Assert.condition(region_name in Region.names(), "no region is named #{region_name}")
    Enum.filter(all(), &listed_for?(&1, region_name))
  end

  defp listed_for?(%Entry{regions: :every}, _region_name), do: true
  defp listed_for?(%Entry{regions: regions}, region_name), do: region_name in regions

  @doc """
  Whether the state of every use of `entry` permits it. Raises for an entry
  that states none for a use.
  """
  @spec servable?(Entry.t()) :: boolean()
  def servable?(%Entry{id: id, permissions: permissions}) do
    missing = Permission.uses() -- Map.keys(permissions)
    Assert.condition(missing == [], "#{id} states no permission for #{inspect(missing)}")
    states = Enum.map(Permission.uses(), &Map.fetch!(permissions, &1))
    Enum.all?(states, &Permission.permits?/1)
  end

  @doc """
  Whether the data of `entry` is used while the provider has still to answer
  whether a use of it is allowed, so no text may offer it to others.
  """
  @spec unanswered?(Entry.t()) :: boolean()
  def unanswered?(%Entry{permissions: permissions}),
    do: Enum.any?(Map.values(permissions), &match?({:used_while_requested, _date}, &1))

  @doc "The providers of `region` that a source reads and that are `servable?/1`."
  @spec served(Region.t()) :: [Entry.t()]
  def served(%Region{providers: providers}) do
    servable = Enum.filter(providers, &servable?/1)
    Enum.reject(servable, &is_nil(&1.source_family))
  end

  @doc "The transit providers `region` serves."
  @spec served_transit(Region.t()) :: [Entry.t()]
  def served_transit(%Region{} = region), do: Enum.filter(served(region), &(&1.kind == :transit))

  @doc """
  The providers of `kind` a page of `region` credits, in display order. A
  transit provider is credited once it is served; the data, the software,
  and the algorithms a build or a page uses with no source to read them,
  such as OpenStreetMap's, are credited wherever they are `servable?/1`.
  """
  @spec credited(Region.t(), Entry.kind()) :: [Entry.t()]
  def credited(%Region{} = region, :transit), do: served_transit(region)

  def credited(%Region{providers: providers}, kind) when kind in [:data, :software, :algorithm],
    do: Enum.filter(providers, &(&1.kind == kind and servable?(&1)))

  @doc """
  The providers `region` serves that `source_family` reads, by whose
  identifiers a family of several feeds knows which of them to fetch.
  """
  @spec served_by(Region.t(), Entry.source_family()) :: [Entry.t()]
  def served_by(%Region{} = region, source_family) when is_atom(source_family) do
    Assert.condition(not is_nil(source_family), "a source family is named")
    Enum.filter(served(region), &(&1.source_family == source_family))
  end

  @doc "Whether `region` serves a provider that `source_family` reads."
  @spec serves?(Region.t(), Entry.source_family()) :: boolean()
  def serves?(%Region{} = region, source_family), do: served_by(region, source_family) != []

  @doc """
  Returns `:ok` where each of `provider_ids`, the providers the sources of
  `source_family` read, is listed with that family, and raises for one that
  is not: a source fetches from no provider whose permissions nobody stated.
  """
  @spec assert_listed(Entry.source_family(), [String.t()]) :: :ok
  def assert_listed(source_family, provider_ids)
      when is_atom(source_family) and is_list(provider_ids) do
    listed_ids = for %{source_family: ^source_family, id: id} <- all(), do: id
    unlisted_ids = provider_ids -- listed_ids

    Assert.condition(
      unlisted_ids == [],
      "the sources of #{source_family} read unlisted providers: #{inspect(unlisted_ids)}"
    )
  end

  @doc "The source families `region` runs, those of the providers it serves."
  @spec source_families(Region.t()) :: [Entry.source_family()]
  def source_families(%Region{} = region) do
    families = Enum.map(served(region), & &1.source_family)
    Enum.uniq(families)
  end
end
