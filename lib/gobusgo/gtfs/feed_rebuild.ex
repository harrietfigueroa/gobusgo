defmodule Gobusgo.Gtfs.FeedRebuild do
  @budget_ms 120_000
  @deadline_ms 130_000
  @copy_ms_max Gobusgo.Gtfs.CopyWalk.copy_ms_max()

  @moduledoc """
  Fills the views from the stored copies of the feeds a region serves, so that
  a start shows their schedules without asking an agency.

  The feeds are those of the providers `Gobusgo.Credits.served_by/2` gives for
  the family `:gtfs`, so the copies of a provider whose permission is missing
  are not read. Each is walked by `Gobusgo.Gtfs.CopyWalk`, one feed after
  another: each processing holds a feed's tables in memory, and one at a time
  bounds the memory of a start by the largest feed.

  A feed is begun only with #{@copy_ms_max} ms left of a budget of #{@budget_ms}
  ms, the most that one copy takes, so a rebuild ends within the budget. A feed
  left out, one with no stored copy, and one whose copies cannot be used are
  left to the first check of `Gobusgo.Gtfs.FeedCycle`, which asks for every
  feed.

  `start_link/1` is the form a supervisor runs it in: it runs `run/2` in a
  process of its own, waits for it at most #{@deadline_ms} ms, and returns
  `:ignore`, so the children after it start once the rebuild has ended,
  whatever its outcome.

  ## Logs

  The line of `Gobusgo.Gtfs.FeedOutcome` for each feed a stored copy was found
  of, and `GTFS feeds rebuilt` for the whole, at `info`, or at `warning` where
  the budget left feeds out, with the counts of `t:counts/0` and `elapsed_ms`.
  A rebuild that ends otherwise logs `GTFS feed rebuild stopped` at `error`
  with the `reason`, and `err` where it crashed.

  ## Options

    * `:task_supervisor` (required): the `Task.Supervisor` the work of each
      feed runs under.
    * `:progress`, `:views`, `:clock`, `:read_options`, and
      `:process_options`: those of `Gobusgo.Gtfs.CopyWalk.context/2`.
    * `:budget_ms`: defaults to #{@budget_ms}.
  """

  require Logger

  alias Gobusgo.Credits
  alias Gobusgo.Gtfs.CopyWalk
  alias Gobusgo.Gtfs.FeedOutcome
  alias Gobusgo.Gtfs.FeedProgress
  alias Gobusgo.Gtfs.FeedProgress.State
  alias Gobusgo.Gtfs.FeedTask
  alias Gobusgo.Region

  @source_family :gtfs

  @typedoc """
  The feeds the region serves, and of those the ones the views hold a copy
  of, the ones whose copies could not be read or used, the ones no copy is
  stored of, and the ones there was no time for.
  """
  @type counts :: %{
          feed_count: non_neg_integer(),
          published_count: non_neg_integer(),
          failed_count: non_neg_integer(),
          absent_count: non_neg_integer(),
          skipped_count: non_neg_integer()
        }

  @doc "The specification of a rebuild as a supervisor's child, run once."
  @spec child_spec(Keyword.t()) :: Supervisor.child_spec()
  def child_spec(options) when is_list(options) do
    %{id: __MODULE__, start: {__MODULE__, :start_link, [options]}, restart: :temporary}
  end

  @doc """
  Runs `run/2` for the region `options[:region]` with the other options, and
  returns `:ignore`.
  """
  @spec start_link(Keyword.t()) :: :ignore
  def start_link(options) when is_list(options) do
    {%Region{} = region, run_options} = Keyword.pop!(options, :region)

    limits = %{
      task_supervisor: Keyword.fetch!(run_options, :task_supervisor),
      deadline_ms: @deadline_ms,
      heap_bytes_max: :none
    }

    case FeedTask.run(fn -> run(region, run_options) end, limits) do
      {:ok, _counts} -> :ok
      {:error, {:crashed, err}} -> log_stopped(reason: :crashed, err: err)
      {:error, reason} -> log_stopped(reason: reason)
    end

    :ignore
  end

  defp log_stopped(properties), do: Logger.error("GTFS feed rebuild stopped", properties)

  @doc "Walks the stored copies of each feed `region` serves."
  @spec run(Region.t(), Keyword.t()) :: counts()
  def run(%Region{} = region, options) when is_list(options) do
    started_ms = now_ms()
    context = CopyWalk.context(region, Keyword.put_new(options, :budget_ms, @budget_ms))
    outcomes = for %{id: id} <- Credits.served_by(region, @source_family), do: feed(id, context)

    counts = %{
      feed_count: length(outcomes),
      published_count: Enum.count(outcomes, &(&1 == :published)),
      failed_count: Enum.count(outcomes, &(&1 == :failed)),
      absent_count: Enum.count(outcomes, &(&1 == :absent)),
      skipped_count: Enum.count(outcomes, &(&1 == :skipped))
    }

    level = if counts.skipped_count == 0, do: :info, else: :warning
    properties = Map.to_list(counts) ++ [elapsed_ms: now_ms() - started_ms]
    Logger.log(level, "GTFS feeds rebuilt", properties)
    counts
  end

  defp feed(feed_id, context) do
    if CopyWalk.left_ms(context) >= @copy_ms_max, do: walk(feed_id, context), else: :skipped
  end

  defp walk(feed_id, context) do
    started_ms = now_ms()
    report = CopyWalk.run(%{feed_id: feed_id, held: nil, asked?: false}, context)

    if absent?(report) do
      :absent
    else
      FeedOutcome.log(%{
        step: :process_stored,
        report: report,
        agency_id: feed_id,
        elapsed_ms: now_ms() - started_ms
      })

      outcome(feed_id, context)
    end
  end

  # A first start finds no copy, which is no failure.
  defp absent?(%{results: [%{processing: :no_copy} = result], faults: []}),
    do: not is_map_key(result, :process_error)

  defp absent?(_report), do: false

  # The views can hold an older copy where the newest one was refused.
  defp outcome(feed_id, %{progress: progress, moment: moment}) do
    if progress |> FeedProgress.state(feed_id) |> State.in_use?(moment) do
      :ok = FeedProgress.note_attempted(progress, feed_id)
      :published
    else
      :failed
    end
  end

  defp now_ms, do: System.monotonic_time(:millisecond)
end
