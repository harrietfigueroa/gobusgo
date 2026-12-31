defmodule Gobusgo.HighScores.BudgetTest do
  # Checks the two rates as pure functions of the time they are given: the
  # burst, the pace after it, and that time unused past the burst is lost.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.HighScores.Budget

  defp take_all(budget, now_ms, count \\ 0) do
    case Budget.take(budget, now_ms) do
      {:ok, budget} -> take_all(budget, now_ms, count + 1)
      :exhausted -> {budget, count}
    end
  end

  for {name, settings, burst_count, minute_count} <- [
        {"a list's writes", quote(do: Budget.list_writes()), 20, 10},
        {"a page's sends", quote(do: Budget.page_sends()), 6, 3}
      ] do
    describe name do
      test "come #{burst_count} at once" do
        assert {_budget, unquote(burst_count)} = unquote(settings) |> Budget.new(0) |> take_all(0)
      end

      test "come #{minute_count} a minute after that" do
        {budget, _count} = unquote(settings) |> Budget.new(0) |> take_all(0)

        assert {_budget, unquote(minute_count)} = take_all(budget, 60_000)
      end

      test "come one at a time as the minute passes" do
        interval_ms = div(60_000, unquote(minute_count))
        {budget, _count} = unquote(settings) |> Budget.new(0) |> take_all(0)

        assert Budget.take(budget, interval_ms - 1) == :exhausted
        assert {_budget, 1} = take_all(budget, interval_ms)
      end

      test "gather no more than #{burst_count} in a day" do
        {budget, _count} = unquote(settings) |> Budget.new(0) |> take_all(0)

        assert {_budget, unquote(burst_count)} = take_all(budget, 86_400_000)
      end
    end
  end

  test "keeps the part of an interval that has passed" do
    {budget, _count} = Budget.list_writes() |> Budget.new(0) |> take_all(0)
    {:ok, budget} = Budget.take(budget, 9_000)

    assert Budget.take(budget, 11_999) == :exhausted
    assert {:ok, _budget} = Budget.take(budget, 12_000)
  end

  test "starts at any reading of the clock" do
    assert {_budget, 20} = Budget.list_writes() |> Budget.new(-5_000) |> take_all(-5_000)
  end

  test "refuses a clock that goes back" do
    budget = Budget.new(Budget.list_writes(), 10)
    assert_raise AssertionError, fn -> Budget.take(budget, 9) end
  end
end
