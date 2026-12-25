defmodule Gobusgo.Transit.IdentifierTest do
  # Verifies the rule for an identifier a filter can name against texts
  # written out by hand on each side of it.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Transit.Identifier

  @refused [
    {"an empty text", ""},
    {"a text with a comma", "1,40"},
    {"a text of 129 bytes", String.duplicate("a", 129)},
    {"a number", 40}
  ]

  describe "filterable?/1" do
    for {name, value} <- [
          {"an identifier", "40_100479"},
          {"a text of 128 bytes", String.duplicate("a", 128)}
        ] do
      test "is true for #{name}" do
        assert Identifier.filterable?(unquote(value))
      end
    end

    for {name, value} <- [{"no value", nil} | @refused] do
      test "is false for #{name}" do
        refute Identifier.filterable?(unquote(value))
      end
    end
  end

  describe "filterable_or_nil?/1" do
    test "is true for no value" do
      assert Identifier.filterable_or_nil?(nil)
    end

    for {name, value} <- @refused do
      test "is false for #{name}" do
        refute Identifier.filterable_or_nil?(unquote(value))
      end
    end
  end

  describe "assert_filterable/2" do
    test "names the identifier it raises for" do
      assert_raise AssertionError, ~r/route identifier/, fn ->
        Identifier.assert_filterable("1,2", "route identifier")
      end
    end
  end
end
