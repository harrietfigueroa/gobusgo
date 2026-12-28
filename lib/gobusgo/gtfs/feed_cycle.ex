defmodule Gobusgo.Gtfs.FeedCycle do
  @interval_ms 300_000
  @deadline_ms 290_000
  @budget_ms_default 280_000
  @record_deadline_ms 150_000
  @recall_deadline_ms 20_000
  @carry_deadline_ms 20_000
  @stored_ms_max Gobusgo.Gtfs.CopyWalk.copy_ms_max()
  @ask_ms_max @record_deadline_ms + @stored_ms_max

  @moduledoc """
  One check of the GTFS feeds a region serves: asks for those that are due,
  and processes the copies the views do not hold yet, one feed after another.
  The scheduler of `spec/1` runs one every #{@interval_ms} ms.

  The feeds are those of the providers `Gobusgo.Credits.served_by/2` gives
  for the family `:gtfs`, so a provider whose permission is missing has its
  feed neither asked for nor processed. `Gobusgo.Gtfs.FeedProgress.State`
  says what is due of each.

    * **A feed is asked for once an hour**, through
      `Gobusgo.Gtfs.FeedRecorder`, and one that no copy is stored of sooner,
      after delays that grow to an hour. The store holds the requests that
      brought no copy, so a restart keeps the delay. A feed asked for once an
      hour stays so while the store cannot be read and the application keeps
      running. After a restart nothing is known of a feed whose files cannot
      be listed, so it has the growing delays, whether a copy is stored or
      not, until one is found or fetched.
    * **Its copy is processed** by `Gobusgo.Gtfs.CopyWalk` unless it is
      settled: published to the views as they are, or refused, for the same
      service dates. Where the feed cannot be had, the newest copy stored
      takes its place, and where a copy cannot be used, an older one.
    * **The service dates move at the region's local midnight.** The first
      check after it processes the stored copies of each feed before any
      feed is asked for, so a check begins at most #{@interval_ms} ms after
      midnight and waits for no agency.
    * **The copy in use is stored again beside a newer one that cannot be
      used**, on each UTC date the agency answers, so the retention deletes
      neither.

  A feed that fails holds back no other. The feeds whose dates moved come
  first, then the one asked for the longest ago. A feed that is asked for
  takes at most #{@ask_ms_max} ms, and one whose stored copy is processed
  #{@stored_ms_max} ms, up to the first copy processed. None is begun with
  less of `:budget_ms` left, and it is still due at the next check. What
  follows the first copy is done only while the budget has the time for it.

  ## Results

  `{:ok, counts}`, whatever became of the feeds: a feed has its own time to be
  tried again, and a scheduler that backed off would hold back the others.
  `counts` holds `:feed_count`, the feeds the region serves, `:due_count`,
  `:failed_count`, the refused ones included, and `:skipped_count`.

  ## Logs

  One line for each feed something was done with, that of
  `Gobusgo.Gtfs.FeedOutcome`.

  A check that leaves feeds out logs `GTFS feeds left to the next check` at
  `warning` with `skipped_count`.

  The first check after a start logs, of a feed that no copy is stored of,
  `GTFS feed requests recalled` with `agency_id` and `unanswered_count` at
  `info`, or at `warning` with `cause` where the store could not be read,
  which holds the feed back as a request would.

  ## Options

    * `:task_supervisor` (required): the `Task.Supervisor` the work of each
      feed runs under.
    * `:progress`: the `Gobusgo.Gtfs.FeedProgress` process. Defaults to the
      one of that name.
    * `:views`: the names of the views the records are published to. Defaults
      to the application's.
    * `:clock`: returns the current UTC time. Defaults to
      `DateTime.utc_now/0`.
    * `:budget_ms`: defaults to #{@budget_ms_default}.
    * `:record_options`: options of `Gobusgo.Gtfs.FeedRecorder.record/2`.
    * `:process_options`: options of `Gobusgo.Gtfs.FeedProcessor.process/2`.
  """

  require Logger

  alias Gobusgo.Credits
  alias Gobusgo.Gtfs.CopyWalk
  alias Gobusgo.Gtfs.FeedOutcome
  alias Gobusgo.Gtfs.FeedProgress
  alias Gobusgo.Gtfs.FeedProgress.State
  alias Gobusgo.Gtfs.FeedRecorder
  alias Gobusgo.Gtfs.Feeds
  alias Gobusgo.Gtfs.FeedTask
  alias Gobusgo.Gtfs.StoredFeeds
  alias Gobusgo.Region
  alias Gobusgo.Scheduler

  @source_family :gtfs
  @scheduler Gobusgo.Gtfs.FeedScheduler

  @type counts :: %{
          feed_count: non_neg_integer(),
          due_count: non_neg_integer(),
          failed_count: non_neg_integer(),
          skipped_count: non_neg_integer()
        }

  @doc """
  The spec of the source for `Gobusgo.Scheduler`. `options[:region]` is the
  region served, and the others are options of `run/2`.
  """
  @spec spec(Keyword.t()) :: Scheduler.spec()
  def spec(options) when is_list(options) do
    {%Region{} = region, run_options} = Keyword.pop!(options, :region)

    %{
      name: @scheduler,
      run: fn -> run(region, run_options) end,
      cadence: %{policy: {:fixed, @interval_ms}, signals: &no_signals/0},
      deadline_ms: @deadline_ms
    }
  end

  defp no_signals, do: %{}

  @doc "Does what is due of each feed `region` serves."
  @spec run(Region.t(), Keyword.t()) :: {:ok, counts()}
  def run(%Region{} = region, options) when is_list(options) do
    {record_options, walk_options} = Keyword.pop(options, :record_options, [])
    context = context(region, record_options, walk_options)
    feeds = for %{id: id} <- Credits.served_by(region, @source_family), do: Feeds.feed(id)
    Enum.each(feeds, &recall(&1, context))
    due = due(feeds, context)
    note_waiting(feeds, due, context)

    outcomes =
      for {step, feed} <- due do
        if CopyWalk.left_ms(context) >= step_ms_max(step),
          do: check(step, feed, context),
          else: :skipped
      end

    skipped_count = Enum.count(outcomes, &(&1 == :skipped))

    if skipped_count >= 1 do
      Logger.warning("GTFS feeds left to the next check", skipped_count: skipped_count)
    end

    {:ok,
     %{
       feed_count: length(feeds),
       due_count: length(due),
       failed_count: Enum.count(outcomes, &(&1 in [:refused, :failed])),
       skipped_count: skipped_count
     }}
  end

  defp context(region, record_options, walk_options) do
    walk_options =
      walk_options
      |> Keyword.put_new(:budget_ms, @budget_ms_default)
      |> Keyword.put(:read_options, Keyword.get(record_options, :read_options, []))

    context = CopyWalk.context(region, walk_options)
    Map.put(context, :record_options, Keyword.put(record_options, :now, context.moment.now))
  end

  # A feed held back for the requests made before a restart was attempted by
  # them.
  defp note_waiting(feeds, due, %{progress: progress}) do
    due_ids = for {_step, %{id: id}} <- due, do: id

    for %{id: id} <- feeds, id not in due_ids do
      :ok = FeedProgress.note_attempted(progress, id)
    end
  end

  # Takes up the delay of a feed that nothing is known of, where no copy is
  # stored of it or the store does not say.
  defp recall(%{id: feed_id}, context) do
    case FeedProgress.state(context.progress, feed_id) do
      %{asked_at: nil, processed: nil} ->
        options = [today: context.today, read_options: context.read_options]
        find = fn -> StoredFeeds.unanswered_requests(feed_id, options) end

        case FeedTask.run(find, limits(@recall_deadline_ms, context)) do
          {:ok, {:ok, %{count: 0}}} ->
            :ok

          {:ok, {:ok, %{count: count, last_asked_at: last_asked_at}}} ->
            note_unanswered(feed_id, last_asked_at, count, context)

            Logger.info("GTFS feed requests recalled",
              agency_id: feed_id,
              unanswered_count: count
            )

          {:ok, {:error, reason}} ->
            hold_back(feed_id, reason, context)

          {:error, reason} ->
            hold_back(feed_id, reason, context)
        end

      _known ->
        :ok
    end
  end

  defp hold_back(feed_id, reason, context) do
    note_unanswered(feed_id, context.moment.now, 1, context)

    Logger.warning("GTFS feed requests recalled",
      agency_id: feed_id,
      unanswered_count: 1,
      cause: FeedOutcome.cause(reason)
    )
  end

  defp note_unanswered(feed_id, asked_at, count, %{progress: progress}) do
    :ok = FeedProgress.note_asked(progress, feed_id, asked_at)
    :ok = FeedProgress.note_unanswered(progress, feed_id, count)
  end

  defp due(feeds, %{progress: progress, moment: moment}) do
    checks =
      for feed <- feeds do
        state = FeedProgress.state(progress, feed.id)
        step = State.step(state, moment)
        {step, feed, precedence(step, state, moment)}
      end

    due = Enum.reject(checks, fn {step, _feed, _precedence} -> step == :wait end)
    for {step, feed, _precedence} <- Enum.sort_by(due, &elem(&1, 2)), do: {step, feed}
  end

  # A feed with many copies to try does not hold back the dates of another.
  defp precedence(:process_stored, state, moment) do
    if State.dates_moved?(state, moment), do: {0, 0}, else: {1, 0}
  end

  defp precedence(:ask, %{asked_at: nil}, _moment), do: {2, 0}
  defp precedence(:ask, %{asked_at: asked_at}, _moment), do: {2, DateTime.to_unix(asked_at)}
  defp precedence(:wait, _state, _moment), do: {3, 0}

  defp step_ms_max(:process_stored), do: @stored_ms_max
  defp step_ms_max(:ask), do: @ask_ms_max

  defp check(step, feed, context) do
    started_ms = now_ms()
    report = step(step, feed, context)
    :ok = FeedProgress.note_attempted(context.progress, feed.id)

    FeedOutcome.log(%{
      step: step,
      report: report,
      agency_id: feed.id,
      elapsed_ms: now_ms() - started_ms
    })
  end

  defp step(:process_stored, feed, context) do
    CopyWalk.run(%{feed_id: feed.id, held: nil, asked?: false}, context)
  end

  defp step(:ask, feed, context) do
    %{unanswered_count: unanswered_count} = FeedProgress.state(context.progress, feed.id)
    :ok = FeedProgress.note_asked(context.progress, feed.id, context.moment.now)

    recorded =
      FeedTask.run(
        fn -> FeedRecorder.record(feed, context.record_options) end,
        limits(@record_deadline_ms, context)
      )

    report =
      case recorded do
        {:ok, {:ok, recorded}} -> with_answer(feed, recorded, context)
        {:ok, {:error, %{cause: cause}}} -> without_answer(feed, cause, context)
        {:error, reason} -> without_answer(feed, reason, context)
      end

    unanswered_count = unanswered_count(stored(report), unanswered_count)
    :ok = FeedProgress.note_unanswered(context.progress, feed.id, unanswered_count)
    report
  end

  defp unanswered_count(:some, _count_before), do: 0
  # A count of 0 is that of a feed not known to lack a copy.
  defp unanswered_count(:unknown, 0), do: 0
  defp unanswered_count(_none_known, count_before), do: count_before + 1

  # Whether a copy of the feed is stored, which a walk that could not read
  # the whole store does not say.
  defp stored(%{results: [%{processing: :no_copy} = result | _older], faults: faults}) do
    if faults == [] and not is_map_key(result, :process_error), do: :none, else: :unknown
  end

  defp stored(_report), do: :some

  defp with_answer(feed, %{copy: copy, content: content} = recorded, context) do
    held = %{copy: copy, content: content}
    report = CopyWalk.run(%{feed_id: feed.id, held: held, asked?: true}, context)

    Map.merge(report, %{
      asked: recorded.kind,
      faults: Enum.uniq(recorded.faults ++ report.faults),
      carry: carry(recorded),
      older_carry: carry_accepted(feed.id, copy, context)
    })
  end

  defp without_answer(feed, cause, context) do
    %{feed_id: feed.id, held: nil, asked?: true}
    |> CopyWalk.run(context)
    |> Map.merge(%{asked: :failed, ask_error: cause})
  end

  defp carry(%{carry: {:failed, reason}}), do: reason
  defp carry(_recorded), do: nil

  # Stores the accepted copy again in the partition of the newest one, which
  # is there already, so the newest of a day's copies is the newest of all.
  # Returns why it could not, or `nil`.
  defp carry_accepted(feed_id, newest, context) do
    %{accepted: accepted} = FeedProgress.state(context.progress, feed_id)

    cond do
      accepted == nil or accepted.sha256 == newest.sha256 -> nil
      not Date.after?(newest.stored_on, accepted.stored_on) -> nil
      CopyWalk.left_ms(context) < @carry_deadline_ms -> :no_time_left
      true -> store_again(feed_id, accepted, newest.stored_on, context)
    end
  end

  defp store_again(feed_id, accepted, date, context) do
    options = Keyword.take(context.record_options, [:read_options, :write_options])
    carry = fn -> StoredFeeds.carry(accepted, date, options) end

    case FeedTask.run(carry, limits(@carry_deadline_ms, context)) do
      {:ok, {:ok, carried}} ->
        :ok = FeedProgress.note_accepted(context.progress, feed_id, carried)
        nil

      {:ok, {:error, reason}} ->
        reason

      {:error, reason} ->
        reason
    end
  end

  defp limits(deadline_ms, %{task_supervisor: task_supervisor}) do
    %{task_supervisor: task_supervisor, deadline_ms: deadline_ms, heap_bytes_max: :none}
  end

  defp now_ms, do: System.monotonic_time(:millisecond)
end
