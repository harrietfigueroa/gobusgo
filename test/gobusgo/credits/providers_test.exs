defmodule Gobusgo.Credits.ProvidersTest do
  # Verifies the datastore as data: that each entry is complete and that the
  # source families and shared vehicle systems the regions run have theirs;
  # and that no other module under lib/ spells a fact an entry owns, read
  # from the modules' source.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Credits
  alias Gobusgo.Credits.Entry
  alias Gobusgo.Credits.Permission
  alias Gobusgo.Credits.Providers
  alias Gobusgo.Gbfs.Systems
  alias Gobusgo.Region
  alias Gobusgo.ScheduledSources

  @datastore "lib/gobusgo/credits/"

  # Each entry's addresses: its site, its usage agreement, its credit, its
  # licenses, and its papers.
  defp addresses(%Entry{links: links, credit: credit, works: works}) do
    linked = [links.usage_agreement, credit | links.licenses ++ works]
    [links.site | for(%{url: url} <- linked, do: url)]
  end

  describe "all/0" do
    test "gives each entry an identifier of its own" do
      ids = Enum.map(Credits.all(), & &1.id)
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

      test "#{entry.id} links a usage agreement or a license, or, an algorithm, its papers" do
        %{kind: kind, links: links, works: works} = Providers.entry(unquote(entry.id))
        has_terms = links.usage_agreement != nil or links.licenses != []
        assert has_terms or (kind == :algorithm and works != [])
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

    test "gives the algorithms with who published each and where" do
      published =
        for %{name: name, works: works} <- Providers.of_kind(:algorithm),
            do: {name, for(work <- works, do: {work.authors, work.url})}

      assert published == [
               {"TheTransitClock", []},
               {"Google's encoded polyline format", []},
               {"Connection Scan Algorithm",
                [
                  {"Julian Dibbelt, Thomas Pajor, Ben Strasser, and Dorothea Wagner",
                   "https://arxiv.org/abs/1703.05997"}
                ]},
               {"A* search",
                [
                  {"Peter Hart, Nils Nilsson, and Bertram Raphael",
                   "https://doi.org/10.1109/TSSC.1968.300136"}
                ]},
               {"Dijkstra's algorithm",
                [{"E. W. Dijkstra", "https://doi.org/10.1007/BF01386390"}]},
               {"Ramer-Douglas-Peucker line simplification",
                [
                  {"Urs Ramer", "https://doi.org/10.1016/S0146-664X(72)80017-0"},
                  {"David H. Douglas and Thomas K. Peucker",
                   "https://doi.org/10.3138/FM57-6770-U75U-7727"}
                ]}
             ]
    end

    test "gives every entry under one kind" do
      by_kind = Enum.flat_map([:data, :software, :algorithm], &Providers.of_kind/1)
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

    for %{id: id} <- Providers.all() do
      test "#{id} names the region of its source family, or every region" do
        case Providers.entry(unquote(id)) do
          %{source_family: nil, regions: regions} -> assert regions == :every
          %{regions: [_first | _rest] = regions} -> assert regions -- Region.names() == []
        end
      end
    end

    test "names only families a source of the application reads" do
      for %{source_family: family} <- Providers.all(), family != nil do
        assert is_map_key(ScheduledSources.provider_ids(), family)
      end
    end
  end

  describe "entry/1" do
    test "raises for an identifier no provider has" do
      assert_raise AssertionError, fn -> Providers.entry("nobody") end
    end
  end

  describe "permissions" do
    test "Lime's permit no use" do
      assert Providers.entry("lime").permissions == Permission.every_use(:not_requested)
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
      Credits.all()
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
