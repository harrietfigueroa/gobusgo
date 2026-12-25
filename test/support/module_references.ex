defmodule Gobusgo.Test.ModuleReferences do
  @moduledoc """
  The modules a source file refers to in its code, read from the parsed
  source, so a module that prose names is none of them. Everything here is
  pure.

  A module counts however the code spells it: an `alias`, `import`, `use`,
  or `require`, the grouped form of one, a full name in an expression, a
  type, or an interpolation, a name shortened by an alias, a quoted atom, and
  a full name inside a `~H` template, which is where one calls a component.

  An alias holds from its line to the end of the file, whatever block it
  stands in, and a name that starts with `__MODULE__` is passed over. A
  module name put together at run time is out of reach.
  """

  @elixir_prefix "Elixir."
  @directives [:alias, :import, :require, :use]
  @module_name ~r/\b[A-Z]\w*(?:\.[A-Z]\w*)+/

  @doc """
  Returns, sorted, each module of the namespace `namespace` that the code of
  `source` refers to, the namespace's own module included. Raises on source
  that does not parse.
  """
  @spec within(String.t(), module()) :: [module()]
  def within(source, namespace) when is_binary(source) and is_atom(namespace) do
    initial = %{aliases: %{}, modules: MapSet.new()}

    {_ast, %{modules: modules}} =
      source |> Code.string_to_quoted!() |> Macro.prewalk(initial, &visit/2)

    prefix = Module.split(namespace)

    modules
    |> Enum.filter(&List.starts_with?(&1, prefix))
    |> Enum.map(&Module.concat/1)
    |> Enum.sort()
  end

  # A visited node that is done with is replaced by `nil`, so the walk goes
  # no deeper into it.
  defp visit({directive, _meta, [target | options]}, state) when directive in @directives do
    names = target |> targets() |> Enum.map(&resolve(&1, state.aliases))
    state = Enum.reduce(names, state, &add/2)
    aliases = Map.merge(state.aliases, new_aliases(directive, names, options))
    {options, %{state | aliases: aliases}}
  end

  defp visit({:__aliases__, _meta, _segments} = name, state) do
    {nil, name |> targets() |> Enum.reduce(state, &add(resolve(&1, state.aliases), &2))}
  end

  defp visit({:sigil_H, _meta, [{:<<>>, _text_meta, parts}, _modifiers]} = node, state) do
    names = for text <- parts, is_binary(text), name <- template_names(text), do: name
    {node, Enum.reduce(names, state, &add(resolve(&1, state.aliases), &2))}
  end

  defp visit(atom, state) when is_atom(atom) do
    case Atom.to_string(atom) do
      @elixir_prefix <> name -> {atom, add(String.split(name, "."), state)}
      _other -> {atom, state}
    end
  end

  defp visit(node, state), do: {node, state}

  # The names a directive's target or a plain name holds, each as its
  # segments: one, one per member of a group, or none for a name that starts
  # with `__MODULE__`.
  defp targets({{:., _dot_meta, [base, :{}]}, _meta, members}) do
    for base <- targets(base), member <- members, name <- targets(member), do: base ++ name
  end

  defp targets({:__aliases__, _meta, segments}) do
    if Enum.all?(segments, &is_atom/1), do: [Enum.map(segments, &Atom.to_string/1)], else: []
  end

  defp targets(_other), do: []

  # The short names a directive brings in: the one `:as` gives, or the last
  # segment of each name an `alias` lists.
  defp new_aliases(directive, names, options) do
    case {names, options |> List.flatten() |> Keyword.get(:as)} do
      {[name], {:__aliases__, _meta, [as]}} -> %{Atom.to_string(as) => name}
      _other when directive == :alias -> Map.new(names, &{List.last(&1), &1})
      _other -> %{}
    end
  end

  defp resolve(["Elixir" | segments], _aliases), do: segments

  defp resolve([first | rest] = segments, aliases) do
    case aliases do
      %{^first => full} -> full ++ rest
      _other -> segments
    end
  end

  defp add(segments, state), do: %{state | modules: MapSet.put(state.modules, segments)}

  defp template_names(text) do
    for [name] <- Regex.scan(@module_name, text), do: String.split(name, ".")
  end
end
