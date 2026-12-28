defmodule Gobusgo.CreditsTest do
  # Verifies the gate: a provider is served only where a source reads it and
  # every use is permitted, for each state a permission can have in each use;
  # and what a region's source families are, derived from the providers it is
  # given. The regions are values, so nothing here reads a setting.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Credits
  alias Gobusgo.Credits.Permission
  alias Gobusgo.Credits.Providers
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Region
  alias Gobusgo.Test.Regions

  @date ~D[2026-12-25]
  @allowed {:allowed_by_terms, "The license allows it."}

  @states [
    {@allowed, true},
    {{:published_openly, "On the open data portal."}, true},
    {{:granted, @date}, true},
    {{:used_while_requested, @date}, true},
    {{:requested, @date}, false},
    {:not_requested, false},
    {{:refused, @date}, false}
  ]

  defp fairfax(permissions),
    do: %{TransitProviders.entry("fairfax") | source_family: :gtfs, permissions: permissions}

  defp region(providers), do: %{Region.definition(:washington_dc) | providers: providers}
  defp ids(entries), do: Enum.map(entries, & &1.id)

  describe "servable?/1" do
    for {state, servable} <- @states, use_name <- Permission.uses() do
      test "is #{servable} with #{inspect(state)} for #{use_name} and the other uses allowed" do
        permissions =
          Map.put(
            Permission.every_use(@allowed),
            unquote(use_name),
            unquote(Macro.escape(state))
          )

        assert Credits.servable?(fairfax(permissions)) == unquote(servable)
      end
    end

    for {state, servable} <- @states do
      test "is #{servable} with #{inspect(state)} for every use" do
        permissions = Permission.every_use(unquote(Macro.escape(state)))
        assert Credits.servable?(fairfax(permissions)) == unquote(servable)
      end
    end

    for use_name <- Permission.uses() do
      test "raises for an entry that states no permission for #{use_name}" do
        permissions = Map.delete(Permission.every_use(@allowed), unquote(use_name))
        assert_raise AssertionError, fn -> Credits.servable?(fairfax(permissions)) end
      end
    end
  end

  describe "unanswered?/1" do
    for {name, permissions, expected} <- [
          {"used while every use waits for an answer",
           quote(do: Permission.every_use({:used_while_requested, ~D[2026-12-25]})), true},
          {"used while one use waits for an answer",
           quote(
             do: %{
               Permission.every_use({:published_openly, "Published."})
               | interfaces: {:used_while_requested, ~D[2026-12-25]}
             }
           ), true},
          {"allowed by terms", quote(do: Permission.every_use({:allowed_by_terms, "Allowed."})),
           false},
          {"published openly", quote(do: Permission.every_use({:published_openly, "Published."})),
           false},
          {"granted", quote(do: Permission.every_use({:granted, ~D[2026-12-25]})), false}
        ] do
      test "is #{expected} of a provider #{name}" do
        assert Credits.unanswered?(fairfax(unquote(permissions))) == unquote(expected)
      end
    end
  end

  describe "served/1" do
    test "leaves out a permitted provider no source reads" do
      unread = %{fairfax(Permission.every_use(@allowed)) | source_family: nil}
      assert Credits.served(region([unread])) == []
    end

    test "leaves out a refused provider and keeps the permitted one beside it" do
      permitted = fairfax(Permission.every_use(@allowed))
      refused = %{fairfax(Permission.every_use({:refused, @date})) | id: "refused"}

      assert [refused, permitted] |> region() |> Credits.served() |> ids() == ["fairfax"]
    end

    for {region_name, served_ids} <- [
          puget_sound: ["onebusaway", "king", "pierce", "snohomish"],
          washington_dc: ["fairfax", "art", "vre"]
        ] do
      test "gives #{inspect(served_ids)} for the #{region_name} region" do
        region = Region.definition(unquote(region_name))
        assert region |> Credits.served() |> ids() == unquote(served_ids)
      end
    end

    test "gives the transit providers of the Washington DC region whose data may be used once a source reads them" do
      region = Regions.washington_dc_serving(["fairfax", "art", "vre", "metrorail", "metrobus"])
      assert region |> Credits.served_transit() |> ids() == ["fairfax", "art", "vre"]
    end

    for {state, served_ids} <- [
          {{:used_while_requested, @date}, ["vre"]},
          {{:refused, @date}, []}
        ] do
      test "gives #{inspect(served_ids)} for an entry of VRE's shape with #{inspect(state)}" do
        region =
          Regions.with_permissions(%{
            region: Regions.washington_dc_serving(["vre"]),
            id: "vre",
            permissions: Permission.every_use(unquote(Macro.escape(state)))
          })

        assert region |> Credits.served() |> ids() == unquote(served_ids)
      end
    end
  end

  describe "credited/2" do
    for {region_name, credited_ids} <- [
          puget_sound: ["openstreetmap", "protomaps", "king", "pierce", "snohomish"],
          washington_dc: ["openstreetmap", "protomaps"]
        ] do
      test "gives the data #{region_name} uses, read by a source or not, and none it holds back" do
        region = Region.definition(unquote(region_name))
        assert region |> Credits.credited(:data) |> ids() == unquote(credited_ids)
      end
    end

    test "leaves out a transit provider no source reads" do
      credited = Credits.credited(Region.definition(:washington_dc), :transit)
      assert ids(credited) == ["fairfax", "art", "vre"]
    end

    for kind <- [:software, :algorithm] do
      test "gives every entry of the kind #{kind}" do
        region = Region.definition(:washington_dc)
        assert Credits.credited(region, unquote(kind)) == Providers.of_kind(unquote(kind))
      end
    end
  end

  describe "source_families/1" do
    for {region_name, families} <- [
          puget_sound: [:one_bus_away, :county_addresses],
          washington_dc: [:gtfs]
        ] do
      test "gives #{inspect(families)} for the #{region_name} region" do
        assert Credits.source_families(Region.definition(unquote(region_name))) ==
                 unquote(families)
      end
    end

    test "holds the Lime Seattle family where Lime is permitted" do
      assert :lime_seattle in Credits.source_families(Regions.puget_sound_with_lime())
    end
  end

  describe "served_by/2" do
    test "gives the providers the family reads, in display order" do
      region = Region.definition(:puget_sound)

      assert region |> Credits.served_by(:county_addresses) |> ids() ==
               ["king", "pierce", "snohomish"]
    end
  end

  describe "listed/1" do
    test "keeps a provider of one region out of the other" do
      puget_sound = ids(Credits.listed(:puget_sound))
      washington_dc = ids(Credits.listed(:washington_dc))

      assert "onebusaway" in puget_sound and "lime" in puget_sound
      assert washington_dc -- puget_sound == ["fairfax", "art", "vre", "metrorail", "metrobus"]
      refute Enum.any?(["onebusaway", "lime", "king"], &(&1 in washington_dc))
    end

    test "raises for a name no region has" do
      assert_raise AssertionError, fn -> Credits.listed(:seattle) end
    end
  end

  describe "assert_listed/2" do
    test "accepts the listed provider of a family" do
      assert Credits.assert_listed(:one_bus_away, ["onebusaway"]) == :ok
    end

    for {reason, family, ids} <- [
          {"a provider nobody lists", :gtfs, ["nobody"]},
          {"a provider listed for another family", :one_bus_away, ["lime"]},
          {"one unlisted provider among listed ones", :county_addresses, ["king", "kitsap"]}
        ] do
      test "raises for #{reason}" do
        assert_raise AssertionError, fn ->
          Credits.assert_listed(unquote(family), unquote(ids))
        end
      end
    end
  end
end
