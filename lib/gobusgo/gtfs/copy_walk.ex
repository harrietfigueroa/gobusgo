defmodule Gobusgo.Gtfs.CopyWalk do
  @copy_count_max 3
  @read_deadline_ms 20_000
  @copy_ms_max @read_deadline_ms + Gobusgo.Gtfs.FeedProcessor.deadline_ms()

  @moduledoc """
  Fills the views from the newest copy of a feed that can be used: goes
  through the copies from the newest to older ones, processes each with
  `Gobusgo.Gtfs.FeedProcessor`, and stops at the first that is published.

    * **A copy that is refused or fails is passed over.** A refused one is
      not processed again until the service dates change, and one that failed
      not before the next request for the feed.
    * **The walk stops where the views hold a whole copy already**, read for
      the same dates, since every copy newer than that one was tried when it
      was published.
    * **A publication that fails ends the walk.** The publisher failed, not
      the copy, so the same copy is due at the next check.
    * **A walk processes at most #{@copy_count_max} copies**, and begins none
      after the first with less than #{@copy_ms_max} ms left. Older ones are
      then due at the next check, which passes over those tried.

  A copy published after a newer one was, in whole or in part, names that
  one's fetch time, since a view ignores a fetch with an earlier time than
  the one it holds.

  What a walk finds is noted in the `Gobusgo.Gtfs.FeedProgress` process of
  the context, which is how the next one knows it.

  ## Logs

  `GTFS older copy in use`, a `warning`, when the views come to hold another
  copy than the newest one: once for each copy that takes that place, and
  again only after a newest copy was used. It has `agency_id`, `fetched_at`,
  the time the copy in use was fetched, and `newest_fetched_at`. What became
  of the copies is returned and not logged.
  """

  require Logger

  alias Gobusgo.Gtfs.FeedFiles
  alias Gobusgo.Gtfs.FeedProcessor
  alias Gobusgo.Gtfs.FeedProgress
  alias Gobusgo.Gtfs.FeedProgress.State
  alias Gobusgo.Gtfs.FeedRecords
  alias Gobusgo.Gtfs.FeedTask
  alias Gobusgo.Gtfs.ServiceDays
  alias Gobusgo.Gtfs.StoredFeeds
  alias Gobusgo.Publisher
  alias Gobusgo.Region

  @views [
    Gobusgo.Transit.AgencyView,
    Gobusgo.Transit.RouteView,
    Gobusgo.Transit.RoutePathView,
    Gobusgo.Transit.StopView,
    Gobusgo.Transit.RouteScheduleView
  ]

  @typedoc "What every walk of one check shares, made by `context/2`."
  @type context :: %{
          task_supervisor: Supervisor.supervisor(),
          progress: Agent.agent(),
          read_options: Keyword.t(),
          process_options: Keyword.t(),
          service_days: [ServiceDays.service_day(), ...],
          moment: State.moment(),
          today: Date.t(),
          end_ms: integer()
        }

  @typedoc """
  The feed, and why it is walked: `:held` is the newest copy with its
  archive where the caller has it, and `nil` where it is to be read from the
  store. `:asked?` says whether the feed was just asked for, after which a
  copy that failed before is tried again.
  """
  @type request :: %{feed_id: String.t(), held: StoredFeeds.held() | nil, asked?: boolean()}

  @typedoc """
  What became of one copy: `:published`, `:publish_failed`, `:refused`, or
  `:failed` for one that was processed, `:already_published` or
  `:already_refused` for one that was settled before, and `:no_copy` where
  there was none to process.
  """
  @type processing ::
          :published
          | :publish_failed
          | :refused
          | :failed
          | :already_published
          | :already_refused
          | :no_copy

  @type process_error ::
          FeedFiles.error()
          | FeedRecords.error()
          | Publisher.error_reason()
          | FeedTask.error()

  @type result :: %{
          optional(:byte_count) => non_neg_integer(),
          optional(:route_count) => non_neg_integer(),
          optional(:record_count) => pos_integer(),
          optional(:process_error) => process_error(),
          processing: processing()
        }

  @typedoc """
  `results` holds what became of each copy, in the order they were gone
  through, and `processed_count` how many of them were processed. `faults`
  are the stored files that could not be read.
  """
  @type report :: %{
          results: [result(), ...],
          processed_count: non_neg_integer(),
          faults: [StoredFeeds.fault()]
        }

  @doc "The most milliseconds that finding, reading, and processing one stored copy take."
  @spec copy_ms_max() :: pos_integer()
  def copy_ms_max, do: @copy_ms_max

  @doc """
  The context of the walks of one check of the feeds of `region`.

  Options:

    * `:task_supervisor` (required): the `Task.Supervisor` the work of each
      copy runs under.
    * `:budget_ms` (required): the milliseconds from now in which a further
      copy may be begun.
    * `:progress`: the `Gobusgo.Gtfs.FeedProgress` process. Defaults to the
      one of that name.
    * `:views`: the names of the views the records are published to. Defaults
      to the application's.
    * `:clock`: returns the current UTC time. Defaults to
      `DateTime.utc_now/0`.
    * `:read_options`: options of `Gobusgo.Reader`.
    * `:process_options`: options of `Gobusgo.Gtfs.FeedProcessor.process/2`.
  """
  @spec context(Region.t(), Keyword.t()) :: context()
  def context(%Region{time_zone: time_zone}, options) when is_list(options) do
    options =
      Keyword.validate!(options, [
        :task_supervisor,
        :budget_ms,
        progress: FeedProgress,
        views: @views,
        clock: &DateTime.utc_now/0,
        read_options: [],
        process_options: []
      ])

    now = Keyword.fetch!(options, :clock).()
    service_days = ServiceDays.wanted(now, time_zone)

    %{
      task_supervisor: Keyword.fetch!(options, :task_supervisor),
      progress: Keyword.fetch!(options, :progress),
      read_options: Keyword.fetch!(options, :read_options),
      process_options: Keyword.fetch!(options, :process_options),
      service_days: service_days,
      moment: %{
        now: now,
        dates: Enum.map(service_days, & &1.date),
        views: Enum.map(Keyword.fetch!(options, :views), &GenServer.whereis/1)
      },
      today: DateTime.to_date(now),
      end_ms: now_ms() + Keyword.fetch!(options, :budget_ms)
    }
  end

  @doc "The milliseconds of the context's budget that are left."
  @spec left_ms(context()) :: integer()
  def left_ms(%{end_ms: end_ms}), do: end_ms - now_ms()

  @doc "Goes through the copies of a feed until one is published."
  @spec run(request(), context()) :: report()
  def run(%{feed_id: feed_id, held: held, asked?: asked?}, context) do
    passed_over = State.passed_over(state(feed_id, context), context.moment)

    walk = %{
      feed_id: feed_id,
      newest: nil,
      passed_over: if(asked?, do: refused(passed_over), else: passed_over),
      results: [],
      processed_count: 0,
      faults: []
    }

    walk = if held == nil, do: next(walk, context), else: try_copy(held, walk, context)
    note_older_in_use(walk, context)

    walk
    |> Map.take([:processed_count, :faults])
    |> Map.put(:results, Enum.reverse(walk.results))
  end

  defp refused(passed_over) do
    for {sha256, :refused} <- passed_over, into: %{}, do: {sha256, :refused}
  end

  # The newest copy of the store that is not passed over.
  defp next(walk, context) do
    found = stored(walk, context)
    newest = walk.newest || found.newest
    walk = %{walk | newest: newest, faults: Enum.uniq(walk.faults ++ found.faults)}

    cond do
      found.held == nil ->
        end_without_copy(walk, found.error, context)

      older_than_in_use?(found.held.copy, walk, context) ->
        add(walk, %{processing: :already_published})

      true ->
        try_copy(found.held, walk, context)
    end
  end

  defp stored(%{feed_id: feed_id, passed_over: passed_over}, context) do
    options = [today: context.today, read_options: context.read_options]
    find = fn -> StoredFeeds.newest_besides(feed_id, Map.keys(passed_over), options) end

    limits = %{
      task_supervisor: context.task_supervisor,
      deadline_ms: @read_deadline_ms,
      heap_bytes_max: :none
    }

    case FeedTask.run(find, limits) do
      {:ok, found} -> Map.put(found, :error, nil)
      {:error, reason} -> %{held: nil, newest: nil, faults: [], error: reason}
    end
  end

  # The copy in use is newer than any the store can still give where its own
  # files can no longer be read.
  defp older_than_in_use?(copy, %{feed_id: feed_id}, context) do
    state = state(feed_id, context)
    State.in_use?(state, context.moment) and copy.request_id < state.accepted.request_id
  end

  defp try_copy(%{copy: copy} = held, walk, context) do
    walk = %{walk | newest: walk.newest || copy}
    state = state(walk.feed_id, context)

    case State.settled(state, copy.sha256, context.moment) do
      :published ->
        :ok = FeedProgress.note_accepted(context.progress, walk.feed_id, copy)
        add(walk, %{processing: :already_published, byte_count: copy.byte_count})

      :refused ->
        walk
        |> add(%{processing: :already_refused, byte_count: copy.byte_count})
        |> go_on(copy, context)

      nil ->
        result = held |> process(walk, state, context) |> Map.put(:byte_count, copy.byte_count)
        walk = add(%{walk | processed_count: walk.processed_count + 1}, result)
        settle(result.processing, copy, walk, context)
    end
  end

  defp process(%{copy: copy, content: content}, walk, state, context) do
    fetch_times = Enum.reject([copy.fetched_at, state.views_fetched_at], &is_nil/1)
    fetched_at = Enum.max(fetch_times, DateTime)

    request = %{
      copy: %{copy | fetched_at: fetched_at},
      content: content,
      service_days: context.service_days,
      published_route_ids: state.route_ids
    }

    note_publication = fn route_ids ->
      FeedProgress.note_publication(context.progress, walk.feed_id, %{
        route_ids: route_ids,
        views_fetched_at: fetched_at,
        processed: processed(:publish_failed, copy, walk, context)
      })
    end

    options =
      Keyword.merge(context.process_options,
        task_supervisor: context.task_supervisor,
        note_route_ids: note_publication
      )

    case FeedProcessor.process(request, options) do
      {:ok, published} -> Map.put(published, :processing, :published)
      {:error, {outcome, reason}} -> %{processing: outcome, process_error: reason}
    end
  end

  defp settle(:published, copy, walk, context) do
    :ok = FeedProgress.note_accepted(context.progress, walk.feed_id, copy)
    note_processed(:published, copy, walk, context)
  end

  defp settle(:publish_failed, copy, walk, context) do
    note_processed(:publish_failed, copy, walk, context)
  end

  defp settle(outcome, copy, walk, context) when outcome in [:refused, :failed] do
    go_on(
      %{walk | passed_over: Map.put(walk.passed_over, copy.sha256, outcome)},
      copy,
      context
    )
  end

  # After a copy that cannot be used.
  defp go_on(walk, copy, context) do
    state = state(walk.feed_id, context)
    another? = walk.processed_count < @copy_count_max and left_ms(context) >= @copy_ms_max

    cond do
      State.in_use?(state, context.moment) ->
        processed = %{state.processed | passed_over: walk.passed_over}
        :ok = FeedProgress.note_processed(context.progress, walk.feed_id, processed)
        walk

      another? ->
        next(walk, context)

      true ->
        note_processed(:unfinished, copy, walk, context)
    end
  end

  defp end_without_copy(walk, error, context) do
    state = state(walk.feed_id, context)
    outcomes = Map.values(walk.passed_over)

    # A feed that was never processed stays so, and is asked for.
    if (state.processed != nil or outcomes != []) and not State.in_use?(state, context.moment) do
      unusable? = error == nil and outcomes != [] and :failed not in outcomes
      note_processed(if(unusable?, do: :refused, else: :failed), walk.newest, walk, context)
    end

    cond do
      error != nil -> add(walk, %{processing: :no_copy, process_error: error})
      walk.results != [] -> walk
      outcomes != [] -> add(walk, %{processing: :already_refused})
      true -> add(walk, %{processing: :no_copy})
    end
  end

  defp add(walk, result), do: %{walk | results: [result | walk.results]}

  defp note_processed(outcome, copy, walk, context) do
    processed = processed(outcome, copy, walk, context)
    :ok = FeedProgress.note_processed(context.progress, walk.feed_id, processed)
    walk
  end

  defp processed(outcome, copy, %{passed_over: passed_over}, %{moment: moment}) do
    %{
      outcome: outcome,
      sha256: copy && copy.sha256,
      dates: moment.dates,
      views: moment.views,
      passed_over: passed_over
    }
  end

  defp note_older_in_use(%{feed_id: feed_id, newest: newest}, context) do
    %{accepted: accepted} = state = state(feed_id, context)

    if newest != nil and State.in_use?(state, context.moment) do
      newer? = newest.sha256 != accepted.sha256 and newest.request_id > accepted.request_id
      older = if newer?, do: accepted.request_id

      if newer? and older != state.older_in_use do
        Logger.warning("GTFS older copy in use",
          agency_id: feed_id,
          fetched_at: DateTime.to_iso8601(accepted.fetched_at, :extended),
          newest_fetched_at: DateTime.to_iso8601(newest.fetched_at, :extended)
        )
      end

      :ok = FeedProgress.note_older_in_use(context.progress, feed_id, older)
    end
  end

  defp state(feed_id, %{progress: progress}), do: FeedProgress.state(progress, feed_id)

  defp now_ms, do: System.monotonic_time(:millisecond)
end
