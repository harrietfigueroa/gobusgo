defmodule Gobusgo.Test.ModuleReferencesTest do
  # A module is found in every form code can name it in, and in no prose.
  # Each case is a source written out by hand, read for the namespace
  # `Sample.Source`; the modules exist nowhere, since the source is parsed
  # and never compiled.
  use ExUnit.Case, async: true

  alias Gobusgo.Test.ModuleReferences

  @namespace Module.concat(["Sample", "Source"])

  for {form, source, names} <- [
        {"an alias", "alias Sample.Source.Client", ["Client"]},
        {"an alias under another name", "alias Sample.Source.Client, as: Other", ["Client"]},
        {"an alias with a warning option", "alias Sample.Source.Client, warn: false", ["Client"]},
        {"a grouped alias", "alias Sample.Source.{Client, Parser.State}",
         ["Client", "Parser.State"]},
        {"a grouped alias of a wider namespace", "alias Sample.{Source.Client, Page}",
         ["Client"]},
        {"an import", "import Sample.Source.Client, only: [get: 1]", ["Client"]},
        {"a use", "use Sample.Source.Client", ["Client"]},
        {"a full name in a call", "Sample.Source.Client.get()", ["Client"]},
        {"a full name in a type", "@type t :: Sample.Source.Client.t()", ["Client"]},
        {"a full name from the root", "Elixir.Sample.Source.Client.get()", ["Client"]},
        {"a quoted atom", ~S|:"Elixir.Sample.Source.Client"|, ["Client"]},
        {"an interpolation", ~S|"at most #{Sample.Source.Client.count_max()}"|, ["Client"]},
        {"a component of a template", ~S|~H"<Sample.Source.Client.badge />"|, ["Client"]},
        {"a name shortened by an alias of a wider namespace",
         "alias Sample.{Page, Source}\nSource.Client.get()", [nil, "Client"]},
        {"a name shortened twice",
         "alias Sample.Source\nalias Source.Client, as: Other\nOther.State.new()",
         [nil, "Client", "Client.State"]}
      ] do
    test "#{form} is found" do
      expected = for name <- unquote(names), do: Module.concat(@namespace, name)
      assert ModuleReferences.within(unquote(source), @namespace) == expected
    end
  end

  for {form, source} <- [
        {"a moduledoc", ~S|@moduledoc "Reads what `Sample.Source.Client` stored."|},
        {"a moduledoc with an interpolation",
         ~S|@moduledoc "At most #{1 + 1} of `Sample.Source.Client`."|},
        {"a comment", "# Sample.Source.Client\n:ok"},
        {"a module of another namespace that ends alike",
         "alias Sample.Config.Source\nSource.new()"},
        {"a namespace whose name starts alike", "Sample.SourceList.new()"}
      ] do
    test "#{form} is none" do
      assert ModuleReferences.within(unquote(source), @namespace) == []
    end
  end
end
