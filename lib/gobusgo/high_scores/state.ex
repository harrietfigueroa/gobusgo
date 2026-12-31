defmodule Gobusgo.HighScores.State do
  alias Gobusgo.HighScores.Ranking

  @file_count_max 100
  @loose_file_count_max 20
  @waiting_count_max 10
  @retry_interval_ms 60_000
  @load_delay_ms_min 5_000
  @load_delay_ms_max 300_000
  @load_doubling_count_max 6

  @moduledoc """
  The rules of the high score lists: what each holds, which score enters it,
  and what its files need next. Everything here is pure.

  A function takes the state and returns the next one with effects, which the
  process that owns the state carries out in their order. It holds no clock,
  no random number, and no storage: a `t:moment/0` hands it the time, the
  date, and a random number, and `finished/2` the result of an operation. The
  effect `{:run, list, operation}` asks for one operation on the storage, and
  a list has at most one at a time. The other effects publish a list's rows,
  answer a score, and log a line; no log's metadata holds initials, a score,
  or an entry id.

  ## Reading a list

  A list is unavailable until its files are read, never empty before. It has
  at most #{@file_count_max} files: with more, the ten best are unknown. A
  storage failure is tried again after #{@load_delay_ms_min} ms, doubling to
  #{@load_delay_ms_max} ms, of which up to half is taken off at random. The
  #{Ranking.entry_count_max()} best entries are kept and the files of the
  rest deleted. A file that is gone is passed over. A file that is no entry
  of its list is left out, counted, and never deleted.

  ## Adding a score

  `add/2` answers `:received` for a score that gets exactly one `:answer`
  effect, now or later. The others get none: `:busy` with
  #{@waiting_count_max} scores waiting, and `:unavailable` for a list that is
  not read. An id the list holds is answered at once with its place and
  stored contents, whatever is sent with it. Any other score waits its turn,
  so each is judged against the list with those before it:

    1. The id is looked up again, and a destination of it that is unsettled is
       read before anything else.
    2. An impossible score and unacceptable initials are refused.
    3. A score that does not enter is answered `:not_entered`.
    4. The list's write budget is taken from, or the answer is `:busy`.
    5. The score is written under a number no other write of the list has had.

  ## The files

  A write that ends in `:already_exists` or `:io_failure` leaves the object
  unknown, so its destination is read back. A stored entry goes to its place,
  or is deleted where that is past the ten. A destination that cannot be read
  is unsettled, and a file that could not be deleted stays, each tried again
  after #{@retry_interval_ms} ms.

  Those two kinds and the files still to delete are loose files, those the
  storage has or may have beyond the ten. A list with
  #{@loose_file_count_max} of them, or one whose files with those left out
  come to #{@file_count_max}, writes no new score, so a restart can read it.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Deleter
  alias Gobusgo.HighScores.Budget
  alias Gobusgo.HighScores.Entry
  alias Gobusgo.HighScores.Initials
  alias Gobusgo.HighScores.Lists
  alias Gobusgo.Reader
  alias Gobusgo.Writer

  @time_zone_database Tz.TimeZoneDatabase

  @typedoc """
  When a function is called: `now_ms` on a clock that never goes back, the
  date in the region's time zone, and a random number from 0 to 1.
  """
  @type moment :: %{now_ms: integer(), date: Date.t(), jitter: float()}

  @typedoc """
  A score sent to a list. `score` and `initials` are any term, `caller` is
  what its answer is addressed to, and `entry_id` is well formed.
  """
  @type submission :: %{
          list: Lists.name(),
          entry_id: Entry.id(),
          score: term(),
          initials: term(),
          caller: term()
        }

  @type row :: %{initials: String.t(), score: pos_integer()}

  @type shown :: {:open, [row()]} | :unavailable

  @type operation ::
          {:discover, Reader.discovery()}
          | {:read_each, [String.t(), ...]}
          | {:read, String.t()}
          | {:write, Entry.file()}
          | {:delete, Deleter.request()}

  @typedoc """
  The result of an operation: what the reader, the writer, or the deleter
  returned, and for `:read_each` a pair of each destination and its result, in
  order. An operation that ended in any other way is `{:error, :io_failure}`.
  """
  @type result ::
          Reader.discover_result()
          | [{String.t(), Reader.read_result()}]
          | Reader.read_result()
          | Writer.result()
          | Deleter.result()

  @type outcome ::
          {:entered,
           %{place: pos_integer(), initials: String.t(), score: pos_integer(), rows: [row()]}}
          | :not_entered
          | {:refused, :impossible | :initials}
          | :busy
          | :unavailable

  @type log ::
          {:log, :score_accepted, %{list: Lists.name(), place: pos_integer()}}
          | {:log, :score_not_written | :list_not_read | :file_not_deleted,
             %{list: Lists.name(), reason: term()}}
          | {:log, :files_left_out, %{list: Lists.name(), file_count: pos_integer()}}

  @type effect ::
          {:run, Lists.name(), operation()}
          | {:publish, Lists.name(), [row()]}
          | {:answer, caller :: term(),
             %{list: Lists.name(), entry_id: Entry.id(), outcome: outcome()}}
          | log()

  @opaque t :: %{Lists.name() => map()}

  @doc """
  The moment of the UTC time `utc_now`, whose date is the one in `time_zone`.
  The time of day goes no further.
  """
  @spec moment(%{
          utc_now: DateTime.t(),
          time_zone: String.t(),
          now_ms: integer(),
          jitter: float()
        }) :: moment()
  def moment(%{
        utc_now: %DateTime{time_zone: "Etc/UTC"} = utc_now,
        time_zone: time_zone,
        now_ms: now_ms,
        jitter: jitter
      }) do
    local_now = DateTime.shift_zone!(utc_now, time_zone, @time_zone_database)
    moment = %{now_ms: now_ms, date: DateTime.to_date(local_now), jitter: jitter}
    assert_moment(moment)
    moment
  end

  @doc "The lists before any file is read. The first `tick/2` reads them."
  @spec new(integer()) :: t()
  def new(now_ms) when is_integer(now_ms) do
    Map.new(Lists.names(), &{&1, new_list(&1, now_ms)})
  end

  defp new_list(name, now_ms) do
    %{
      name: name,
      status: {:unread, now_ms},
      load_failure_count: 0,
      entries: [],
      number_last: 0,
      # What the storage has or may have beyond the entries, by destination:
      # `{:read_at, ms}` for an unsettled one, `:delete_next` for a file to
      # delete, `{:delete_at, ms}` for one whose delete failed, and
      # `:left_out` for a file that is no entry.
      files: %{},
      budget: Budget.new(Budget.list_writes(), now_ms),
      waiting: [],
      work: :none,
      effects: []
    }
  end

  @doc "What each list shows."
  @spec rows(t()) :: %{Lists.name() => shown()}
  def rows(state) do
    Map.new(state, fn
      {name, %{status: :open, entries: entries}} -> {name, {:open, entry_rows(entries)}}
      {name, %{status: {:unread, _due_ms}}} -> {name, :unavailable}
    end)
  end

  @doc "Sends a score to its list."
  @spec add(t(), %{submission: submission(), moment: moment()}) ::
          {t(), :received | :busy | :unavailable, [effect()]}
  def add(state, %{submission: submission, moment: moment}) do
    %{list: name, entry_id: id} = submission
    assert_moment(moment)
    Assert.condition(Lists.name?(name), "the list must be one of #{inspect(Lists.names())}")
    Assert.condition(Entry.id?(id), "an entry id must be 32 lowercase hexadecimal digits")
    %{status: status, entries: entries, waiting: waiting} = list = state[name]

    cond do
      status != :open ->
        {state, :unavailable, []}

      Ranking.place(entries, id) != :not_held ->
        received(state, answer_held(list, submission))

      length(waiting) >= @waiting_count_max ->
        {state, :busy, []}

      true ->
        received(state, advance(%{list | waiting: waiting ++ [submission]}, moment))
    end
  end

  defp received(state, list) do
    {state, effects} = put_list(state, list)
    {state, :received, effects}
  end

  @doc "Takes the result of the operation the list `list` runs."
  @spec finished(t(), %{list: Lists.name(), result: result(), moment: moment()}) ::
          {t(), [effect()]}
  def finished(state, %{list: name, result: result, moment: moment}) do
    assert_moment(moment)
    Assert.condition(Lists.name?(name), "the list must be one of #{inspect(Lists.names())}")
    %{work: work} = list = state[name]
    Assert.condition(work != :none, "#{name} runs no operation")

    list = %{list | work: :none} |> settle(work, result, moment) |> advance(moment)
    put_list(state, list)
  end

  @doc "Starts what is due in every list: its first read, and what is tried again."
  @spec tick(t(), moment()) :: {t(), [effect()]}
  def tick(state, moment) do
    assert_moment(moment)

    {state, effects} =
      Enum.reduce(Lists.names(), {state, []}, fn name, {state, effects} ->
        {state, list_effects} = put_list(state, advance(state[name], moment))
        {state, [list_effects | effects]}
      end)

    {state, effects |> Enum.reverse() |> Enum.concat()}
  end

  # Starts the next operation of a list that runs none. Scores that wait go
  # before what is tried again, so that a storage that fails slowly keeps no
  # rider waiting for it.
  defp advance(%{work: work} = list, _moment) when work != :none, do: list

  defp advance(%{status: {:unread, due_ms}} = list, %{now_ms: now_ms}) do
    if now_ms >= due_ms do
      discovery = %{
        prefix: Entry.prefix(list.name),
        limit: @file_count_max,
        order: :ascending,
        cursor: nil
      }

      run(list, :discover, {:discover, discovery})
    else
      list
    end
  end

  defp advance(%{status: :open} = list, moment) do
    case {next_delete(list), list.waiting, next_retry(list, moment.now_ms)} do
      {{:ok, destination}, _waiting, _retry} -> run_delete(list, destination)
      {:none, [submission | waiting], _retry} -> take_turn(list, submission, waiting, moment)
      {:none, [], {:ok, {:read, destination}}} -> run_read(list, %{destination: destination})
      {:none, [], {:ok, {:delete, destination}}} -> run_delete(list, destination)
      {:none, [], :none} -> list
    end
  end

  defp take_turn(list, submission, waiting, moment) do
    %{list | waiting: waiting} |> judge(submission, moment) |> advance(moment)
  end

  defp next_delete(%{files: files}) do
    files
    |> Enum.filter(&match?({_destination, :delete_next}, &1))
    |> Enum.min(fn -> :none end)
    |> case do
      {destination, :delete_next} -> {:ok, destination}
      :none -> :none
    end
  end

  # The retry due longest.
  defp next_retry(%{files: files}, now_ms) do
    due =
      for {destination, {kind, due_ms}} <- files,
          now_ms >= due_ms,
          do: {due_ms, kind, destination}

    case Enum.min(due, fn -> :none end) do
      {_due_ms, :read_at, destination} -> {:ok, {:read, destination}}
      {_due_ms, :delete_at, destination} -> {:ok, {:delete, destination}}
      :none -> :none
    end
  end

  defp judge(%{name: name, entries: entries} = list, submission, moment) do
    %{entry_id: id, score: score, initials: initials} = submission
    destination = Entry.destination(name, id)

    cond do
      Ranking.place(entries, id) != :not_held ->
        answer_held(list, submission)

      match?({:read_at, _due_ms}, list.files[destination]) ->
        run_read(list, %{destination: destination, submission: submission})

      not Lists.possible?(name, score) ->
        answer(list, submission, {:refused, :impossible})

      not Initials.acceptable?(initials) ->
        answer(list, submission, {:refused, :initials})

      not Ranking.enters?(entries, %{list: name, score: score}) ->
        answer(list, submission, :not_entered)

      true ->
        spend(list, submission, moment)
    end
  end

  # The budget is taken from before the room is looked at, so it bounds the
  # lines a full list logs too.
  defp spend(%{budget: budget} = list, submission, moment) do
    case Budget.take(budget, moment.now_ms) do
      {:ok, budget} -> write_with_room(%{list | budget: budget}, submission, moment)
      :exhausted -> answer(list, submission, :busy)
    end
  end

  defp write_with_room(list, submission, moment) do
    case room(list, Entry.destination(list.name, submission.entry_id)) do
      :free -> write(list, submission, moment)
      {:full, reason} -> not_written(list, submission, reason)
    end
  end

  # Whether the list may write one more file, at `destination`.
  defp room(%{entries: entries, files: files, number_last: number_last}, destination) do
    others = Map.delete(files, destination)
    other_count = map_size(others)
    loose_count = other_count - Enum.count(others, &match?({_destination, :left_out}, &1))

    cond do
      loose_count >= @loose_file_count_max -> {:full, :loose_file_count_exceeded}
      length(entries) + other_count >= @file_count_max -> {:full, :file_count_exceeded}
      number_last >= Entry.number_max() -> {:full, :number_exceeded}
      true -> :free
    end
  end

  defp write(%{name: name, number_last: number_last} = list, submission, moment) do
    entry = %{
      id: submission.entry_id,
      initials: submission.initials,
      score: submission.score,
      date: moment.date,
      number: number_last + 1
    }

    # The number is taken whatever comes of the write, so an entry found late
    # has one no other entry was given.
    run(
      %{list | number_last: entry.number},
      {:write, submission, entry},
      {:write, Entry.file(name, entry)}
    )
  end

  defp run_read(list, %{destination: destination} = reading) do
    run(list, {:read, reading}, {:read, destination})
  end

  defp run_delete(list, destination) do
    request = %{destination: destination, within: Entry.prefix(list.name)}
    run(list, {:delete, destination}, {:delete, request})
  end

  defp run(%{name: name, work: :none} = list, work, operation) do
    emit(%{list | work: work}, {:run, name, operation})
  end

  # What the result of an operation changes. A reading names its destination,
  # the submission that waits for it, if one does, and the reason its write
  # failed with, where it follows one.
  defp settle(list, :discover, {:ok, %{destinations: destinations, cursor: nil}}, _moment) do
    Assert.condition(length(destinations) <= @file_count_max, "a page must keep to its limit")

    case destinations do
      [] -> open(list, [])
      [_first | _rest] -> run(list, {:read_each, destinations}, {:read_each, destinations})
    end
  end

  defp settle(list, :discover, {:ok, %{cursor: cursor}}, moment) when is_binary(cursor) do
    load_failed(list, :file_count_exceeded, moment)
  end

  defp settle(list, :discover, {:error, reason}, moment), do: load_failed(list, reason, moment)

  defp settle(list, {:read_each, _destinations}, {:error, reason}, moment) do
    load_failed(list, reason, moment)
  end

  defp settle(list, {:read_each, destinations}, results, moment) when is_list(results) do
    Assert.condition(
      Enum.map(results, &elem(&1, 0)) == destinations,
      "the results must be those of the destinations, in order"
    )

    outcomes =
      for {destination, result} <- results do
        {destination, read_outcome(list.name, destination, result)}
      end

    case Enum.find(outcomes, &match?({_destination, {:failed, _reason}}, &1)) do
      {_destination, {:failed, reason}} -> load_failed(list, reason, moment)
      nil -> open(list, outcomes)
    end
  end

  defp settle(list, {:write, submission, entry}, :ok, _moment) do
    enter(list, entry, %{submission: submission})
  end

  defp settle(list, {:write, submission, entry}, {:error, reason}, _moment)
       when reason in [:already_exists, :io_failure] do
    run_read(list, %{
      destination: Entry.destination(list.name, entry.id),
      submission: submission,
      write_failure: reason
    })
  end

  defp settle(list, {:write, submission, _entry}, {:error, reason}, _moment) do
    not_written(list, submission, reason)
  end

  defp settle(list, {:read, %{destination: destination} = reading}, result, moment) do
    case read_outcome(list.name, destination, result) do
      {:found, entry} ->
        enter(list, entry, reading)

      :missing ->
        list |> drop_file(destination) |> missing(reading, moment)

      :left_out ->
        list
        |> put_file(destination, :left_out)
        |> log_left_out(1)
        |> not_read(reading, :content_invalid)

      {:failed, reason} ->
        list
        |> put_file(destination, {:read_at, moment.now_ms + @retry_interval_ms})
        |> not_read(reading, reason)
    end
  end

  defp settle(list, {:delete, destination}, result, _moment)
       when result in [:ok, {:error, :not_found}] do
    drop_file(list, destination)
  end

  defp settle(list, {:delete, destination}, {:error, reason}, moment) do
    list =
      case list.files[destination] do
        :delete_next -> log(list, :file_not_deleted, %{reason: reason})
        {:delete_at, _due_ms} -> list
      end

    put_file(list, destination, {:delete_at, moment.now_ms + @retry_interval_ms})
  end

  defp settle(%{name: name}, _work, _result, _moment) do
    raise Assert.AssertionError, message: "the result is not one of the operation #{name} runs"
  end

  defp read_outcome(name, destination, {:ok, content}) when is_binary(content) do
    case Entry.parse(name, %{destination: destination, content: content}) do
      {:ok, entry} -> {:found, entry}
      :invalid -> :left_out
    end
  end

  defp read_outcome(_name, _destination, {:error, reason}) do
    case reason do
      :not_found -> :missing
      :content_too_large -> :left_out
      :content_corrupt -> :left_out
      {:invalid_destination, _rule} -> :left_out
      reason -> {:failed, reason}
    end
  end

  defp read_outcome(name, _destination, _result) do
    raise Assert.AssertionError, message: "the result is not one of a read of #{name}"
  end

  defp open(list, outcomes) do
    found = for {_destination, {:found, entry}} <- outcomes, do: entry
    left_out = for {destination, :left_out} <- outcomes, do: {destination, :left_out}
    {kept, rest} = Ranking.best(list.name, found)
    to_delete = for entry <- rest, do: {Entry.destination(list.name, entry.id), :delete_next}

    opened = %{
      list
      | status: :open,
        entries: kept,
        number_last: found |> Enum.map(& &1.number) |> Enum.max(fn -> 0 end),
        files: Map.new(left_out ++ to_delete)
    }

    opened |> publish() |> log_left_out(length(left_out))
  end

  defp load_failed(%{load_failure_count: failure_count} = list, reason, moment) do
    delay_ms_max = min(@load_delay_ms_max, @load_delay_ms_min * Integer.pow(2, failure_count))
    delay_ms = delay_ms_max - floor(delay_ms_max / 2 * moment.jitter)

    log(
      %{
        list
        | status: {:unread, moment.now_ms + delay_ms},
          load_failure_count: min(failure_count + 1, @load_doubling_count_max)
      },
      :list_not_read,
      %{reason: reason}
    )
  end

  # Puts an entry the storage holds in its place. Nothing else is still to be
  # done with its file, whatever was before.
  defp enter(%{name: name} = list, entry, reading) do
    destination = Entry.destination(name, entry.id)
    number_last = max(list.number_last, entry.number)
    list = drop_file(%{list | number_last: number_last}, destination)

    case Ranking.insert(list.entries, %{list: name, entry: entry}) do
      {:entered, %{place: place, entries: entries, pushed_out: pushed_out}} ->
        list = %{list | entries: entries}

        pushed_out
        |> Enum.reduce(list, &put_file(&2, Entry.destination(name, &1.id), :delete_next))
        |> publish()
        |> answer_reading(reading, entered(entries, %{place: place, entry: entry}))
        |> log(:score_accepted, %{place: place})

      :past_end ->
        list |> put_file(destination, :delete_next) |> answer_reading(reading, :not_entered)
    end
  end

  defp missing(list, %{submission: submission, write_failure: reason}, _moment) do
    not_written(list, submission, reason)
  end

  # An unsettled destination that turns out empty leaves the score sent again
  # to be judged as a new one.
  defp missing(list, %{submission: submission}, moment), do: judge(list, submission, moment)
  defp missing(list, _reading, _moment), do: list

  defp not_read(list, %{submission: submission, write_failure: _write_failure}, reason) do
    not_written(list, submission, reason)
  end

  defp not_read(list, reading, _reason), do: answer_reading(list, reading, :unavailable)

  defp not_written(list, submission, reason) do
    list
    |> answer(submission, :unavailable)
    |> log(:score_not_written, %{reason: reason})
  end

  defp answer_held(%{entries: entries} = list, %{entry_id: id} = submission) do
    {:held, held} = Ranking.place(entries, id)
    answer(list, submission, entered(entries, held))
  end

  defp entered(entries, %{place: place, entry: %{initials: initials, score: score}}) do
    {:entered, %{place: place, initials: initials, score: score, rows: entry_rows(entries)}}
  end

  defp answer_reading(list, %{submission: submission}, outcome) do
    answer(list, submission, outcome)
  end

  defp answer_reading(list, _reading, _outcome), do: list

  defp answer(%{name: name} = list, %{caller: caller, entry_id: id}, outcome) do
    emit(list, {:answer, caller, %{list: name, entry_id: id, outcome: outcome}})
  end

  defp publish(%{name: name, entries: entries} = list) do
    emit(list, {:publish, name, entry_rows(entries)})
  end

  defp log_left_out(list, 0), do: list
  defp log_left_out(list, count), do: log(list, :files_left_out, %{file_count: count})

  defp log(%{name: name} = list, event, metadata) do
    emit(list, {:log, event, Map.put(metadata, :list, name)})
  end

  defp emit(%{effects: effects} = list, effect), do: %{list | effects: [effect | effects]}

  defp entry_rows(entries), do: Enum.map(entries, &Map.take(&1, [:initials, :score]))

  defp put_file(%{files: files} = list, destination, need) do
    %{list | files: Map.put(files, destination, need)}
  end

  defp drop_file(%{files: files} = list, destination) do
    %{list | files: Map.delete(files, destination)}
  end

  defp put_list(state, %{name: name, effects: effects} = list) do
    assert_bounds(list)
    {%{state | name => %{list | effects: []}}, Enum.reverse(effects)}
  end

  defp assert_bounds(%{name: name, entries: entries, files: files, waiting: waiting} = list) do
    file_count = length(entries) + map_size(files)
    unsettled_count = Enum.count(files, &match?({_destination, {:read_at, _due_ms}}, &1))
    waiting_count = length(waiting)

    for {what, count, count_max} <- [
          {"entries", length(entries), Ranking.entry_count_max()},
          {"files", file_count, @file_count_max},
          {"unsettled destinations", unsettled_count, @loose_file_count_max},
          {"waiting scores", waiting_count, @waiting_count_max}
        ] do
      Assert.condition(count <= count_max, "#{name} has #{count} #{what}, past #{count_max}")
    end

    Assert.condition(
      list.work != :none or waiting_count == 0,
      "#{name} has #{waiting_count} scores waiting and runs no operation"
    )
  end

  defp assert_moment(%{now_ms: now_ms, date: %Date{}, jitter: jitter}) do
    Assert.condition(is_integer(now_ms), "now_ms must be an integer")
    Assert.condition(is_number(jitter), "jitter must be a number")
    Assert.condition(jitter >= 0 and jitter <= 1, "jitter must be from 0 to 1, got: #{jitter}")
  end
end
