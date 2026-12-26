defmodule Gobusgo.Credits.WithdrawalProcedureTest do
  # Compares the prefixes the withdrawal procedure lists for deletion with
  # those of the retention rules, which name every dataset the application
  # stores on its own, so a dataset added later fails here until the
  # procedure lists it, and checks that each fixture directory it names for
  # deletion exists.
  use ExUnit.Case, async: true

  alias Gobusgo.RetentionPolicy
  alias Gobusgo.Usage

  @procedure File.read!("docs/withdrawing-a-provider.md")

  defp listed_prefixes do
    for [_row, prefix] <- Regex.scan(~r/^\| `([^`]+)` \|/m, @procedure), do: prefix
  end

  defp stored_prefixes do
    prefixes = Enum.map(RetentionPolicy.rules(), &(&1.prefix <> "/"))
    prefixes -- [Usage.Records.prefix() <> "/"]
  end

  test "lists a prefix over every dataset that holds a provider's data" do
    listed = listed_prefixes()
    assert Enum.reject(stored_prefixes(), &String.starts_with?(&1, listed)) == []
  end

  test "names recorded fixtures that exist" do
    directories =
      for [_match, path] <- Regex.scan(~r{`(test/fixtures/[^`]+/)`}, @procedure), do: path

    assert directories != []
    assert Enum.reject(directories, &File.dir?/1) == []
  end

  test "lists no prefix that holds no dataset" do
    stored = stored_prefixes()

    unused =
      Enum.reject(listed_prefixes(), fn listed ->
        Enum.any?(stored, &String.starts_with?(&1, listed))
      end)

    assert unused == []
  end
end
