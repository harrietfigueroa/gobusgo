defmodule Gobusgo.HighScores.RankingTest do
  # Checks the order of a list and the ten it keeps, on lists where the lower
  # and where the higher score is better. An entry is written as its score and
  # number, with an id made from the number.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.HighScores.Ranking

  @lower "solitaire"
  @higher "train-snake"

  defp entry({score, number}), do: entry({score, number, number})

  defp entry({score, number, id_number}) do
    id = id_number |> Integer.to_string(16) |> String.downcase() |> String.pad_leading(32, "0")
    %{id: id, initials: "ADA", score: score, date: ~D[2026-12-30], number: number}
  end

  defp entries(pairs), do: Enum.map(pairs, &entry/1)
  defp pairs(entries), do: Enum.map(entries, &{&1.score, &1.number})

  describe "best/2" do
    for {name, list, given, ordered} <- [
          {"the lower time first", @lower, [{30, 1}, {20, 2}, {25, 3}],
           [{20, 2}, {25, 3}, {30, 1}]},
          {"the higher count first", @higher, [{30, 1}, {20, 2}, {35, 3}],
           [{35, 3}, {30, 1}, {20, 2}]},
          {"the earlier of two equal times first", @lower, [{30, 2}, {30, 1}],
           [{30, 1}, {30, 2}]},
          {"the earlier of two equal counts first", @higher, [{30, 2}, {30, 1}],
           [{30, 1}, {30, 2}]}
        ] do
      test "puts #{name}" do
        {kept, []} = Ranking.best(unquote(list), entries(unquote(given)))
        assert pairs(kept) == unquote(ordered)
      end
    end

    test "orders one score and one number by id" do
      given = [entry({30, 1, 2}), entry({30, 1, 1})]
      {kept, []} = Ranking.best(@higher, given)
      assert kept == Enum.reverse(given)
    end

    test "keeps ten and gives back the rest, whatever order they come in" do
      given = entries(for number <- 1..13, do: {number, number})
      {kept, rest} = Ranking.best(@higher, given)

      assert pairs(kept) == for(number <- 13..4//-1, do: {number, number})
      assert pairs(rest) == [{3, 3}, {2, 2}, {1, 1}]
      assert Ranking.best(@higher, Enum.reverse(given)) == {kept, rest}
    end
  end

  describe "enters?/2" do
    test "takes any score while the list has room" do
      nine = entries(for number <- 1..9, do: {100, number})
      assert Ranking.enters?(nine, %{list: @higher, score: 1})
      assert Ranking.enters?([], %{list: @lower, score: 360_000})
    end

    for {list, score, enters} <- [
          {@higher, 51, true},
          {@higher, 50, false},
          {@higher, 49, false},
          {@lower, 49, true},
          {@lower, 50, false},
          {@lower, 51, false}
        ] do
      test "answers #{enters} for #{score} against a tenth of 50 in #{list}" do
        ten = entries(for number <- 1..10, do: {50, number})

        assert Ranking.enters?(ten, %{list: unquote(list), score: unquote(score)}) ==
                 unquote(enters)
      end
    end
  end

  describe "insert/2" do
    test "gives the place, counted from one" do
      held = entries([{50, 1}, {40, 2}, {30, 3}])

      for {pair, place} <- [{{60, 4}, 1}, {{50, 4}, 2}, {{35, 4}, 3}, {{30, 4}, 4}] do
        assert {:entered, %{place: ^place, pushed_out: []}} =
                 Ranking.insert(held, %{list: @higher, entry: entry(pair)})
      end
    end

    test "puts an entry found late before an equal one accepted after it" do
      held = entries([{50, 1}, {50, 3}])

      assert {:entered, %{place: 2, entries: entries}} =
               Ranking.insert(held, %{list: @higher, entry: entry({50, 2})})

      assert pairs(entries) == [{50, 1}, {50, 2}, {50, 3}]
    end

    test "pushes the last of ten out" do
      ten = entries(for number <- 1..10, do: {50, number})

      assert {:entered, %{place: 1, entries: entries, pushed_out: [pushed_out]}} =
               Ranking.insert(ten, %{list: @higher, entry: entry({51, 11})})

      assert length(entries) == 10
      assert pushed_out == entry({50, 10})
    end

    test "leaves ten as they are for an entry past them" do
      ten = entries(for number <- 1..10, do: {50, number})
      assert Ranking.insert(ten, %{list: @higher, entry: entry({50, 11})}) == :past_end
    end

    test "refuses an entry it holds and names neither initials nor id" do
      held = entry({50, 1})

      error =
        assert_raise AssertionError, fn ->
          Ranking.insert([held], %{list: @higher, entry: %{held | score: 60}})
        end

      refute error.message =~ held.id
      refute error.message =~ held.initials
    end
  end

  describe "place/2" do
    test "gives the place and the entry of an id" do
      [_first, second] = held = entries([{50, 1}, {40, 2}])
      assert Ranking.place(held, second.id) == {:held, %{place: 2, entry: second}}
    end

    test "says that an id is not held" do
      assert Ranking.place(entries([{50, 1}]), entry({40, 2}).id) == :not_held
    end
  end
end
