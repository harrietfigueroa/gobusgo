defmodule Gobusgo.Credits.FileProviderTest do
  # Verifies the form in which a published file names a provider, over entries
  # of the datastore: one whose terms require a statement, one whose terms
  # require none, and one that publishes no terms; and that the public
  # OpenAPI document describes that form.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Credits.FileProvider
  alias Gobusgo.Credits.TransitProviders

  @schemas "priv/openapi.json"
           |> File.read!()
           |> JSON.decode!()
           |> get_in(["components", "schemas"])

  defp provider(id) do
    [provider] = FileProvider.list([TransitProviders.entry(id)])
    provider
  end

  test "holds the identifier, the name, the required credit, and the terms of a provider" do
    %{credit: credit, links: %{usage_agreement: terms}} = TransitProviders.entry("fairfax")

    assert provider("fairfax") == %{
             "id" => "fairfax",
             "name" => "Fairfax Connector",
             "credit" => %{"text" => credit.text, "url" => credit.url},
             "terms" => %{"name" => terms.name, "url" => terms.url}
           }
  end

  test "has no credit where the terms require no wording" do
    assert provider("onebusaway")["credit"] == nil
  end

  test "has no terms where the provider publishes none" do
    assert provider("art")["terms"] == nil
  end

  test "keeps the order of the entries" do
    entries = Enum.map(["vre", "art", "fairfax"], &TransitProviders.entry/1)
    assert Enum.map(FileProvider.list(entries), & &1["id"]) == ["vre", "art", "fairfax"]
  end

  test "is described as naming the agreement the provider publishes, not terms its data is used under" do
    description = get_in(@schemas, ["FileProvider", "properties", "terms", "description"])

    assert description =~ "usage agreement the provider publishes for its data"
    refute description =~ "used under"
  end

  test "raises for no entry" do
    assert_raise AssertionError, fn -> FileProvider.list([]) end
  end

  test "has the fields the OpenAPI document requires of a file's provider" do
    %{"properties" => properties, "required" => required} = @schemas["FileProvider"]
    fields = provider("fairfax") |> Map.keys() |> Enum.sort()

    assert {Enum.sort(Map.keys(properties)), Enum.sort(required)} == {fields, fields}
  end

  test "is what the OpenAPI document lists under a snapshot's providers" do
    assert get_in(@schemas, ["RoutingSnapshot", "properties", "providers", "items"]) ==
             %{"$ref" => "#/components/schemas/FileProvider"}
  end
end
