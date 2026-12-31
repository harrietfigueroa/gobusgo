defmodule Gobusgo.HighScores.LogTest do
  # Makes each failure of the lists happen with known initials, scores, and
  # entry ids in play, and looks for those in everything the VM logs: the
  # application's lines, the crash of the process, the crash reports, and the
  # supervisor reports, each as the term `:logger` hands on. It takes Logger's
  # translator away, which every test shares, so it runs apart from them.
  use ExUnit.Case, async: false

  alias Gobusgo.HighScores
  alias Gobusgo.HighScores.Entry
  alias Gobusgo.Test.FakeS3
  alias Gobusgo.Test.HighScoreStore, as: Store
  alias Gobusgo.Test.LogEvents

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @list "solitaire"
  @date ~D[2026-12-30]
  @operation_timeout_ms 50

  # What no log may hold: the ids of 1 and 2, initials, and scores.
  @stored_id "5ec2e7a0000000000000000000000001"
  @sent_id "5ec2e7b0000000000000000000000002"
  @secrets [@stored_id, @sent_id, "ZQX", "QXZ", "271828", "314159"]

  defmodule RaisingWriter do
    # Raises with the whole request in its message, and in its stack.
    @moduledoc false
    @behaviour Gobusgo.Writer

    @impl Gobusgo.Writer
    def write(request, options) do
      case options[:raises] do
        :message -> raise "cannot write #{inspect(request)}"
        :arguments -> apply(__MODULE__, :refuse, [request])
        :exit -> exit({:refused, request})
        :throw -> throw(request)
        :never -> Process.sleep(:infinity)
      end
    end

    def refuse(:nothing), do: :ok
  end

  setup %{tmp_dir: tmp_dir} do
    store = Store.local(tmp_dir)

    Store.put(store, @list, %{
      id: @stored_id,
      initials: "ZQX",
      score: 271_828,
      date: @date,
      number: 1
    })

    LogEvents.attach_raw()
    %{store: store}
  end

  defp sent, do: %{list: @list, entry_id: @sent_id, score: 314_159, initials: "QXZ"}

  # Every event so far, which holds none of the secrets.
  defp take_clean do
    events = LogEvents.take()

    for event <- events, text <- texts(event), secret <- @secrets do
      refute text =~ secret, "a log holds #{secret}: #{text}"
    end

    events
  end

  # The term a handler is given, and what a formatter makes of it.
  defp texts(event) do
    formatted = :logger_formatter.format(event, %{single_line: false})

    [
      inspect(event, limit: :infinity, printable_limit: :infinity, structs: false),
      IO.chardata_to_string(formatted)
    ]
  end

  defp labels(events), do: for(%{msg: {:report, %{label: label}}} <- events, do: label)

  defp messages(events), do: for(%{msg: {:string, message}} <- events, do: message)

  defp await_answer(outcome) do
    assert_receive {:high_score_answer, %{entry_id: @sent_id, outcome: ^outcome}}, 5_000
  end

  test "a crash of the process, with scores held, in hand, and waiting", %{store: store} do
    clock = store.clock
    # The clock raises with the secrets once it is told to.
    monotonic_time_ms = fn ->
      case Agent.get(clock, & &1) do
        :broken -> raise "no time for ZQX and 271828, #{@stored_id}"
        now_ms -> now_ms
      end
    end

    lists = Store.open(store, monotonic_time_ms: monotonic_time_ms, tick_interval_ms: 60_000)
    server = Process.whereis(lists)
    _opened = LogEvents.take()

    :ok = :sys.suspend(lists)
    test = self()

    for _page <- 1..3,
        do: spawn_link(fn -> send(test, {:added, HighScores.add(lists, sent())}) end)

    # The three calls wait in the mailbox of the process.
    Process.sleep(100)
    Agent.update(clock, fn _now_ms -> :broken end)
    monitor = Process.monitor(server)
    :ok = :sys.resume(lists)

    for _page <- 1..3, do: assert_receive({:added, :unavailable}, 5_000)
    assert_receive {:DOWN, ^monitor, :process, ^server, reason}, 5_000
    assert {:high_scores_crashed, %{message: "RuntimeError", stack: stack}} = reason
    assert stack =~ "lib/gobusgo/high_scores.ex"
    Agent.update(clock, fn :broken -> 0 end)
    Process.sleep(100)

    labels = labels(take_clean())
    assert {:gen_server, :terminate} in labels
    assert {:proc_lib, :crash} in labels
    assert {:supervisor, :child_terminated} in labels
  end

  test "the status of the process", %{store: store} do
    lists = Store.open(store)

    :received = HighScores.add(lists, sent())
    status = inspect(:sys.get_status(lists), limit: :infinity, printable_limit: :infinity)
    for secret <- @secrets, do: refute(status =~ secret)
  end

  for raises <- [:message, :arguments, :exit, :throw] do
    test "a write that ends in #{raises} with the file in it", %{store: store} do
      options = [backend: RaisingWriter, raises: unquote(raises)]
      lists = Store.open(store, write_options: options)
      :received = HighScores.add(lists, sent())
      await_answer(:unavailable)
      :sys.get_state(lists)

      assert "High score not written" in messages(take_clean())
    end
  end

  test "an operation ended at its timeout", %{store: store} do
    options = [backend: RaisingWriter, raises: :never]

    lists =
      Store.open(store, write_options: options, operation_timeout_ms: @operation_timeout_ms)

    :received = HighScores.add(lists, sent())
    await_answer(:unavailable)
    :sys.get_state(lists)

    events = take_clean()
    assert "High score not written" in messages(events)
    assert {:supervisor, :child_terminated} in labels(events)
  end

  test "a request of the S3 client that raises with the object's key" do
    refusal = fn conn -> apply(RaisingWriter, :refuse, [conn.request_path]) end
    working = Store.s3(FakeS3.start())
    options = Keyword.put(working.write_options, :plug, refusal)
    lists = Store.open(working, write_options: options)
    :received = HighScores.add(lists, sent())
    await_answer(:unavailable)
    :sys.get_state(lists)

    assert "High score not written" in messages(take_clean())
  end

  test "every line of the lists", %{store: store} do
    for number <- 1..10 do
      Store.put(store, @list, %{
        id: Store.id(number),
        initials: "ADA",
        score: 271_000 + number,
        date: @date,
        number: number + 1
      })
    end

    broken = Entry.destination(@list, "5ec2e7b0000000000000000000000003")
    Store.put_content(store, %{destination: broken, content: ~s({"initials":"QXZ"})})
    # Eleven files, so the start deletes the last, which the bucket refuses.
    bucket = FakeS3.start()
    FakeS3.answer_next(bucket, [403])
    delete_options = [backend: Gobusgo.Deleter.S3] ++ FakeS3.options(bucket)
    lists = Store.open(store, delete_options: delete_options)
    :received = HighScores.add(lists, %{sent() | score: 200_000})
    assert_receive {:high_score_answer, %{outcome: {:entered, %{place: 1}}}}, 5_000
    :sys.get_state(lists)

    messages = messages(take_clean())
    assert "High score accepted" in messages
    assert "High score file not deleted" in messages
    assert "High score files left out" in messages
  end

  test "the parameters of a page's event" do
    parameters = %{
      "entryId" => @sent_id,
      "list" => @list,
      "score" => 314_159,
      "initials" => "QXZ"
    }

    assert Phoenix.Logger.filter_values(parameters) == %{
             "entryId" => "[FILTERED]",
             "list" => @list,
             "score" => "[FILTERED]",
             "initials" => "[FILTERED]"
           }
  end
end
