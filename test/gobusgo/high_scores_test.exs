defmodule Gobusgo.HighScoresTest do
  # Runs the lists on a storage of each test's own and watches what a page
  # sees: the rows, the answers its process is sent, the files stored, and the
  # log. The first tests run on the local backends and on the S3 backends over
  # a bucket held in memory. The rules themselves are `StateTest`'s.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.HighScores
  alias Gobusgo.HighScores.Entry
  alias Gobusgo.HighScores.Lists
  alias Gobusgo.S3.Client
  alias Gobusgo.Test.FakeS3
  alias Gobusgo.Test.HighScoreStore, as: Store
  alias Gobusgo.Test.LogEvents

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @list "train-snake"
  @date ~D[2026-12-30]
  @load_delay_ms 5_000
  @retry_interval_ms 60_000
  # Long enough for a test on a busy machine to act on an operation before it
  # is ended.
  @operation_timeout_ms 500
  @receive_timeout_ms 5_000

  defmodule SilentReader do
    # A reader whose storage never answers.
    @moduledoc false
    @behaviour Gobusgo.Reader

    @impl Gobusgo.Reader
    def read(_destination, _options), do: Process.sleep(:infinity)

    @impl Gobusgo.Reader
    def discover(_discovery, _options), do: Process.sleep(:infinity)
  end

  defmodule GatedWriter do
    # A writer that says when it starts and does what the test then sends it:
    # writes, never comes back, or is killed.
    @moduledoc false
    @behaviour Gobusgo.Writer

    @impl Gobusgo.Writer
    def write(request, options) do
      {test, options} = Keyword.pop!(options, :test)
      {inner, options} = Keyword.pop!(options, :inner)
      send(test, {:writing, self(), request.destination})

      receive do
        :write -> inner.write(request, options)
        :die -> Process.exit(self(), :kill)
      end
    end
  end

  defp entry(number, score) do
    %{id: Store.id(number), initials: "ADA", score: score, date: @date, number: number}
  end

  # Stores entries of the scores 100, 99, and down to 1, the best accepted
  # first.
  defp put_entries(store, count) do
    for number <- 1..count, do: Store.put(store, @list, entry(number, max(101 - number, 1)))
  end

  defp score(number, score, initials \\ "BEE") do
    %{list: @list, entry_id: Store.id(number), score: score, initials: initials}
  end

  defp add(lists, score) do
    :received = HighScores.add(lists, score)
    await_answer(score)
  end

  defp await_answer(%{list: list, entry_id: id}) do
    assert_receive {:high_score_answer, %{list: ^list, entry_id: ^id, outcome: outcome}}, 5_000
    outcome
  end

  defp scores(lists) do
    {:open, rows} = HighScores.rows(lists)[@list]
    Enum.map(rows, & &1.score)
  end

  defp gated(store) do
    {inner, options} = Keyword.pop!(store.write_options, :backend)
    [write_options: [backend: GatedWriter, test: self(), inner: inner] ++ options]
  end

  # The line `message` of the lists `lists`, which the test's own events hold.
  defp await_line(lists, message) do
    pid = Process.whereis(lists)

    assert_receive {:log_event,
                    %{msg: {:string, ^message}, meta: %{pid: ^pid} = meta, level: level}},
                   5_000

    Map.take(meta, [:list, :place, :reason, :file_count, :err]) |> Map.put(:level, level)
  end

  defp refute_line(message) do
    refute_received {:log_event, %{msg: {:string, ^message}}}
  end

  for backend <- [:local, :s3] do
    describe "on the #{backend} backends" do
      setup %{tmp_dir: tmp_dir} do
        case unquote(backend) do
          :local -> %{store: Store.local(tmp_dir)}
          :s3 -> %{store: Store.s3(FakeS3.start())}
        end
      end

      test "a score is received, stored, shown, and answered to its sender", %{store: store} do
        lists = Store.open(store)

        assert HighScores.rows(lists) == Map.new(Lists.names(), &{&1, {:open, []}})
        assert HighScores.add(lists, score(1, 50)) == :received

        rows = [%{initials: "BEE", score: 50}]

        assert await_answer(score(1, 50)) ==
                 {:entered, %{place: 1, initials: "BEE", score: 50, rows: rows}}

        assert HighScores.rows(lists)[@list] == {:open, rows}
        assert Store.destinations(store) == [Entry.destination(@list, Store.id(1))]

        assert Store.entry(store, @list, Store.id(1)) ==
                 %{id: Store.id(1), initials: "BEE", score: 50, date: @date, number: 1}
      end

      test "a restart shows the same lists, and answers a held score as before", %{store: store} do
        lists = Store.open(store)
        {:entered, _first} = add(lists, score(1, 50, "ONE"))
        {:entered, _second} = add(lists, score(2, 50, "TWO"))
        {:entered, _third} = add(lists, score(3, 80, "TRE"))
        solitaire = %{score(4, 300) | list: "solitaire"}
        {:entered, _fourth} = add(lists, solitaire)
        shown = HighScores.rows(lists)
        :ok = stop_supervised(lists)

        lists = Store.open(store)

        assert HighScores.rows(lists) == shown

        assert {:open, [%{initials: "TRE"}, %{initials: "ONE"}, %{initials: "TWO"}]} =
                 shown[@list]

        assert {:entered, %{place: 3, initials: "TWO", score: 50}} = add(lists, score(2, 90, "X"))
        assert HighScores.rows(lists) == shown
      end

      test "eleven files show ten, and the eleventh is deleted", %{store: store} do
        put_entries(store, 11)
        lists = Store.open(store)

        assert scores(lists) == Enum.to_list(100..91//-1)
        assert Store.await(fn -> length(Store.destinations(store)) == 10 end)
        refute Entry.destination(@list, Store.id(11)) in Store.destinations(store)
      end

      test "a score that enters ten pushes the last out, whose file is deleted",
           %{store: store} do
        put_entries(store, 10)
        lists = Store.open(store)

        assert {:entered, %{place: 1}} = add(lists, score(11, 200))
        assert scores(lists) == [200 | Enum.to_list(100..92//-1)]
        assert Store.await(fn -> length(Store.destinations(store)) == 10 end)
        refute Entry.destination(@list, Store.id(10)) in Store.destinations(store)
      end

      test "101 files leave their list alone unavailable, and none is deleted",
           %{store: store} do
        put_entries(store, 101)
        LogEvents.attach()
        lists = Store.start(store)

        assert %{level: :error, list: @list, reason: ":file_count_exceeded"} =
                 await_line(lists, "High scores not read")

        assert Store.await(fn -> HighScores.rows(lists)["blackjack"] == {:open, []} end)
        assert HighScores.rows(lists)[@list] == :unavailable
        assert HighScores.add(lists, score(200, 200)) == :unavailable
        assert length(Store.destinations(store)) == 101
      end

      test "files that cannot be used are left out in one line and kept", %{store: store} do
        put_entries(store, 1)
        broken = %{destination: Entry.destination(@list, Store.id(2)), content: "{"}
        large = %{destination: "high-scores/#{@list}/large", content: String.duplicate("x", 257)}
        for file <- [broken, large], do: Store.put_content(store, file)
        LogEvents.attach()
        lists = Store.open(store)

        assert scores(lists) == [100]

        assert %{level: :warning, list: @list, file_count: 2} =
                 await_line(lists, "High score files left out")

        assert length(Store.destinations(store)) == 3
      end

      test "two scores at once are judged one after the other", %{store: store} do
        put_entries(store, 10)
        lists = Store.open(store)
        # Each is better than the tenth, 91, and the second is not once the
        # first is in: the tenth is then 92.
        :received = HighScores.add(lists, score(11, 200))
        :received = HighScores.add(lists, score(12, 92))

        assert {:entered, %{place: 1}} = await_answer(score(11, 200))
        assert await_answer(score(12, 92)) == :not_entered
        assert Store.await(fn -> length(Store.destinations(store)) == 10 end)
      end

      test "a file gone since it was listed as pushed out is no failure", %{store: store} do
        put_entries(store, 10)
        LogEvents.attach()
        lists = Store.open(store)
        :ok = delete(store, Store.id(10))

        assert {:entered, %{place: 1}} = add(lists, score(11, 200))
        assert {:entered, %{place: 1}} = add(lists, score(12, 201))
        refute_line("High score file not deleted")
      end
    end
  end

  defp delete(%{delete_options: options}, id) do
    request = %{destination: Entry.destination(@list, id), within: Entry.prefix(@list)}
    Gobusgo.Deleter.delete(request, options)
  end

  describe "a storage that fails" do
    setup do
      bucket = FakeS3.start()
      %{bucket: bucket, store: Store.s3(bucket)}
    end

    test "leaves every list unavailable, never empty, until its read succeeds",
         %{bucket: bucket, store: store} do
      put_entries(store, 2)
      # Three attempts of each list's discovery.
      FakeS3.answer_next(bucket, List.duplicate(503, 3 * length(Lists.names())))
      LogEvents.attach()
      lists = Store.start(store)

      lines = for _name <- Lists.names(), do: await_line(lists, "High scores not read")
      assert Enum.sort(Enum.map(lines, & &1.list)) == Enum.sort(Lists.names())
      assert Enum.all?(lines, &match?(%{level: :error, reason: ":io_failure"}, &1))
      refute Enum.any?(lines, &is_map_key(&1, :err))
      assert HighScores.rows(lists) == Map.new(Lists.names(), &{&1, :unavailable})
      assert HighScores.add(lists, score(3, 50)) == :unavailable

      Store.advance(store, @load_delay_ms)
      Store.await_open(lists)
      assert scores(lists) == [100, 99]
    end

    test "that answers a read with an undocumented status leaves the list unavailable",
         %{bucket: bucket, store: store} do
      FakeS3.answer_next(bucket, List.duplicate(418, length(Lists.names())))
      LogEvents.attach()
      lists = Store.start(store)

      for _name <- Lists.names() do
        assert %{reason: ":io_failure", err: %{message: message, stack: stack}} =
                 await_line(lists, "High scores not read")

        assert message == "Gobusgo.Assert.AssertionError"
        assert stack =~ "Gobusgo.Reader.S3"
      end

      # The next failure is a plain one, whose line has no error of the last.
      FakeS3.answer_next(bucket, List.duplicate(503, 3 * length(Lists.names())))
      Store.advance(store, @load_delay_ms)

      for _name <- Lists.names() do
        refute is_map_key(await_line(lists, "High scores not read"), :err)
      end

      Store.advance(store, 2 * @load_delay_ms)
      Store.await_open(lists)
    end

    for {name, answers} <- [
          {"a 500 to its first attempt", [{:after_put, 500}]},
          {"a 503 to each attempt", [{:after_put, 503}, 503, 503]},
          {"a dropped connection", [{:after_put, :closed}]}
        ] do
      test "that stores a score and answers #{name} enters it",
           %{bucket: bucket, store: store} do
        lists = Store.open(store)
        LogEvents.attach()
        FakeS3.answer_next(bucket, unquote(Macro.escape(answers)))

        assert {:entered, %{place: 1, score: 50}} = add(lists, score(1, 50))
        assert scores(lists) == [50]
        assert %{level: :info, list: @list, place: 1} = await_line(lists, "High score accepted")
        refute_line("High score not written")
        assert length(Store.destinations(store)) == 1
      end
    end

    test "that answers a write with an undocumented status makes the score unavailable",
         %{bucket: bucket, store: store} do
      lists = Store.open(store)
      LogEvents.attach()
      FakeS3.answer_next(bucket, [418])

      assert add(lists, score(1, 50)) == :unavailable

      assert %{level: :error, list: @list, reason: ":io_failure", err: %{message: message}} =
               await_line(lists, "High score not written")

      assert message == "Gobusgo.Assert.AssertionError"
      assert scores(lists) == []
      # The same score sent again enters.
      assert {:entered, %{place: 1}} = add(lists, score(1, 50))
    end

    test "that refuses a write makes the score unavailable, with its reason alone",
         %{bucket: bucket, store: store} do
      lists = Store.open(store)
      LogEvents.attach()
      FakeS3.answer_next(bucket, [403])

      assert add(lists, score(1, 50)) == :unavailable
      line = await_line(lists, "High score not written")
      assert line == %{level: :error, list: @list, reason: ":permission_denied"}
    end

    test "that refuses a delete is asked again a minute later", %{bucket: bucket, store: store} do
      put_entries(store, 10)
      lists = Store.open(store)
      LogEvents.attach()
      # The write goes through, and the lookup before the deletion is refused.
      FakeS3.answer_next(bucket, [{:after_put, 200}, 403])

      assert {:entered, %{place: 1}} = add(lists, score(11, 200))

      assert await_line(lists, "High score file not deleted") ==
               %{level: :warning, list: @list, reason: ":permission_denied"}

      assert length(scores(lists)) == 10
      assert length(Store.destinations(store)) == 11

      Store.advance(store, @retry_interval_ms)
      assert Store.await(fn -> length(Store.destinations(store)) == 10 end)
    end
  end

  describe "a region" do
    test "keeps lists of its own in its own store" do
      bucket = FakeS3.start()
      puget_sound = Store.s3(bucket)
      washington_dc = Store.s3(bucket, "washington_dc/")
      first = Store.open(puget_sound)
      second = Store.open(washington_dc, time_zone: "America/New_York")

      {:entered, _entered} = add(first, score(1, 50))
      {:entered, _entered} = add(second, score(2, 60))

      for {store, lists, score} <- [{puget_sound, first, 50}, {washington_dc, second, 60}] do
        assert scores(lists) == [score]
        :ok = stop_supervised(lists)
        assert scores(Store.open(store)) == [score]
      end
    end

    test "dates a score by its own time zone", %{tmp_dir: tmp_dir} do
      store = Store.local(tmp_dir)
      lists = Store.open(store, time_zone: "America/New_York")
      {:entered, _entered} = add(lists, score(1, 50))

      assert Store.entry(store, @list, Store.id(1)).date == ~D[2026-12-31]
    end
  end

  describe "an operation that never comes back" do
    setup %{tmp_dir: tmp_dir} do
      %{store: Store.local(tmp_dir)}
    end

    test "is ended at its timeout and counts as a failure", %{store: store} do
      lists = Store.open(store, [operation_timeout_ms: @operation_timeout_ms] ++ gated(store))
      LogEvents.attach()
      :received = HighScores.add(lists, score(1, 50))
      assert_receive {:writing, writer, _destination}, @receive_timeout_ms
      monitor = Process.monitor(writer)

      assert await_answer(score(1, 50)) == :unavailable
      assert_receive {:DOWN, ^monitor, :process, ^writer, :killed}, @receive_timeout_ms

      assert await_line(lists, "High score not written") ==
               %{
                 level: :error,
                 list: @list,
                 reason: ":io_failure",
                 err: %{message: ":timeout", stack: nil}
               }
    end

    test "holds up its own list alone, whose scores wait", %{store: store} do
      lists = Store.open(store, gated(store))
      for number <- 1..11, do: :received = HighScores.add(lists, score(number, 50 + number))
      assert_receive {:writing, first, _destination}, @receive_timeout_ms

      assert HighScores.add(lists, score(12, 90)) == :busy
      solitaire = %{score(13, 300) | list: "solitaire"}
      :received = HighScores.add(lists, solitaire)
      assert_receive {:writing, other, "high-scores/solitaire/" <> _file}, @receive_timeout_ms
      send(other, :write)
      assert {:entered, %{place: 1}} = await_answer(solitaire)

      send(first, :write)
      assert {:entered, %{place: 1}} = await_answer(score(1, 51))
      assert_receive {:writing, _second, _destination}, @receive_timeout_ms
    end

    test "has no say once it is given up, even with its result sent", %{store: store} do
      lists = Store.open(store, [operation_timeout_ms: @operation_timeout_ms] ++ gated(store))
      server = Process.whereis(lists)
      LogEvents.attach()
      :received = HighScores.add(lists, score(1, 50))
      assert_receive {:writing, writer, _destination}, @receive_timeout_ms

      # The timeout reaches the suspended process first and the result after
      # it, so the process meets a result of an operation it has given up.
      :ok = :sys.suspend(lists)
      Process.sleep(2 * @operation_timeout_ms)
      monitor = Process.monitor(writer)
      send(writer, :write)
      assert_receive {:DOWN, ^monitor, :process, ^writer, :normal}, @receive_timeout_ms
      :ok = :sys.resume(lists)

      # The file is there, which reading it back finds.
      assert {:entered, %{place: 1, score: 50}} = await_answer(score(1, 50))
      await_line(lists, "High score accepted")
      refute_receive {:high_score_answer, _answer}, @operation_timeout_ms
      assert Process.whereis(lists) == server
      assert scores(lists) == [50]
    end

    test "that is killed counts as a failure", %{store: store} do
      lists = Store.open(store, gated(store))
      LogEvents.attach()
      :received = HighScores.add(lists, score(1, 50))
      assert_receive {:writing, writer, _destination}, @receive_timeout_ms
      send(writer, :die)

      assert await_answer(score(1, 50)) == :unavailable

      assert %{reason: ":io_failure", err: %{message: ":killed"}} =
               await_line(lists, "High score not written")
    end

    test "holds up neither the start nor a page", %{store: store} do
      lists = Store.start(store, read_options: [backend: SilentReader])

      assert HighScores.rows(lists) == Map.new(Lists.names(), &{&1, :unavailable})
      assert HighScores.add(lists, score(1, 50)) == :unavailable
    end

    test "is given longer than the S3 backends take to fail" do
      # A deletion is two requests, each of which waits for its credentials
      # and then for its own deadline.
      assert HighScores.operation_timeout_ms() > 2 * Client.duration_ms_max()
    end
  end

  describe "a page" do
    setup %{tmp_dir: tmp_dir} do
      %{store: Store.local(tmp_dir)}
    end

    test "reads the lists of a process that answers nothing", %{store: store} do
      put_entries(store, 2)
      lists = Store.open(store)
      :ok = :sys.suspend(lists)

      assert scores(lists) == [100, 99]
      :ok = :sys.resume(lists)
    end

    test "is told in a bounded time that a process that answers nothing is unavailable",
         %{store: store} do
      lists = Store.open(store)
      :ok = :sys.suspend(lists)
      {duration_us, reply} = :timer.tc(fn -> HighScores.add(lists, score(1, 50)) end)
      :ok = :sys.resume(lists)

      assert reply == :unavailable
      assert duration_us < 2_000_000
      # The score is taken up all the same, and its answer comes late.
      assert {:entered, %{place: 1}} = await_answer(score(1, 50))
    end

    test "finds the lists unavailable where no process runs" do
      assert HighScores.rows(__MODULE__.NoLists) == Map.new(Lists.names(), &{&1, :unavailable})
      assert HighScores.add(__MODULE__.NoLists, score(1, 50)) == :unavailable
    end

    test "hears of its own scores alone", %{store: store} do
      lists = Store.open(store)
      test = self()

      other =
        spawn_link(fn ->
          send(test, {:other, add(lists, score(1, 50))})
          Process.sleep(:infinity)
        end)

      assert_receive {:other, {:entered, %{place: 1}}}, 5_000
      assert {:entered, %{place: 1}} = add(lists, score(2, 60))
      refute_received {:high_score_answer, _answer}
      assert Process.info(other, :message_queue_len) == {:message_queue_len, 0}
    end

    test "that is gone leaves its score to be entered", %{store: store} do
      lists = Store.open(store, gated(store))
      server = Process.whereis(lists)
      {page, monitor} = spawn_monitor(fn -> HighScores.add(lists, score(1, 50)) end)
      assert_receive {:DOWN, ^monitor, :process, ^page, :normal}, @receive_timeout_ms
      assert_receive {:writing, writer, _destination}, @receive_timeout_ms
      send(writer, :write)

      assert Store.await(fn -> scores(lists) == [50] end)
      assert Process.whereis(lists) == server
    end

    test "is not watched, whether its score was entered or not", %{store: store} do
      lists = Store.open(store)
      {:entered, _entered} = add(lists, score(1, 50))
      {:refused, :initials} = add(lists, score(2, 60, "no"))

      {:monitors, monitors} = Process.info(Process.whereis(lists), :monitors)
      {:links, links} = Process.info(Process.whereis(lists), :links)
      refute {:process, self()} in monitors
      refute self() in links
    end

    test "may send a score and initials of any kind", %{store: store} do
      lists = Store.open(store)

      assert add(lists, score(1, "50")) == {:refused, :impossible}
      assert add(lists, score(2, 50, nil)) == {:refused, :initials}
    end

    for {name, change} <- [
          {"a list that is none", %{list: "chess"}},
          {"an id that is none", %{entry_id: "SECRET"}}
        ] do
      test "that names #{name} raises in itself, and the lists go on", %{store: store} do
        lists = Store.open(store)
        server = Process.whereis(lists)
        malformed = Map.merge(score(1, 50), unquote(Macro.escape(change)))

        error = assert_raise AssertionError, fn -> HighScores.add(lists, malformed) end
        refute error.message =~ "SECRET"
        assert Process.whereis(lists) == server
      end
    end
  end

  describe "the process" do
    setup %{tmp_dir: tmp_dir} do
      %{store: Store.local(tmp_dir)}
    end

    test "that ends is started again with the lists of its files", %{store: store} do
      lists = Store.open(store)
      {:entered, _entered} = add(lists, score(1, 50))
      server = Process.whereis(lists)
      Process.exit(server, :kill)

      assert Store.await(fn -> Process.whereis(lists) not in [nil, server] end)
      Store.await_open(lists)
      assert scores(lists) == [50]
    end

    test "that ends takes its running operations with it", %{store: store} do
      lists = Store.open(store, gated(store))
      :received = HighScores.add(lists, score(1, 50))
      assert_receive {:writing, writer, _destination}, @receive_timeout_ms
      monitor = Process.monitor(writer)
      Process.exit(Process.whereis(lists), :kill)

      assert_receive {:DOWN, ^monitor, :process, ^writer, _reason}, @receive_timeout_ms
    end

    test "passes over messages that are none of its own", %{store: store} do
      lists = Store.open(store)
      server = Process.whereis(lists)
      for message <- [:hello, {make_ref(), {:done, :ok}}], do: send(lists, message)
      send(lists, {:DOWN, make_ref(), :process, self(), :killed})
      send(lists, {:operation_timeout, make_ref()})

      assert {:entered, %{place: 1}} = add(lists, score(1, 50))
      assert Process.whereis(lists) == server
    end
  end
end
