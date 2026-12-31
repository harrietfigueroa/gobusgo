defmodule Gobusgo.HighScores.ListsTest do
  # Checks the table of lists: which scores each takes, from both sides of
  # every bound, and that each bound follows from the constants of the games'
  # Rust source, by reading that source.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.HighScores.Lists

  @games_path "core/gobusgo-core/src/games"
  @names [
    "sudoku-easy",
    "sudoku-medium",
    "sudoku-hard",
    "train-snake",
    "solitaire",
    "blackjack"
  ]

  # The fewest seconds between two acts the lowest times assume.
  @sudoku_seconds_per_cell 0.5
  @solitaire_seconds_per_move 0.2

  test "holds the six lists" do
    assert Lists.names() == @names
  end

  describe "name?/1" do
    for name <- @names do
      test "knows #{name}" do
        assert Lists.name?(unquote(name))
      end
    end

    for other <- ["", "sudoku", "Blackjack", "blackjack\n", nil, :blackjack, 1, ["blackjack"]] do
      test "refuses #{inspect(other)}" do
        refute Lists.name?(unquote(other))
      end
    end
  end

  describe "possible?/2" do
    for {name, score_min, score_max} <- [
          {"sudoku-easy", 20, 360_000},
          {"sudoku-medium", 25, 360_000},
          {"sudoku-hard", 26, 360_000},
          {"train-snake", 1, 285},
          {"solitaire", 15, 360_000},
          {"blackjack", 5, 7_650}
        ] do
      test "takes #{name} from #{score_min} to #{score_max}" do
        assert Lists.possible?(unquote(name), unquote(score_min))
        assert Lists.possible?(unquote(name), unquote(score_max))
      end

      test "refuses #{name} past #{score_min} and #{score_max}" do
        step = Lists.list(unquote(name)).score_step
        refute Lists.possible?(unquote(name), unquote(score_min) - step)
        refute Lists.possible?(unquote(name), unquote(score_max) + step)
      end
    end

    for score <- [6, 9, 101, 104] do
      test "refuses #{score} chips, which no hand leaves" do
        refute Lists.possible?("blackjack", unquote(score))
      end
    end

    for score <- [nil, 30.0, "30", :infinity, [], %{}, true, -30] do
      test "refuses #{inspect(score)}, which is no count" do
        for name <- @names do
          refute Lists.possible?(name, unquote(Macro.escape(score)))
        end
      end
    end
  end

  describe "possible_somewhere?/1" do
    for score <- [1, 7, 286, 360_000] do
      test "takes #{score}" do
        assert Lists.possible_somewhere?(unquote(score))
      end
    end

    for value <- [0, -1, 360_001, 20.0, "20", nil, true, [20]] do
      test "refuses #{inspect(value)}" do
        refute Lists.possible_somewhere?(unquote(value))
      end
    end
  end

  describe "better?/2" do
    for {name, better, worse} <- [
          {"sudoku-easy", 20, 21},
          {"sudoku-medium", 25, 26},
          {"sudoku-hard", 26, 27},
          {"solitaire", 15, 16},
          {"train-snake", 2, 1},
          {"blackjack", 10, 5}
        ] do
      test "ranks #{better} above #{worse} in #{name}" do
        assert Lists.better?(unquote(name), %{score: unquote(better), than: unquote(worse)})
        refute Lists.better?(unquote(name), %{score: unquote(worse), than: unquote(better)})
      end

      test "ranks neither of two equal scores in #{name}" do
        refute Lists.better?(unquote(name), %{score: unquote(better), than: unquote(better)})
      end
    end
  end

  test "list/1 refuses an unknown name and leaves it out of the message" do
    error = assert_raise AssertionError, fn -> Lists.list("chess-of-ada") end
    refute error.message =~ "ada"
  end

  describe "the bounds follow from the games' source" do
    for level <- ["Easy", "Medium", "Hard"] do
      test "Sudoku #{level}, from the clues it leaves and its longest time" do
        list = Lists.list("sudoku-" <> String.downcase(unquote(level)))
        cell_count = Integer.pow(constant("sudoku_solver.rs", "SIDE"), 2)
        blank_count = cell_count - clue_count_max(unquote(level))

        assert list.score_min == floor(blank_count * @sudoku_seconds_per_cell)
        assert list.score_max == div(constant("sudoku_play.rs", "ELAPSED_MS_MAX"), 1_000)
        assert list.score_step == 1
      end
    end

    test "Train, from its board and its first train" do
      list = Lists.list("train-snake")
      cell_count = Integer.pow(constant("train_snake.rs", "BOARD_SIDE"), 2)

      assert list.score_max == cell_count - constant("train_snake.rs", "TRAIN_LENGTH_FIRST")
      assert list.score_min == 1
      assert list.score_step == 1
    end

    test "Solitaire, from a move for each card and for each turn of the deck" do
      list = Lists.list("solitaire")

      move_count_min =
        constant("card.rs", "CARD_COUNT") + constant("solitaire.rs", "DECK_CARD_COUNT_MAX")

      assert list.score_min == floor(move_count_min * @solitaire_seconds_per_move)
      assert list.score_max == div(constant("solitaire.rs", "ELAPSED_MS_MAX"), 1_000)
      assert list.score_step == 1
    end

    test "Blackjack, from the most each hand wins with the chips of the one before" do
      list = Lists.list("blackjack")
      hands = 1..constant("blackjack.rs", "HAND_COUNT_MAX")

      chips_max =
        Enum.reduce(hands, constant("blackjack.rs", "CHIPS_FIRST"), fn _hand, chips ->
          chips + net_chips_max(chips)
        end)

      assert list.score_max == chips_max
      assert list.score_min == constant("blackjack.rs", "CHIPS_STEP")
      assert list.score_step == constant("blackjack.rs", "CHIPS_STEP")
    end
  end

  # The most a hand wins with `chips` to stake: a bet for each stake the chips
  # cover, or half as much again as one bet for a natural.
  defp net_chips_max(chips) do
    stake_count_max = constant("blackjack.rs", "STAKE_COUNT_MAX")

    blackjack_bets()
    |> Enum.filter(&(&1 <= chips))
    |> Enum.map(&max(&1 * min(stake_count_max, div(chips, &1)), &1 + div(&1, 2)))
    |> Enum.max()
  end

  defp blackjack_bets do
    [_all, bets] = Regex.run(~r/const BETS: \[u16; 4\] = \[([^\]]+)\];/, source("blackjack.rs"))

    bets
    |> String.split(",")
    |> Enum.map(fn bet ->
      case String.trim(bet) do
        "BET_" <> _rest = name -> constant("blackjack.rs", name)
        digits -> String.to_integer(digits)
      end
    end)
  end

  defp clue_count_max(level) do
    pattern = ~r/Self::#{level} => LevelRules \{[^}]*clue_count_max: (\d+),/
    [_all, digits] = Regex.run(pattern, source("sudoku_puzzle.rs"))
    String.to_integer(digits)
  end

  defp constant(file, name) do
    pattern = ~r/const #{name}: \w+ = ([\d_]+)(?:\.0)?;/

    case Regex.run(pattern, source(file)) do
      [_all, digits] -> digits |> String.replace("_", "") |> String.to_integer()
      nil -> flunk("#{file} declares no #{name}")
    end
  end

  defp source(file), do: File.read!(Path.join(@games_path, file))
end
