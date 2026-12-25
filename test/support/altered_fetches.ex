defmodule Gobusgo.Test.AlteredFetches do
  @moduledoc """
  Alters a valid fetch of a records module in one place at a time, to check
  that its decode accepts whatever its `build/1` accepts.

  Every scalar at any depth takes each of a set of odd values in turn, and
  every list is emptied and is given its first entry twice. A map or a list
  is never replaced by a value of another shape, and neither is a time or an
  atom, so that a build which refuses an altered fetch refuses it by an
  assertion.
  """

  alias Gobusgo.Assert.AssertionError

  @odd_values [
    nil,
    "",
    " ",
    "a,b",
    "a/b",
    String.duplicate("a", 129),
    "ftp://example.test",
    -1,
    1.5,
    0x1_0000_0000,
    true,
    [],
    %{}
  ]

  @doc """
  Returns each alteration of `fetch` that `build` accepts and `decode`
  refuses, as the path it is made at and the value it puts there. `build`
  returns the values of the records it builds.
  """
  @spec refused_by_decode(map(), %{
          build: (map() -> [String.t()]),
          decode: (String.t() -> {:ok, term()} | {:error, term()})
        }) :: [{[term()], term()}]
  def refused_by_decode(fetch, %{build: build, decode: decode}) when is_map(fetch) do
    for {path, value} <- alterations(fetch, []),
        record_value <- built(build, put_at(fetch, path, value)),
        not match?({:ok, _decoded}, decode.(record_value)) do
      {path, value}
    end
  end

  # The values `build` returns, and none for a fetch it refuses.
  defp built(build, fetch) do
    build.(fetch)
  rescue
    AssertionError -> []
  end

  defp alterations(value, _path) when is_struct(value), do: []

  defp alterations(map, path) when is_map(map) do
    Enum.flat_map(map, fn {key, value} -> alterations(value, path ++ [key]) end)
  end

  defp alterations([], _path), do: []

  defp alterations([first | _rest] = list, path) do
    entries = Enum.with_index(list)
    inner = Enum.flat_map(entries, fn {value, index} -> alterations(value, path ++ [index]) end)
    [{path, []}, {path, [first | list]} | inner]
  end

  defp alterations(value, _path) when is_atom(value) and not is_boolean(value), do: []
  defp alterations(_scalar, path), do: Enum.map(@odd_values, &{path, &1})

  defp put_at(_value, [], new), do: new

  defp put_at(map, [key | rest], new) when is_map(map) do
    Map.update!(map, key, &put_at(&1, rest, new))
  end

  defp put_at(list, [index | rest], new) when is_list(list) do
    List.update_at(list, index, &put_at(&1, rest, new))
  end
end
