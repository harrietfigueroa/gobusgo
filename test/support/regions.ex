defmodule Gobusgo.Test.Regions do
  @moduledoc """
  Regions whose providers a test chooses, for a case that needs a provider
  permitted, refused, or read by a source where its own entry says
  otherwise. Every reader still decides over the providers with
  `Gobusgo.Credits`.
  """

  alias Gobusgo.Credits.Permission
  alias Gobusgo.Credits.Providers
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region
  alias Gobusgo.Test.AppEnv

  @granted_on ~D[2026-12-25]

  @doc "The Puget Sound region with Lime permitted for every use."
  def puget_sound_with_lime do
    with_permissions(%{
      region: Region.definition(:puget_sound),
      id: Providers.entry("lime").id,
      permissions: Permission.every_use({:granted, @granted_on})
    })
  end

  @doc "The Washington DC region serving Fairfax Connector alone."
  def washington_dc_with_fairfax, do: washington_dc_serving(["fairfax"])

  @doc """
  The Washington DC region with Metrorail permitted and read by the agencies'
  own feeds, which hold none of it.
  """
  def washington_dc_reading_metrorail do
    with_permissions(%{
      region: washington_dc_serving(["metrorail"]),
      id: "metrorail",
      permissions: Permission.every_use({:granted, @granted_on})
    })
  end

  @doc """
  The Washington DC region with `ids` alone as its transit providers, each as
  read from its own feed, or none of them.
  """
  def washington_dc_serving(ids) when is_list(ids) do
    transit = for id <- ids, do: %{TransitProviders.entry(id) | source_family: :gtfs}
    region = Region.definition(:washington_dc)
    %{region | providers: transit ++ Enum.reject(region.providers, &(&1.kind == :transit))}
  end

  @doc "The region `change.region` with the permissions of the provider `change.id` replaced."
  def with_permissions(%{region: %Region{} = region, id: id, permissions: permissions}) do
    providers =
      for provider <- region.providers do
        if provider.id == id, do: %{provider | permissions: permissions}, else: provider
      end

    %{region | providers: providers}
  end

  @doc "Makes `region`, with its providers, the one the application serves until the test exits."
  def put(%Region{name: name, providers: providers}) do
    AppEnv.put(:region, name: Atom.to_string(name), providers: providers)
  end
end
