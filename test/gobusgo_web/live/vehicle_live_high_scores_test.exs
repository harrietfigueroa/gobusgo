defmodule GobusgoWeb.VehicleLiveHighScoresTest do
  # Mounts the vehicle page with Phoenix.LiveViewTest and sends it the high
  # score events a browser sends, with the lists running over a store of the
  # test's own, or not running. The lists take the application's name, which
  # only one process has, hence the non-async case. What a malformed field is
  # and the exact replies are `GobusgoWeb.VehicleLive.HighScoresTest`'s; here
  # the page must answer, go on, and hold and log nothing of a score. The log
  # tests also read the crash reports the application's Logger drops.
  use ExUnit.Case, async: false

  import Phoenix.ConnTest
  import Phoenix.LiveViewTest

  alias Gobusgo.HighScores
  alias Gobusgo.HighScores.Budget
  alias Gobusgo.HighScores.Lists
  alias Gobusgo.Test.HighScoreStore, as: Store
  alias Gobusgo.Test.LogEvents

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @endpoint GobusgoWeb.Endpoint
  @read "high-scores:read"
  @add "high-scores:add"
  @answer "high-scores:answer"
  @receive_timeout_ms 5_000
  @entry_id "5ec2e7b0000000000000000000000002"
  @params %{
    "entryId" => @entry_id,
    "list" => "solitaire",
    "score" => 314_159,
    "initials" => "QXZ"
  }
  @secrets [@entry_id, "QXZ", "314159"]

  defmodule GatedWriter do
    # A writer that says when it starts and writes when it is told to.
    @moduledoc false
    @behaviour Gobusgo.Writer

    @impl Gobusgo.Writer
    def write(request, options) do
      {test, options} = Keyword.pop!(options, :test)
      send(test, {:writing, self()})

      receive do
        :write -> Gobusgo.Writer.LocalFile.write(request, options)
      end
    end
  end

  defp open_lists(%{tmp_dir: tmp_dir}, changes \\ []) do
    store = Store.local(tmp_dir)
    HighScores = Store.open(store, [name: HighScores] ++ changes)
    store
  end

  defp vehicle_page do
    {:ok, view, _html} = live(build_conn(), "/vehicles")
    view
  end

  defp params(number, changes \\ %{}) do
    Map.merge(%{@params | "entryId" => Store.id(number)}, changes)
  end

  defp assigns(view), do: :sys.get_state(view.pid).socket.assigns

  defp stored_rows, do: HighScores.rows(HighScores)["solitaire"]

  # An event as the socket hands it to the page process.
  defp message(view, event, value) do
    %{topic: topic, join_ref: join_ref} = :sys.get_state(view.pid)

    %Phoenix.Socket.Message{
      topic: topic,
      event: "event",
      ref: "ref",
      join_ref: join_ref,
      payload: %{"type" => "hook", "event" => event, "value" => value}
    }
  end

  describe "with the lists running" do
    test "a score is received, answered with its place, and then read", context do
      open_lists(context)
      view = vehicle_page()

      render_hook(view, @add, @params)
      assert_reply(view, %{kind: :received, entryId: @entry_id, list: "solitaire"})

      assert_push_event(
        view,
        @answer,
        %{
          kind: :entered,
          entryId: @entry_id,
          list: "solitaire",
          place: 1,
          initials: "QXZ",
          score: 314_159,
          rows: [%{initials: "QXZ", score: 314_159}]
        },
        @receive_timeout_ms
      )

      render_hook(view, @read, %{})
      assert_reply(view, %{lists: %{"solitaire" => %{kind: :open, rows: [row]}}})
      assert row == %{initials: "QXZ", score: 314_159}
    end

    for {changes, kind, reason} <- [
          {%{"initials" => "KKK"}, :refused, :initials},
          {%{"score" => 14}, :refused, :impossible},
          {%{"score" => 314_159}, :notEntered, nil}
        ] do
      test "a score sent with #{inspect(changes)} is received and then answered #{kind}",
           context do
        store = Store.local(context.tmp_dir)

        for number <- 1..10 do
          Store.put(store, "solitaire", %{
            id: Store.id(number),
            initials: "ADA",
            score: 100 + number,
            date: ~D[2026-12-30],
            number: number
          })
        end

        open_lists(context)
        view = vehicle_page()

        render_hook(view, @add, Map.merge(@params, unquote(Macro.escape(changes))))
        assert_reply(view, %{kind: :received})

        assert_push_event(
          view,
          @answer,
          %{kind: unquote(kind), entryId: @entry_id, list: "solitaire"} = answer,
          @receive_timeout_ms
        )

        assert Map.get(answer, :reason) == unquote(reason)
      end
    end

    test "a page is answered its own scores alone", context do
      open_lists(context)
      first = vehicle_page()
      second = vehicle_page()
      first_id = Store.id(1)
      second_id = Store.id(2)

      render_hook(first, @add, params(1))
      render_hook(second, @add, params(2))

      assert_push_event(first, @answer, %{entryId: ^first_id}, @receive_timeout_ms)
      assert_push_event(second, @answer, %{entryId: ^second_id}, @receive_timeout_ms)
      refute_push_event(first, @answer, %{entryId: ^second_id})
      refute_push_event(second, @answer, %{entryId: ^first_id})
    end

    test "a page past its send limit is busy, and another page is not", context do
      open_lists(context)
      view = vehicle_page()
      %{burst_count: burst_count} = Budget.page_sends()

      for number <- 1..burst_count do
        entry_id = Store.id(number)
        render_hook(view, @add, params(number))
        assert_reply(view, %{kind: :received, entryId: ^entry_id})
      end

      render_hook(view, @add, @params)
      assert_reply(view, %{kind: :busy, entryId: @entry_id, list: "solitaire"})

      other = vehicle_page()
      render_hook(other, @add, @params)
      assert_reply(other, %{kind: :received, entryId: @entry_id})
    end

    test "a score enters whose page is gone before its answer", context do
      base_dir = context.tmp_dir
      writer = [backend: GatedWriter, base_dir: base_dir, test: self()]
      open_lists(context, write_options: writer)
      lists = Process.whereis(HighScores)
      view = vehicle_page()

      render_hook(view, @add, @params)
      assert_receive {:writing, write}, @receive_timeout_ms
      GenServer.stop(view.pid)
      send(write, :write)

      assert Store.await(fn -> stored_rows() != {:open, []} end)
      assert stored_rows() == {:open, [%{initials: "QXZ", score: 314_159}]}
      assert Process.whereis(HighScores) == lists
    end

    test "an answer changes nothing the page renders or holds", context do
      open_lists(context)
      view = vehicle_page()
      html = render(view)
      held = view |> assigns() |> Map.delete(:high_score_sends)

      render_hook(view, @add, @params)
      sends = assigns(view).high_score_sends
      assert_push_event(view, @answer, %{kind: :entered}, @receive_timeout_ms)

      assert render(view) == html
      after_answer = Map.delete(assigns(view), :__changed__)
      assert Map.delete(after_answer, :high_score_sends) == Map.delete(held, :__changed__)
      assert after_answer.high_score_sends == sends
      text = inspect(:sys.get_state(view.pid), limit: :infinity, printable_limit: :infinity)
      for secret <- @secrets, do: refute(text =~ secret)
    end
  end

  test "no malformed event reaches the lists, and a well-formed one brings its four fields" do
    test = self()
    start_supervised!({Task, fn -> stand_in(test) end})
    assert_receive :standing_in
    view = vehicle_page()

    for {field, value} <- [
          {"list", "none"},
          {"entryId", "ff"},
          {"score", "1"},
          {"initials", "q"}
        ] do
      render_hook(view, @add, %{@params | field => value})
      assert_reply(view, %{kind: :refused, reason: :malformed})
    end

    render_hook(view, @add, Map.put(@params, "date", "2020-01-01"))
    assert_reply(view, %{kind: :received})
    assert_received {:asked, request}

    assert request ==
             {:add, %{list: "solitaire", entry_id: @entry_id, score: 314_159, initials: "QXZ"}}

    refute_received {:asked, _request}
  end

  # Stands in the lists' place, takes every score, and tells the test of it.
  defp stand_in(test) do
    Process.register(self(), HighScores)
    send(test, :standing_in)
    take_scores(test)
  end

  defp take_scores(test) do
    receive do
      {:"$gen_call", page, request} ->
        send(test, {:asked, request})
        GenServer.reply(page, :received)
        take_scores(test)
    end
  end

  describe "with the lists not running" do
    test "the page renders and answers that every list is unavailable" do
      view = vehicle_page()
      html = render(view)

      render_hook(view, @read, %{})
      unavailable = Map.new(Lists.names(), &{&1, %{kind: :unavailable}})
      assert_reply(view, %{lists: ^unavailable})

      render_hook(view, @add, @params)
      assert_reply(view, %{kind: :unavailable, entryId: @entry_id, list: "solitaire"})
      assert render(view) == html
    end

    test "the page goes on when the lists end under it", context do
      open_lists(context)
      view = vehicle_page()
      :ok = stop_supervised(HighScores)

      render_hook(view, @add, @params)
      assert_reply(view, %{kind: :unavailable})
      render_hook(view, @read, %{})
      assert_reply(view, %{lists: %{"solitaire" => %{kind: :unavailable}}})
    end
  end

  test "the page takes events of any parameters and goes on" do
    view = vehicle_page()
    malformed = [nil, true, 7, 1.5, "QXZ", "", [], [[]], ["QXZ"], %{}, %{"list" => %{}}]

    for value <- malformed, event <- [@read, @add, "high-scores:", "high-scores:remove"] do
      send(view.pid, message(view, event, value))
      assert %{socket: _socket} = :sys.get_state(view.pid)
    end

    assert render(view) =~ "Vehicle map"
  end

  describe "the log" do
    setup do
      LogEvents.attach_raw()
    end

    # Every event so far, none of which holds a secret as the term a handler
    # is given or as a formatter writes it.
    defp take_clean do
      events = LogEvents.take()

      for event <- events, text <- texts(event), secret <- @secrets do
        refute text =~ secret, "a log holds #{secret}: #{text}"
      end

      events
    end

    defp texts(event) do
      formatted = :logger_formatter.format(event, %{single_line: false})

      [
        inspect(event, limit: :infinity, printable_limit: :infinity, structs: false),
        IO.chardata_to_string(formatted)
      ]
    end

    defp labels(events), do: for(%{msg: {:report, %{label: label}}} <- events, do: label)

    test "of a score sent, answered, refused, and read holds nothing of it", context do
      open_lists(context)
      view = vehicle_page()

      render_hook(view, @add, @params)
      assert_push_event(view, @answer, %{kind: :entered}, @receive_timeout_ms)
      render_hook(view, @add, %{@params | "list" => "none"})
      render_hook(view, @add, %{@params | "initials" => "QXZQXZ"})
      render_hook(view, @read, %{})
      render_hook(view, "high-scores:remove", @params)

      messages =
        for %{msg: {:string, message}} <- take_clean(), do: IO.chardata_to_string(message)

      assert Enum.any?(messages, &(&1 =~ "HANDLE EVENT \"high-scores:add\""))
    end

    test "of a crash of the page holds nothing of a score sent, answered, or waiting", context do
      open_lists(context)
      view = vehicle_page()
      Process.flag(:trap_exit, true)
      page = view.pid

      render_hook(view, @add, @params)
      assert_push_event(view, @answer, %{kind: :entered}, @receive_timeout_ms)

      waiting = message(view, @add, @params)
      outcome = {:entered, %{place: 1, initials: "QXZ", score: 314_159, rows: []}}
      answer = %{list: "solitaire", entry_id: @entry_id, outcome: outcome}
      monitor = Process.monitor(page)

      :ok = :sys.suspend(page)
      send(page, :no_message_of_the_page)
      send(page, waiting)
      send(page, {:high_score_answer, answer})
      :ok = :sys.resume(page)
      assert_receive {:DOWN, ^monitor, :process, ^page, _reason}, @receive_timeout_ms
      Process.sleep(100)

      labels = labels(take_clean())
      assert {:gen_server, :terminate} in labels
      assert {:proc_lib, :crash} in labels
    end
  end
end
