defmodule Gobusgo.HighScores do
  @add_timeout_ms 1_000
  @tick_interval_ms 1_000
  @operation_timeout_ms 60_000

  @moduledoc """
  The high score lists of a running instance: one process that holds them,
  over the files the storage has of them. The rules are
  `Gobusgo.HighScores.State`'s, which decides everything; this module owns
  the process, the clocks, the storage operations, the table the pages read,
  and the log.

  ## What a page calls

  `rows/1` reads what each list shows from the table and asks the process
  nothing. `add/2` sends a score. A score that is `:received` gets one
  answer, the message `{:high_score_answer, answer}` of `t:answer/0` to the
  process that called `add/2`, now or once its file is stored. The process
  keeps nothing of a page beyond the scores it has still to answer, and does
  not watch the page: an answer to one that is gone is dropped, and its
  score enters all the same.

  A process that is not running, or does not answer within
  #{@add_timeout_ms} ms, is `:unavailable`. In the second case the score may
  still be taken up, so its answer can come after `:unavailable`.

  ## The storage

  Each operation runs in a task of its own, linked to nothing, so a storage
  that is slow or fails holds up neither the start, nor a page, nor another
  list. An operation that raises, exits, or is killed counts as
  `:io_failure`, and so does one that has not come back after
  #{@operation_timeout_ms} ms, which is ended. A result that comes later is
  passed over. The timeout is there for an operation that hangs: it is
  longer than a storage backend takes to fail by its own limits.

  Every #{@tick_interval_ms} ms the process asks the state what is due.

  ## The log

    * `High score accepted`, `info`: the list and the place.
    * `High score not written` and `High scores not read`, `error`: the list
      and the reason, with the error under `err` where an operation ended in
      one.
    * `High score file not deleted`, `warning`: the same.
    * `High score files left out`, `warning`: the list and the count of files
      that are no entry of it.

  No line holds initials, a score, or an entry id, and neither does the
  report of a crash: the process ends with the name of what was raised in
  place of its message, shows none of its state or its messages, and is
  marked as sensitive, so a report leaves out the messages that waited.
  """

  use GenServer

  require Logger

  alias Gobusgo.Assert
  alias Gobusgo.Crash
  alias Gobusgo.Deleter
  alias Gobusgo.HighScores.Entry
  alias Gobusgo.HighScores.Lists
  alias Gobusgo.HighScores.State
  alias Gobusgo.Reader
  alias Gobusgo.Writer

  @typedoc """
  A score of the list `list`. `entry_id` is the sender's own for this score,
  of the form `Gobusgo.HighScores.Entry.id?/1` checks: a score sent again
  under it is entered once. `score` and `initials` are any term, and one the
  list cannot take is answered as refused.
  """
  @type score :: %{
          list: Lists.name(),
          entry_id: Entry.id(),
          score: term(),
          initials: term()
        }

  @type answer :: %{list: Lists.name(), entry_id: Entry.id(), outcome: State.outcome()}

  @clocks [:clock, :monotonic_time_ms, :jitter]

  @doc """
  Starts the process. `:name` registers it and names its table, `:time_zone`
  is the region's, and `:task_supervisor` runs the operations; the three are
  required. `:read_options`, `:write_options`, and `:delete_options` are the
  options of `Gobusgo.Reader`, `Gobusgo.Writer`, and `Gobusgo.Deleter`.
  `:tick_interval_ms` and `:operation_timeout_ms` replace the defaults above.
  `:clock` returns the time in UTC, `:monotonic_time_ms` the time in
  milliseconds on a clock that never goes back, and `:jitter` a random number
  from 0 to 1; each is a zero-arity function.
  """
  @spec start_link(Keyword.t()) :: GenServer.on_start()
  def start_link(options) when is_list(options) do
    options =
      Keyword.validate!(options, [
        :name,
        :time_zone,
        :task_supervisor,
        read_options: [],
        write_options: [],
        delete_options: [],
        tick_interval_ms: @tick_interval_ms,
        operation_timeout_ms: @operation_timeout_ms,
        clock: &DateTime.utc_now/0,
        monotonic_time_ms: &monotonic_time_ms_default/0,
        jitter: &:rand.uniform/0
      ])

    name = Keyword.fetch!(options, :name)
    Assert.condition(is_atom(name), "name must be an atom, got: #{inspect(name)}")
    Assert.condition(is_binary(options[:time_zone]), "time_zone must be a time zone's name")

    for key <- @clocks do
      Assert.condition(is_function(options[key], 0), "#{key} must be a zero-arity function")
    end

    for key <- [:tick_interval_ms, :operation_timeout_ms] do
      Assert.condition(is_integer(options[key]), "#{key} must be an integer")
      Assert.condition(options[key] >= 1, "#{key} must be positive, got: #{options[key]}")
    end

    GenServer.start_link(__MODULE__, Map.new(options), name: name)
  end

  @doc "Milliseconds an operation on the storage has by default."
  @spec operation_timeout_ms() :: pos_integer()
  def operation_timeout_ms, do: @operation_timeout_ms

  @doc """
  What each list of the process `name` shows: `{:open, rows}`, the best
  first, or `:unavailable` for a list that is not read or a process that is
  not running. It holds every list and waits for no process.
  """
  @spec rows(atom()) :: %{Lists.name() => State.shown()}
  def rows(name) when is_atom(name), do: Map.new(Lists.names(), &{&1, shown(name, &1)})

  defp shown(table, list) do
    case :ets.lookup(table, list) do
      [{^list, rows}] -> {:open, rows}
      [] -> :unavailable
    end
  rescue
    # The table is the process's, and gone with it.
    ArgumentError -> :unavailable
  end

  @doc """
  Sends `score` to its list. `:received` promises the caller one
  `{:high_score_answer, answer}`; `:busy` and `:unavailable` say that the
  score is to be sent again later. A list or an entry id that is none raises
  in the caller.
  """
  @spec add(GenServer.server(), score()) :: :received | :busy | :unavailable
  def add(server, %{list: list, entry_id: id, score: _score, initials: _initials} = score) do
    Assert.condition(Lists.name?(list), "the list must be one of #{inspect(Lists.names())}")
    Assert.condition(Entry.id?(id), "an entry id must be 32 lowercase hexadecimal digits")
    call(server, {:add, Map.take(score, [:list, :entry_id, :score, :initials])})
  end

  defp call(server, request) do
    GenServer.call(server, request, @add_timeout_ms)
  catch
    :exit, _reason -> :unavailable
  end

  @impl GenServer
  def init(options) do
    # A crash report prints the messages that wait for the process, scores
    # among them, except for a process that is sensitive.
    Process.flag(:sensitive, true)
    :ets.new(options.name, [:named_table, :protected, read_concurrency: true])

    server = %{
      table: options.name,
      time_zone: options.time_zone,
      task_supervisor: options.task_supervisor,
      storage: Map.take(options, [:read_options, :write_options, :delete_options]),
      tick_interval_ms: options.tick_interval_ms,
      operation_timeout_ms: options.operation_timeout_ms,
      clocks: Map.take(options, @clocks),
      state: State.new(options.monotonic_time_ms.()),
      # The operations that run, by the reference of each one's task.
      running: %{},
      # The error the last operation of a list ended in, until a line holds
      # it or an operation of the list comes back.
      errs: %{}
    }

    {:ok, server, {:continue, :tick}}
  end

  @impl GenServer
  def handle_continue(:tick, server), do: guard(server, &tick/1)

  @impl GenServer
  def handle_call({:add, score}, {page, _tag}, server) do
    guard(server, fn server ->
      submission = Map.put(score, :caller, page)
      addition = %{submission: submission, moment: moment(server)}
      {state, reply, effects} = State.add(server.state, addition)
      {:reply, reply, carry_out(%{server | state: state}, effects)}
    end)
  end

  @impl GenServer
  def handle_info(:tick, server), do: guard(server, &tick/1)

  def handle_info({reference, outcome}, %{running: running} = server)
      when is_map_key(running, reference) do
    guard(server, &{:noreply, finish(&1, reference, outcome)})
  end

  def handle_info({:DOWN, reference, :process, _pid, reason}, %{running: running} = server)
      when is_map_key(running, reference) do
    guard(server, &{:noreply, finish(&1, reference, {:crashed, Crash.err(reason)})})
  end

  def handle_info({:operation_timeout, reference}, %{running: running} = server)
      when is_map_key(running, reference) do
    Process.exit(running[reference].pid, :kill)
    guard(server, &{:noreply, finish(&1, reference, {:crashed, Crash.err(:timeout)})})
  end

  # What is left of an operation that was given up, or a message that is none
  # of the process's.
  def handle_info(_message, server), do: {:noreply, server}

  # The status of the process and the log of its end print what it holds.
  @impl GenServer
  def format_status(status) do
    status
    |> Map.replace(:message, :redacted)
    |> Map.replace(:log, [])
    |> Map.replace_lazy(:state, fn server ->
      %{server | state: :redacted, storage: :redacted, clocks: :redacted}
    end)
  end

  # What is raised can hold a score, in its message or in the arguments of its
  # stack, and the reason a process ends with is logged by its supervisor too.
  defp guard(server, step) do
    step.(server)
  rescue
    exception ->
      {:stop, {:high_scores_crashed, Crash.err({exception, __STACKTRACE__})}, server}
  catch
    _kind, value -> {:stop, {:high_scores_crashed, Crash.err(value)}, server}
  end

  defp tick(server) do
    Process.send_after(self(), :tick, server.tick_interval_ms)
    {state, effects} = State.tick(server.state, moment(server))
    {:noreply, carry_out(%{server | state: state}, effects)}
  end

  defp finish(%{running: running} = server, reference, outcome) do
    {%{list: list, timer: timer}, running} = Map.pop!(running, reference)
    Process.demonitor(reference, [:flush])
    Process.cancel_timer(timer)
    settle(%{server | running: running}, list, outcome)
  end

  defp settle(%{errs: errs} = server, list, {:crashed, err}) do
    finished(%{server | errs: Map.put(errs, list, err)}, list, {:error, :io_failure})
  end

  defp settle(server, list, {:done, result}) do
    server = finished(server, list, result)
    %{server | errs: Map.delete(server.errs, list)}
  end

  defp finished(server, list, result) do
    finished = %{list: list, result: result, moment: moment(server)}
    {state, effects} = State.finished(server.state, finished)
    carry_out(%{server | state: state}, effects)
  end

  defp moment(%{clocks: clocks, time_zone: time_zone}) do
    State.moment(%{
      utc_now: clocks.clock.(),
      time_zone: time_zone,
      now_ms: clocks.monotonic_time_ms.(),
      jitter: clocks.jitter.()
    })
  end

  defp carry_out(server, effects), do: Enum.reduce(effects, server, &carry_out_one/2)

  defp carry_out_one({:run, list, operation}, server), do: start(server, list, operation)

  defp carry_out_one({:publish, list, rows}, server) do
    :ets.insert(server.table, {list, rows})
    server
  end

  defp carry_out_one({:answer, page, answer}, server) do
    send(page, {:high_score_answer, answer})
    server
  end

  defp carry_out_one({:log, event, metadata}, server), do: log(server, event, metadata)

  defp log(server, :score_accepted, %{list: list, place: place}) do
    Logger.info("High score accepted", list: list, place: place)
    server
  end

  defp log(server, :files_left_out, %{list: list, file_count: file_count}) do
    Logger.warning("High score files left out", list: list, file_count: file_count)
    server
  end

  defp log(server, :score_not_written, failure) do
    {metadata, server} = failure_metadata(server, failure)
    Logger.error("High score not written", metadata)
    server
  end

  defp log(server, :list_not_read, failure) do
    {metadata, server} = failure_metadata(server, failure)
    Logger.error("High scores not read", metadata)
    server
  end

  defp log(server, :file_not_deleted, failure) do
    {metadata, server} = failure_metadata(server, failure)
    Logger.warning("High score file not deleted", metadata)
    server
  end

  # A failure the storage named has its reason alone.
  defp failure_metadata(%{errs: errs} = server, %{list: list, reason: reason}) do
    metadata = [list: list, reason: inspect(reason)]

    case {reason, errs} do
      {:io_failure, %{^list => err}} ->
        {metadata ++ [err: err], %{server | errs: Map.delete(errs, list)}}

      _no_error ->
        {metadata, server}
    end
  end

  # A task is killed when its supervisor ends, since nothing takes its result
  # by then.
  defp start(%{storage: storage, running: running} = server, list, operation) do
    task =
      Task.Supervisor.async_nolink(
        server.task_supervisor,
        fn -> run(operation, storage) end,
        shutdown: :brutal_kill
      )

    timer =
      Process.send_after(self(), {:operation_timeout, task.ref}, server.operation_timeout_ms)

    %{server | running: Map.put(running, task.ref, %{list: list, pid: task.pid, timer: timer})}
  end

  # An operation as a value however it ends, so its task logs nothing of the
  # file it held.
  defp run(operation, storage) do
    {:done, operate(operation, storage)}
  rescue
    exception -> {:crashed, Crash.err({exception, __STACKTRACE__})}
  catch
    _kind, value -> {:crashed, Crash.err(value)}
  end

  defp operate({:discover, discovery}, storage) do
    Reader.discover(discovery, storage.read_options)
  end

  defp operate({:read_each, destinations}, storage) do
    for destination <- destinations, do: {destination, read(destination, storage)}
  end

  defp operate({:read, destination}, storage), do: read(destination, storage)
  defp operate({:write, file}, storage), do: Writer.write(file, storage.write_options)
  defp operate({:delete, request}, storage), do: Deleter.delete(request, storage.delete_options)

  # Content past an entry's size goes no further, so a hundred files that are
  # none never stand in memory together.
  defp read(destination, storage) do
    case Reader.read(destination, storage.read_options) do
      {:ok, content} -> bounded(content)
      {:error, reason} -> {:error, reason}
    end
  end

  defp bounded(content) do
    if byte_size(content) <= Entry.file_bytes_max() do
      {:ok, content}
    else
      {:error, :content_too_large}
    end
  end

  defp monotonic_time_ms_default, do: System.monotonic_time(:millisecond)
end
