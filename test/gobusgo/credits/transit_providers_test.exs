defmodule Gobusgo.Credits.TransitProvidersTest do
  # Verifies the transit providers as data: which each region lists, that
  # each entry is complete and holds what a credit of it needs, and the
  # permission of each use as it was stated on 2026-12-25.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Credits.Permission
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region

  @asked_on ~D[2026-12-25]

  # Each entry's state for the pages, the published files, and the
  # interfaces, by its kind and, where it was asked for, the date.
  @permissions %{
    "onebusaway" => [:allowed_by_terms, :allowed_by_terms, :allowed_by_terms],
    "fairfax" => [:allowed_by_terms, :allowed_by_terms, :allowed_by_terms],
    "art" => [:published_openly, :published_openly, :published_openly],
    "vre" => [
      {:used_while_requested, @asked_on},
      {:used_while_requested, @asked_on},
      {:used_while_requested, @asked_on}
    ],
    "metrorail" => [
      :allowed_by_terms,
      {:requested, @asked_on},
      {:requested, ~D[2026-12-18]}
    ],
    "metrobus" => [:allowed_by_terms, {:requested, @asked_on}, {:requested, ~D[2026-12-18]}]
  }

  defp stated({kind, basis}) when is_binary(basis), do: kind
  defp stated(state), do: state

  for {region_name, ids} <- [
        puget_sound: ["onebusaway"],
        washington_dc: ["fairfax", "art", "vre", "metrorail", "metrobus"]
      ] do
    test "lists #{inspect(ids)} for the #{region_name} region" do
      assert Enum.map(TransitProviders.for_region(unquote(region_name)), & &1.id) == unquote(ids)
    end

    test "gives every entry of the #{region_name} region that region alone" do
      for entry <- TransitProviders.for_region(unquote(region_name)),
          do: assert(entry.regions == [unquote(region_name)])
    end
  end

  test "lists every entry under one region" do
    assert Enum.flat_map(Region.names(), &TransitProviders.for_region/1) == TransitProviders.all()
  end

  for %{id: id} <- TransitProviders.all() do
    test "#{id} is a transit entry that says what it is used for" do
      entry = TransitProviders.entry(unquote(id))
      assert entry.kind == :transit
      assert entry.used_for =~ ~r/\A[A-Z].*\.\z/
    end

    test "#{id} has the words around the name of its terms, and none where it has no terms" do
      %{links: links, provision: provision} = TransitProviders.entry(unquote(id))
      has_terms = links.usage_agreement != nil

      assert {is_binary(provision.terms_lead), is_binary(provision.trail)} ==
               {has_terms, has_terms}
    end

    test "#{id} holds the permissions stated for it" do
      permissions = TransitProviders.entry(unquote(id)).permissions
      states = for use_name <- Permission.uses(), do: stated(Map.fetch!(permissions, use_name))
      assert states == unquote(Macro.escape(Map.fetch!(@permissions, id)))
    end
  end

  test "Fairfax Connector's credit is the statement its terms word, linked to the address they print" do
    assert TransitProviders.entry("fairfax").credit == %{
             text: "Visit fairfaxconnector.com for more information",
             url: "http://www.fairfaxconnector.com"
           }
  end

  test "raises for an identifier no transit provider has" do
    assert_raise AssertionError, fn -> TransitProviders.entry("nobody") end
  end
end
