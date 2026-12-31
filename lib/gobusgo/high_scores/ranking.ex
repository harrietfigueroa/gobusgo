defmodule Gobusgo.HighScores.Ranking do
  @entry_count_max 10

  @moduledoc """
  The order of a list's entries and the #{@entry_count_max} it keeps.
  Everything here is pure.

  The better score comes first, of equal scores the one with the lower
  number, which was accepted earlier, and of equal numbers, which only two
  servers at once give out, the one with the lower id. So the order of a set
  of entries is the same however they are read, and the ten best of a set
  stay the ten best when any entry past them is left out.
  """

  alias Gobusgo.Assert
  alias Gobusgo.HighScores.Entry
  alias Gobusgo.HighScores.Lists

  @typedoc "Entries in order, the best first, at most `entry_count_max/0`."
  @type entries :: [Entry.t()]

  @type insertion ::
          {:entered, %{place: pos_integer(), entries: entries(), pushed_out: [Entry.t()]}}
          | :past_end

  @doc "Entries a list keeps at most."
  @spec entry_count_max() :: pos_integer()
  def entry_count_max, do: @entry_count_max

  @doc "The best of `entries`, given in any order, and the rest, both in order."
  @spec best(Lists.name(), [Entry.t()]) :: {entries(), [Entry.t()]}
  def best(name, entries) when is_list(entries) do
    entries
    |> Enum.sort(&before?(name, &1, &2))
    |> Enum.split(@entry_count_max)
  end

  @doc """
  Whether a new score enters `entries`, a list's own. A score equal to the
  last of a full list does not, since that one was accepted earlier.
  """
  @spec enters?(entries(), %{list: Lists.name(), score: pos_integer()}) :: boolean()
  def enters?(entries, %{list: name, score: score}) do
    assert_count(entries)

    if length(entries) < @entry_count_max do
      true
    else
      Lists.better?(name, %{score: score, than: List.last(entries).score})
    end
  end

  @doc """
  Puts `entry` in its place among `entries`, whose ids must not hold its own.
  Returns the place, counted from one, with the entries that stay and the one
  pushed out, or `:past_end` for an entry behind all of a full list.
  """
  @spec insert(entries(), %{list: Lists.name(), entry: Entry.t()}) :: insertion()
  def insert(entries, %{list: name, entry: entry}) do
    assert_count(entries)
    Assert.condition(place(entries, entry.id) == :not_held, "an id must be in a list once")
    {kept, pushed_out} = best(name, [entry | entries])

    case place(kept, entry.id) do
      {:held, %{place: place}} ->
        {:entered, %{place: place, entries: kept, pushed_out: pushed_out}}

      :not_held ->
        :past_end
    end
  end

  @doc "The entry of `id` and its place among `entries`, counted from one."
  @spec place(entries(), Entry.id()) ::
          {:held, %{place: pos_integer(), entry: Entry.t()}} | :not_held
  def place(entries, id) do
    case Enum.find_index(entries, &(&1.id == id)) do
      nil -> :not_held
      index -> {:held, %{place: index + 1, entry: Enum.at(entries, index)}}
    end
  end

  defp before?(_name, %{score: score} = left, %{score: score} = right) do
    {left.number, left.id} <= {right.number, right.id}
  end

  defp before?(name, left, right) do
    Lists.better?(name, %{score: left.score, than: right.score})
  end

  defp assert_count(entries) do
    count = length(entries)
    Assert.condition(count <= @entry_count_max, "a list holds #{count} entries")
  end
end
