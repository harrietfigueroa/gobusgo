defmodule Gobusgo.Credits.ProvidersTest do
  # Verifies the datastore as data: that each entry is complete and that the
  # source families and shared vehicle systems the regions run have theirs;
  # and that no other module under lib/ spells a fact an entry owns, read
  # from the modules' source.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Credits.Entry
  alias Gobusgo.Credits.Permission
  alias Gobusgo.Credits.Providers
  alias Gobusgo.Gbfs.Systems
  alias Gobusgo.Region

  @datastore "lib/gobusgo/credits/"

  # Each entry's addresses: its site, its usage agreement, its licenses, and
  # its credit.
  defp addresses(%Entry{links: links, credit: credit}) do
    linked = [links.usage_agreement, credit | links.licenses]
    [links.site | for(%{url: url} <- linked, do: url)]
  end

  describe "all/0" do
    test "gives each entry an identifier of its own" do
      ids = Enum.map(Providers.all(), & &1.id)
      assert ids == Enum.uniq(ids)
    end

    for entry <- Providers.all() do
      test "#{entry.id} has an identifier of lowercase letters, digits, and hyphens" do
        assert Providers.entry(unquote(entry.id)).id =~ ~r/\A[a-z0-9]+(-[a-z0-9]+)*\z/
      end

      test "#{entry.id} says what it is used for in a sentence" do
        assert Providers.entry(unquote(entry.id)).used_for =~ ~r/\A[A-Z].*\.\z/
      end

      test "#{entry.id} links https addresses" do
        for address <- addresses(Providers.entry(unquote(entry.id))) do
          assert %URI{scheme: "https", host: <<_, _::binary>>} = URI.parse(address)
        end
      end

      test "#{entry.id} links a usage agreement or a license" do
        %{links: links} = Providers.entry(unquote(entry.id))
        assert links.usage_agreement != nil or links.licenses != []
      end

      test "#{entry.id} holds a valid state for every use and for no other" do
        %{permissions: permissions} = Providers.entry(unquote(entry.id))

        assert Enum.sort(Map.keys(permissions)) == Enum.sort(Permission.uses())
        for {_use, state} <- permissions, do: assert(is_boolean(Permission.permits?(state)))
      end

      test "#{entry.id} has the date its terms were read" do
        assert %Date{} = Providers.entry(unquote(entry.id)).checked_on
      end
    end
  end

  describe "of_kind/1" do
    test "gives the data providers in display order" do
      assert Enum.map(Providers.of_kind(:data), & &1.name) == [
               "OpenStreetMap",
               "Protomaps",
               "King County",
               "Pierce County",
               "Snohomish County",
               "Lime"
             ]
    end

    test "gives every entry under one kind" do
      by_kind = Providers.of_kind(:data) ++ Providers.of_kind(:software)
      assert by_kind == Providers.all()
    end

    test "names what each license covers where an entry has several" do
      for %{links: %{licenses: [_first, _second | _rest] = licenses}} <- Providers.all(),
          license <- licenses do
        assert is_binary(license.covers)
      end
    end
  end

  describe "of_source_family/1" do
    test "gives the counties for the county addresses" do
      assert Enum.map(Providers.of_source_family(:county_addresses), & &1.id) ==
               ["king", "pierce", "snohomish"]
    end

    test "gives an operator for every shared vehicle system" do
      operators = for entry <- Providers.of_source_family(:lime_seattle), do: entry.name
      assert Enum.map(Systems.all(), & &1.operator_name) == operators
    end

    test "names only families a region can run" do
      for %{source_family: family} <- Providers.all(), family != nil do
        assert family in Region.source_families()
      end
    end
  end

  describe "entry/1" do
    test "raises for an identifier no provider has" do
      assert_raise AssertionError, fn -> Providers.entry("nobody") end
    end
  end

  describe "permissions" do
    test "Lime's cover what the settled use shows and leave out the interfaces" do
      %{permissions: permissions} = Providers.entry("lime")

      assert {:allowed_by_terms, basis} = permissions.pages
      assert basis =~ "at most 10 minutes"
      assert {:allowed_by_terms, _basis} = permissions.published_files
      refute Permission.permits?(permissions.interfaces)
    end

    for {id, kind, limit} <- [
          {"king", :allowed_by_terms, "no sale"},
          {"pierce", :allowed_by_terms, "told the county does not warrant it"},
          {"snohomish", :published_openly, "bars commercial use of lists of individuals"}
        ] do
      test "#{id}'s state the limit the county sets on every use" do
        for {_use, {kind, basis}} <- Providers.entry(unquote(id)).permissions do
          assert kind == unquote(kind)
          assert basis =~ unquote(limit)
        end
      end
    end
  end

  test "no other module spells an address or a credit an entry owns" do
    owned =
      Providers.all()
      |> Enum.flat_map(fn entry -> [entry.credit && entry.credit.text | addresses(entry)] end)
      |> Enum.reject(&is_nil/1)
      |> Enum.uniq()
      |> Enum.map_join("|", &Regex.escape/1)

    owned_text = ~r/(?:#{owned})(?![\w\/-])/

    copies =
      for path <- Path.wildcard("lib/**/*.ex"),
          not String.starts_with?(path, @datastore),
          {line, index} <- path |> File.read!() |> String.split("\n") |> Enum.with_index(1),
          not (line =~ ~r/^\s*#/),
          [text] <- Regex.scan(owned_text, line),
          do: "#{path}:#{index}: #{text}"

    assert copies == []
  end
end
