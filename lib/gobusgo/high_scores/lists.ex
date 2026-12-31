defmodule Gobusgo.HighScores.Lists do
  @seconds_max 360_000

  @moduledoc """
  The table of the high score lists: the name of each, what its scores count,
  which of two is better, and the scores it takes. A list is one row here.
  Everything here is pure.

  A list takes the scores a game can end with. The lowest times are
  estimates, set low enough that no real win is refused: half a second for
  each cell the fullest Sudoku of a level leaves blank, and a fifth of a
  second for each of the 76 moves the shortest Solitaire takes. The longest
  time, #{@seconds_max} seconds, is the most a game's clock counts.
  """

  alias Gobusgo.Assert

  @type name :: String.t()

  @type t :: %{
          name: name(),
          better: :lower | :higher,
          unit: :seconds | :riders | :chips,
          score_min: pos_integer(),
          score_max: pos_integer(),
          score_step: pos_integer()
        }

  @lists [
    %{
      name: "sudoku-easy",
      better: :lower,
      unit: :seconds,
      score_min: 20,
      score_max: @seconds_max,
      score_step: 1
    },
    %{
      name: "sudoku-medium",
      better: :lower,
      unit: :seconds,
      score_min: 25,
      score_max: @seconds_max,
      score_step: 1
    },
    %{
      name: "sudoku-hard",
      better: :lower,
      unit: :seconds,
      score_min: 26,
      score_max: @seconds_max,
      score_step: 1
    },
    %{
      name: "train-snake",
      better: :higher,
      unit: :riders,
      score_min: 1,
      score_max: 285,
      score_step: 1
    },
    %{
      name: "solitaire",
      better: :lower,
      unit: :seconds,
      score_min: 15,
      score_max: @seconds_max,
      score_step: 1
    },
    %{
      name: "blackjack",
      better: :higher,
      unit: :chips,
      score_min: 5,
      score_max: 7_650,
      score_step: 5
    }
  ]

  @names Enum.map(@lists, & &1.name)
  @lists_by_name Map.new(@lists, &{&1.name, &1})
  @score_min @lists |> Enum.map(& &1.score_min) |> Enum.min()
  @score_max @lists |> Enum.map(& &1.score_max) |> Enum.max()

  @doc "The name of every list, in the order they are shown."
  @spec names() :: [name(), ...]
  def names, do: @names

  @doc "Whether `value` is the name of a list."
  @spec name?(term()) :: boolean()
  def name?(value), do: value in @names

  @doc "The list of the name `name`, which must be one of `names/0`."
  @spec list(name()) :: t()
  def list(name) do
    Assert.condition(name?(name), "the name must be one of #{inspect(@names)}")
    @lists_by_name[name]
  end

  @doc "Whether a game of the list `name` can end with `score`, which is any term."
  @spec possible?(name(), term()) :: boolean()
  def possible?(name, score) when is_integer(score) do
    %{score_min: score_min, score_max: score_max, score_step: score_step} = list(name)
    in_bounds? = score >= score_min and score <= score_max
    in_bounds? and rem(score, score_step) == 0
  end

  def possible?(name, _score) do
    Assert.condition(name?(name), "the name must be one of #{inspect(@names)}")
    false
  end

  @doc """
  Whether `value`, which is any term, is a whole number from #{@score_min} to
  #{@score_max}, the lowest and the highest score of all the lists.
  """
  @spec possible_somewhere?(term()) :: boolean()
  def possible_somewhere?(value) when is_integer(value), do: value in @score_min..@score_max
  def possible_somewhere?(_value), do: false

  @doc "Whether `score` is strictly better than the score `than` in the list `name`."
  @spec better?(name(), %{score: integer(), than: integer()}) :: boolean()
  def better?(name, %{score: score, than: than}) when is_integer(score) and is_integer(than) do
    case list(name) do
      %{better: :lower} -> score < than
      %{better: :higher} -> score > than
    end
  end
end
