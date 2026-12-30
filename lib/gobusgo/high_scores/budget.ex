defmodule Gobusgo.HighScores.Budget do
  @minute_ms 60_000
  @list_write_count_per_minute 10
  @list_write_burst_count 20
  @page_send_count_per_minute 3
  @page_send_burst_count 6

  @moduledoc """
  A budget that refills with time: a burst at once, then a steady rate. Each
  list has one of `list_writes/0`, #{@list_write_count_per_minute} writes a
  minute with a burst of #{@list_write_burst_count}, and a page's sends have
  one of `page_sends/0`, #{@page_send_count_per_minute} a minute with a burst
  of #{@page_send_burst_count}. Everything here is pure.

  A budget holds no clock: it takes the time in milliseconds on a clock that
  never goes back.
  """

  alias Gobusgo.Assert

  @type settings :: %{interval_ms: pos_integer(), burst_count: pos_integer()}

  @opaque t :: %{settings: settings(), credit_ms: non_neg_integer(), updated_ms: integer()}

  @doc "The settings of a list's writes."
  @spec list_writes() :: settings()
  def list_writes do
    %{
      interval_ms: div(@minute_ms, @list_write_count_per_minute),
      burst_count: @list_write_burst_count
    }
  end

  @doc "The settings of the scores one page sends."
  @spec page_sends() :: settings()
  def page_sends do
    %{
      interval_ms: div(@minute_ms, @page_send_count_per_minute),
      burst_count: @page_send_burst_count
    }
  end

  @doc "A full budget."
  @spec new(settings(), integer()) :: t()
  def new(%{interval_ms: interval_ms, burst_count: burst_count} = settings, now_ms)
      when is_integer(interval_ms) and is_integer(burst_count) and is_integer(now_ms) do
    Assert.condition(interval_ms >= 1, "interval_ms must be positive, got: #{interval_ms}")
    Assert.condition(burst_count >= 1, "burst_count must be positive, got: #{burst_count}")
    %{settings: settings, credit_ms: interval_ms * burst_count, updated_ms: now_ms}
  end

  @doc "Takes one from the budget at `now_ms`, or says that none is left."
  @spec take(t(), integer()) :: {:ok, t()} | :exhausted
  def take(%{settings: settings, credit_ms: credit_ms, updated_ms: updated_ms} = budget, now_ms)
      when is_integer(now_ms) do
    Assert.condition(now_ms >= updated_ms, "now_ms must not be before #{updated_ms}")
    %{interval_ms: interval_ms, burst_count: burst_count} = settings
    credit_ms = min(credit_ms + now_ms - updated_ms, interval_ms * burst_count)

    if credit_ms >= interval_ms do
      {:ok, %{budget | credit_ms: credit_ms - interval_ms, updated_ms: now_ms}}
    else
      :exhausted
    end
  end
end
