defmodule Gobusgo.Gtfs.FeedProgress.StateTest do
  # Verifies what is due of a feed at a moment, and which copies are settled,
  # as pure functions of what became of the feed before. The dates are those
  # wanted on Monday the 28th of December 2026.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs.FeedProgress.State

  @dates [~D[2026-12-27], ~D[2026-12-28], ~D[2026-12-29]]
  @earlier_dates [~D[2026-12-26], ~D[2026-12-27], ~D[2026-12-28]]
  @views [:first]
  @moment %{now: ~U[2026-12-28 17:40:00Z], dates: @dates, views: @views}

  defp state(outcome, changes \\ %{}) do
    passed_over = if outcome in [:refused, :failed], do: %{"a" => outcome}, else: %{}

    processed = %{
      outcome: outcome,
      sha256: "a",
      dates: @dates,
      views: @views,
      passed_over: passed_over
    }

    %{
      State.new()
      | asked_at: ~U[2026-12-28 17:02:00Z],
        processed: Map.merge(processed, changes)
    }
  end

  test "a new feed is asked for" do
    assert State.step(State.new(), @moment) == :ask
  end

  for {name, asked_at, step} <- [
        {"waits for the rest of the hour it was asked in", ~U[2026-12-28 17:00:00Z], :wait},
        {"is asked for in the next hour", ~U[2026-12-28 16:59:59Z], :ask},
        {"is asked for a day later at the same hour", ~U[2026-12-27 17:40:00Z], :ask}
      ] do
    test "a published feed #{name}" do
      state = %{state(:published) | asked_at: unquote(Macro.escape(asked_at))}
      assert State.step(state, @moment) == unquote(step)
    end
  end

  # The last request was made at 17:02.
  for {count, now, step} <- [
        {1, ~U[2026-12-28 17:06:59Z], :wait},
        {1, ~U[2026-12-28 17:07:00Z], :ask},
        {2, ~U[2026-12-28 17:11:59Z], :wait},
        {2, ~U[2026-12-28 17:12:00Z], :ask},
        {4, ~U[2026-12-28 17:42:00Z], :ask},
        {5, ~U[2026-12-28 18:01:59Z], :wait},
        {5, ~U[2026-12-28 18:02:00Z], :ask},
        {40, ~U[2026-12-28 18:01:59Z], :wait},
        {40, ~U[2026-12-28 18:02:00Z], :ask}
      ] do
    test "after #{count} requests without a copy the step at #{now} is #{step}" do
      state = %{
        State.new()
        | asked_at: ~U[2026-12-28 17:02:00Z],
          unanswered_count: unquote(count)
      }

      assert State.step(state, %{@moment | now: unquote(Macro.escape(now))}) == unquote(step)
    end
  end

  for outcome <- [:published, :publish_failed, :refused, :failed, :unfinished] do
    test "a feed that was #{outcome} is processed again once the dates move, before it is asked for" do
      state = state(unquote(outcome), %{dates: @earlier_dates})
      assert State.step(%{state | asked_at: ~U[2026-12-28 16:00:00Z]}, @moment) == :process_stored
    end
  end

  for {outcome, step} <- [
        publish_failed: :process_stored,
        unfinished: :process_stored,
        refused: :wait,
        failed: :wait
      ] do
    test "a feed that was #{outcome} has the step #{step} within the hour" do
      assert State.step(state(unquote(outcome)), @moment) == unquote(step)
    end
  end

  test "a published feed is processed again once a view was started anew" do
    assert State.step(state(:published, %{views: [:second]}), @moment) == :process_stored
  end

  for {name, outcome, changes, settled} <- [
        {"published", :published, %{}, :published},
        {"published to other views", :published, %{views: [:second]}, nil},
        {"published for other dates", :published, %{dates: @earlier_dates}, nil},
        {"refused", :refused, %{}, :refused},
        {"refused while other views ran", :refused, %{views: [:second]}, :refused},
        {"refused for other dates", :refused, %{dates: @earlier_dates}, nil},
        {"published in part", :publish_failed, %{}, nil},
        {"ended by its bounds", :failed, %{}, nil}
      ] do
    test "a copy that was #{name} is settled as #{inspect(settled)}" do
      state = state(unquote(outcome), unquote(Macro.escape(changes)))
      assert State.settled(state, "a", @moment) == unquote(settled)
    end
  end

  test "another copy is not settled" do
    assert State.settled(state(:published), "b", @moment) == nil
    assert State.settled(State.new(), "a", @moment) == nil
  end

  test "a copy passed over stays settled while an older one is published" do
    state = state(:published, %{passed_over: %{"b" => :refused, "c" => :failed}})

    assert for(sha256 <- ["a", "b", "c"], do: State.settled(state, sha256, @moment)) ==
             [:published, :refused, nil]
  end
end
