defmodule Gobusgo.Gtfs.FeedCycle do
  @interval_ms 300_000
  @deadline_ms 290_000
  @budget_ms_default 280_000
  @record_deadline_ms 150_000
  @read_deadline_ms 20_000
  @stored_ms_max @read_deadline_ms + Gobusgo.Gtfs.FeedProcessor.deadline_ms()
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
      `Gobusgo.Gtfs.FeedRecorder`. Its copy is processed by
      `Gobusgo.Gtfs.FeedProcessor` unless it is settled: published to the
      views as they are, or refused, for the same service dates. Where the
      feed cannot be had, the newest copy stored takes its place.
    * **The service dates move at the region's local midnight.** The first
      check after it processes the newest stored copy of each feed before any
      feed is asked for, so a check begins at most #{@interval_ms} ms after
      midnight and waits for no agency.

  A feed that fails holds back no other. The feeds whose dates moved come
  first, then the one asked for the longest ago. A feed that is asked for
  takes at most #{@ask_ms_max} ms, and one whose stored copy is processed
  #{@stored_ms_max} ms. None is begun with less of `:budget_ms` left, and it
  is still due at the next check.

  ## Results

  `{:ok, counts}`, whatever became of the feeds: a feed has its own time to be
  tried again, and a scheduler that backed off would hold back the others.
  `counts` holds `:feed_count`, the feeds the region serves, `:due_count`,
  `:failed_count`, the refused ones included, and `:skipped_count`.

  ## Logs

  One line for each feed something was done with: `GTFS feed asked for`, with
  the `outcome` `:fetched`, `:unchanged`, `:refused`, or `:failed`, or `GTFS
  stored feed processed`, with `:published`, `:refused`, or `:failed`. It is
  an `error` for a feed refused or failed, a `warning` where a stored copy
  could not be read or the day's copy could not be stored, and `info`
  otherwise. Its properties are those that apply of:

    * `agency_id` and `elapsed_ms`.
    * `processing`, what became of the copy: `:published`,
      `:publish_failed`, `:refused`, `:failed`, `:no_copy`, or, for a copy
      that was settled before, `:already_published` or `:already_refused`.
    * `byte_count`, `route_count`, and `record_count` of the copy and of what
      was published.
    * `ask_cause` and `process_cause`, why each failed, with the `file_name`
      and the `line_number` of a refusal, and `err` for a process that
      crashed. They name a reason and never hold a text of the feed.
    * `fault_count`, the stored copies that could not be read, and `carry`,
      why the day's copy was not stored.

  A check that leaves feeds out logs `GTFS feeds left to the next check` at
  `warning` with `skipped_count`.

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
  alias Gobusgo.Gtfs.FeedFiles
  alias Gobusgo.Gtfs.FeedProcessor
  alias Gobusgo.Gtfs.FeedProgress
  alias Gobusgo.Gtfs.FeedProgress.State
  alias Gobusgo.Gtfs.FeedRecorder
  alias Gobusgo.Gtfs.Feeds
  alias Gobusgo.Gtfs.FeedTask
  alias Gobusgo.Gtfs.ServiceDays
  alias Gobusgo.Gtfs.StoredFeeds
  alias Gobusgo.Region
  alias Gobusgo.Scheduler

  @source_family :gtfs
  @scheduler Gobusgo.Gtfs.FeedScheduler
  @views [
    Gobusgo.Transit.AgencyView,
    Gobusgo.Transit.RouteView,
    Gobusgo.Transit.RoutePathView,
    Gobusgo.Transit.StopView,
    Gobusgo.Transit.RouteScheduleView
  ]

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
    options =
      Keyword.validate!(options, [
        :task_supervisor,
        progress: FeedProgress,
        views: @views,
        clock: &DateTime.utc_now/0,
        budget_ms: @budget_ms_default,
        record_options: [],
        process_options: []
      ])

    context = context(region, options)
    feeds = for %{id: id} <- Credits.served_by(region, @source_family), do: Feeds.feed(id)
    due = due(feeds, context)
    budget_end_ms = now_ms() + Keyword.fetch!(options, :budget_ms)

    outcomes =
      for {step, feed} <- due do
        if budget_end_ms - now_ms() >= step_ms_max(step),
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

  defp context(%Region{time_zone: time_zone}, options) do
    now = Keyword.fetch!(options, :clock).()
    service_days = ServiceDays.wanted(now, time_zone)

    %{
      task_supervisor: Keyword.fetch!(options, :task_supervisor),
      progress: Keyword.fetch!(options, :progress),
      record_options: Keyword.put(options[:record_options], :today, DateTime.to_date(now)),
      process_options: Keyword.fetch!(options, :process_options),
      service_days: service_days,
      moment: %{
        now: now,
        dates: Enum.map(service_days, & &1.date),
        views: Enum.map(Keyword.fetch!(options, :views), &GenServer.whereis/1)
      }
    }
  end

  defp due(feeds, %{progress: progress, moment: moment}) do
    checks =
      for feed <- feeds do
        state = FeedProgress.state(progress, feed.id)
        {State.step(state, moment), feed, state.asked_at}
      end

    due = Enum.reject(checks, fn {step, _feed, _asked_at} -> step == :wait end)
    for {step, feed, _asked_at} <- Enum.sort_by(due, &precedence/1), do: {step, feed}
  end

  defp precedence({:process_stored, _feed, _asked_at}), do: {0, 0}
  defp precedence({:ask, _feed, nil}), do: {1, 0}
  defp precedence({:ask, _feed, asked_at}), do: {1, DateTime.to_unix(asked_at)}

  defp step_ms_max(:process_stored), do: @stored_ms_max
  defp step_ms_max(:ask), do: @ask_ms_max

  defp check(step, feed, context) do
    started_ms = now_ms()
    report = step(step, feed, context)
    outcome = outcome(report)

    log(%{
      step: step,
      outcome: outcome,
      report: report,
      agency_id: feed.id,
      elapsed_ms: now_ms() - started_ms
    })

    outcome
  end

  defp step(:process_stored, feed, context) do
    stored = stored(feed, context)
    report = Map.put(process(stored.held, context), :fault_count, length(stored.faults))

    case stored do
      # The dates are noted as tried, which leaves the feed to be asked for.
      %{held: nil} ->
        note_processed(feed.id, %{outcome: :failed, sha256: nil}, context)
        Map.put(report, :process_error, stored.error)

      %{held: %{}} ->
        report
    end
  end

  defp step(:ask, feed, context) do
    :ok = FeedProgress.note_asked(context.progress, feed.id, context.moment.now)

    recorded =
      FeedTask.run(
        fn -> FeedRecorder.record(feed, context.record_options) end,
        limits(@record_deadline_ms, context)
      )

    case recorded do
      {:ok, {:ok, %{kind: kind, faults: faults} = recorded}} ->
        held = Map.take(recorded, [:copy, :content])

        held
        |> process(context)
        |> Map.merge(%{asked: kind, fault_count: length(faults), carry: carry(recorded)})

      {:ok, {:error, %{cause: cause}}} ->
        without_answer(feed, cause, context)

      {:error, reason} ->
        without_answer(feed, reason, context)
    end
  end

  defp without_answer(feed, cause, context) do
    stored = stored(feed, context)

    stored.held
    |> process(context)
    |> Map.merge(%{asked: :failed, ask_error: cause, fault_count: length(stored.faults)})
  end

  defp carry(%{carry: {:failed, reason}}), do: reason
  defp carry(_recorded), do: nil

  defp stored(feed, context) do
    options = Keyword.take(context.record_options, [:today, :read_options])
    limits = limits(@read_deadline_ms, context)

    case FeedTask.run(fn -> StoredFeeds.newest(feed.id, options) end, limits) do
      {:ok, found} -> Map.put(found, :error, nil)
      {:error, reason} -> %{held: nil, faults: [], error: reason}
    end
  end

  defp limits(deadline_ms, %{task_supervisor: task_supervisor}) do
    %{task_supervisor: task_supervisor, deadline_ms: deadline_ms, heap_bytes_max: :none}
  end

  defp process(nil, _context), do: %{processing: :no_copy}

  defp process(%{copy: %{feed_id: feed_id, sha256: sha256} = copy} = held, context) do
    state = FeedProgress.state(context.progress, feed_id)

    case State.settled(state, sha256, context.moment) do
      :published ->
        %{processing: :already_published, byte_count: copy.byte_count}

      :refused ->
        %{processing: :already_refused, byte_count: copy.byte_count}

      nil ->
        report = process_unsettled(held, state.route_ids, context)
        note_processed(feed_id, %{outcome: report.processing, sha256: sha256}, context)
        Map.put(report, :byte_count, copy.byte_count)
    end
  end

  defp process_unsettled(%{copy: %{feed_id: feed_id}} = held, route_ids, context) do
    request =
      Map.merge(held, %{service_days: context.service_days, published_route_ids: route_ids})

    options =
      Keyword.merge(context.process_options,
        task_supervisor: context.task_supervisor,
        note_route_ids: &FeedProgress.note_route_ids(context.progress, feed_id, &1)
      )

    case FeedProcessor.process(request, options) do
      {:ok, published} -> Map.put(published, :processing, :published)
      {:error, {outcome, reason}} -> %{processing: outcome, process_error: reason}
    end
  end

  defp note_processed(feed_id, processed, %{progress: progress, moment: moment}) do
    processed = Map.merge(processed, Map.take(moment, [:dates, :views]))
    :ok = FeedProgress.note_processed(progress, feed_id, processed)
  end

  # A feed that was asked for and cannot be had has failed, whatever became
  # of the copy that took its place.
  defp outcome(%{asked: :failed}), do: :failed
  defp outcome(%{processing: :refused}), do: :refused

  defp outcome(%{processing: processing}) when processing in [:failed, :publish_failed, :no_copy],
    do: :failed

  defp outcome(%{asked: kind}), do: kind
  defp outcome(%{processing: processing}), do: processing

  defp log(%{step: step, outcome: outcome, report: report} = check) do
    process_error = report[:process_error]

    properties = [
      agency_id: check.agency_id,
      outcome: outcome,
      processing: report.processing,
      elapsed_ms: check.elapsed_ms,
      byte_count: report[:byte_count],
      route_count: report[:route_count],
      record_count: report[:record_count],
      ask_cause: cause(report[:ask_error]),
      process_cause: cause(process_error),
      file_name: file_name(process_error),
      line_number: line_number(process_error),
      err: err(process_error) || err(report[:ask_error]),
      fault_count: report.fault_count,
      carry: report[:carry]
    ]

    applying = Enum.reject(properties, fn {_name, value} -> value == nil end)
    Logger.log(level(outcome, report), message(step), applying)
  end

  defp message(:ask), do: "GTFS feed asked for"
  defp message(:process_stored), do: "GTFS stored feed processed"

  defp level(outcome, _report) when outcome in [:refused, :failed], do: :error

  defp level(_outcome, report) do
    if report.fault_count >= 1 or report[:carry] != nil, do: :warning, else: :info
  end

  # A reason by its name, with a detail that is a number or a name of its
  # own. A detail that is a text is left out, since it can be one of the feed.
  defp cause(nil), do: nil
  defp cause(%{reason: reason}), do: cause(reason)
  defp cause(name) when is_atom(name), do: Atom.to_string(name)

  defp cause({stage, reason}) when stage in [:fetch, :write], do: "#{stage}:#{cause(reason)}"

  defp cause({name, detail}) when is_atom(name) and (is_atom(detail) or is_integer(detail)),
    do: "#{name}:#{detail}"

  defp cause({name, _detail}) when is_atom(name), do: Atom.to_string(name)

  defp file_name(%{file: file_name}), do: file_name

  defp file_name({_name, detail}) when is_binary(detail) do
    if detail in FeedFiles.names(), do: detail
  end

  defp file_name(_reason), do: nil

  defp line_number(%{line: line_number}), do: line_number
  defp line_number(_reason), do: nil

  defp err({:crashed, err}), do: err
  defp err(_reason), do: nil

  defp now_ms, do: System.monotonic_time(:millisecond)
end
