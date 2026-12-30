defmodule GobusgoWeb.VehicleLive.HighScoresTest do
  # Calls the functions behind the page's high score events and compares what
  # they return with the JSON a browser reads. A sent score is judged by lists
  # of each test's own; the send limit is read from lists that do not run,
  # since every score past the page's own checks is then `unavailable`.
  use ExUnit.Case, async: true

  alias Gobusgo.HighScores.Budget
  alias Gobusgo.HighScores.Lists
  alias Gobusgo.Test.HighScoreStore, as: Store
  alias GobusgoWeb.VehicleLive.HighScores

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @absent Gobusgo.Test.NoHighScores
  @receive_timeout_ms 5_000
  @now_ms -500
  @entry_id "5ec2e7b0000000000000000000000002"
  @params %{
    "entryId" => @entry_id,
    "list" => "train-snake",
    "score" => 40,
    "initials" => "ADA"
  }
  @malformed %{
    "kind" => "refused",
    "reason" => "malformed",
    "entryId" => @entry_id,
    "list" => "train-snake"
  }

  defp json(value), do: value |> JSON.encode!() |> JSON.decode!()

  defp send_score(server, changes) do
    addition =
      Map.merge(%{params: @params, sends: HighScores.sends(@now_ms), now_ms: @now_ms}, changes)

    HighScores.add(server, addition)
  end

  defp reply(server, params) do
    %{reply: reply} = send_score(server, %{params: params})
    json(reply)
  end

  # The replies to one event for each time of `times_ms`, and what is then
  # left of the page's sends.
  defp replies(params, %{sends: sends, times_ms: times_ms}) do
    Enum.map_reduce(times_ms, sends, fn now_ms, sends ->
      %{reply: reply, sends: sends} =
        send_score(@absent, %{params: params, sends: sends, now_ms: now_ms})

      {json(reply)["kind"], sends}
    end)
  end

  describe "lists/1" do
    test "names every list as unavailable where the lists do not run" do
      expected = Map.new(Lists.names(), &{&1, %{"kind" => "unavailable"}})

      assert json(HighScores.lists(@absent)) == %{"lists" => expected}
    end

    test "gives an open list's rows, the best first, with nothing else of them", context do
      store = Store.local(context.tmp_dir)

      for {number, score} <- [{1, 40}, {2, 90}] do
        Store.put(store, "train-snake", %{
          id: Store.id(number),
          initials: "ADA",
          score: score,
          date: ~D[2026-12-30],
          number: number
        })
      end

      %{"lists" => lists} = store |> Store.open() |> HighScores.lists() |> json()

      assert lists["train-snake"] == %{
               "kind" => "open",
               "rows" => [
                 %{"initials" => "ADA", "score" => 90},
                 %{"initials" => "ADA", "score" => 40}
               ]
             }

      assert lists["blackjack"] == %{"kind" => "open", "rows" => []}
      assert Enum.sort(Map.keys(lists)) == Enum.sort(Lists.names())
    end
  end

  describe "add/2" do
    test "hands a well-formed score to its list and says it is received", context do
      lists = context.tmp_dir |> Store.local() |> Store.open()

      assert reply(lists, @params) == %{
               "kind" => "received",
               "entryId" => @entry_id,
               "list" => "train-snake"
             }

      assert_receive {:high_score_answer, %{entry_id: @entry_id, outcome: {:entered, _entry}}},
                     @receive_timeout_ms
    end

    test "says unavailable where the lists do not run" do
      assert reply(@absent, @params) == %{
               "kind" => "unavailable",
               "entryId" => @entry_id,
               "list" => "train-snake"
             }
    end

    test "leaves out what else an event holds" do
      assert reply(@absent, Map.put(@params, "date", "2020-01-01"))["kind"] == "unavailable"
    end

    # The bounds of a list are the lists' own rule, so a whole number some
    # list takes is handed on.
    for score <- [1, 286, 360_000] do
      test "hands on the score #{score}" do
        assert reply(@absent, %{@params | "score" => unquote(score)})["kind"] == "unavailable"
      end
    end

    for {field, values} <- [
          {"score",
           [0, -1, 360_001, Integer.pow(10, 400), 40.0, 1.0e300, "40", "", nil, true, [40], %{}]},
          {"initials",
           ["", "AD", "ADAM", "ada", "AdA", "A1A", "ADA\n", " DA", "ÀDA", "ＡＤＡ", nil, 1, true] ++
             [["A", "D", "A"], %{"0" => "A"}, String.duplicate("A", 100_000)]}
        ],
        {value, index} <- Enum.with_index(values) do
      test "refuses a malformed #{field}, number #{index}" do
        params = %{@params | unquote(field) => unquote(Macro.escape(value))}

        assert reply(@absent, params) == @malformed
      end
    end

    for {field, values} <- [
          {"list",
           ["", "sudoku", "Blackjack", "blackjack\n", "../blackjack", nil, 1, [], %{}, true]},
          {"entryId",
           ["", "5ec2", "5EC2E7B0000000000000000000000002", "g" <> String.duplicate("0", 31)] ++
             ["5ec2e7b0000000000000000000000002\n", "5ec2e7b00000000000000000000000020"] ++
             ["../../5ec2e7b000000000000000000002", nil, 2, [], %{}, false]}
        ],
        {value, index} <- Enum.with_index(values) do
      test "refuses a malformed #{field}, number #{index}, and names no #{field}" do
        params = %{@params | unquote(field) => unquote(Macro.escape(value))}

        assert reply(@absent, params) == %{@malformed | unquote(field) => nil}
      end
    end

    for field <- ["entryId", "list", "score", "initials"] do
      test "refuses an event with no #{field}" do
        assert %{"kind" => "refused", "reason" => "malformed"} =
                 reply(@absent, Map.delete(@params, unquote(field)))
      end
    end

    for params <- [%{}, [], ["ADA"], nil, "ADA", 7, 1.5, true] do
      test "refuses the parameters #{inspect(params)}, which name nothing" do
        assert reply(@absent, unquote(Macro.escape(params))) == %{
                 "kind" => "refused",
                 "reason" => "malformed",
                 "entryId" => nil,
                 "list" => nil
               }
      end
    end

    test "makes no atom from what is sent" do
      word = "never an atom #{System.unique_integer([:positive])}"

      for field <- Map.keys(@params), do: reply(@absent, %{@params | field => word})
      reply(@absent, Map.put(@params, word, word))

      assert_raise ArgumentError, fn -> String.to_existing_atom(word) end
    end
  end

  describe "the page's send limit" do
    setup do
      %{interval_ms: interval_ms, burst_count: burst_count} = Budget.page_sends()
      %{interval_ms: interval_ms, burst_count: burst_count}
    end

    test "is a burst and then busy, with the score named", context do
      burst = List.duplicate(@now_ms, context.burst_count)

      {kinds, sends} =
        replies(@params, %{sends: HighScores.sends(@now_ms), times_ms: burst})

      assert Enum.uniq(kinds) == ["unavailable"]

      %{reply: reply} = send_score(@absent, %{sends: sends})

      assert json(reply) == %{
               "kind" => "busy",
               "entryId" => @entry_id,
               "list" => "train-snake"
             }
    end

    test "lets one more through after each interval", context do
      spent = List.duplicate(@now_ms, context.burst_count)
      early = @now_ms + context.interval_ms - 1
      due = @now_ms + context.interval_ms

      {kinds, _sends} =
        replies(@params, %{
          sends: HighScores.sends(@now_ms),
          times_ms: spent ++ [early, due, due]
        })

      assert Enum.take(kinds, -3) == ["busy", "unavailable", "busy"]
    end

    test "is not spent by a malformed event", context do
      times_ms = List.duplicate(@now_ms, context.burst_count)
      sends = HighScores.sends(@now_ms)
      malformed = %{@params | "initials" => "ad"}
      {kinds, sends} = replies(malformed, %{sends: sends, times_ms: times_ms})
      assert Enum.uniq(kinds) == ["refused"]

      {kinds, _sends} = replies(@params, %{sends: sends, times_ms: times_ms})
      assert Enum.uniq(kinds) == ["unavailable"]
    end

    test "still says that an event is malformed once it is spent", context do
      times_ms = List.duplicate(@now_ms, context.burst_count + 1)

      {kinds, sends} =
        replies(@params, %{sends: HighScores.sends(@now_ms), times_ms: times_ms})

      assert List.last(kinds) == "busy"

      %{reply: reply} = send_score(@absent, %{params: %{@params | "score" => "40"}, sends: sends})
      assert json(reply) == @malformed
    end
  end

  describe "answer/1" do
    @entered %{
      place: 2,
      initials: "ADA",
      score: 40,
      rows: [%{initials: "BEA", score: 90}, %{initials: "ADA", score: 40}]
    }

    for {outcome, fields} <- [
          {{:entered, @entered},
           %{
             "kind" => "entered",
             "place" => 2,
             "initials" => "ADA",
             "score" => 40,
             "rows" => [
               %{"initials" => "BEA", "score" => 90},
               %{"initials" => "ADA", "score" => 40}
             ]
           }},
          {:not_entered, %{"kind" => "notEntered"}},
          {{:refused, :initials}, %{"kind" => "refused", "reason" => "initials"}},
          {{:refused, :impossible}, %{"kind" => "refused", "reason" => "impossible"}},
          {:busy, %{"kind" => "busy"}},
          {:unavailable, %{"kind" => "unavailable"}}
        ] do
      test "tells the browser #{inspect(outcome)}, with the score it is for" do
        answer = %{
          list: "train-snake",
          entry_id: @entry_id,
          outcome: unquote(Macro.escape(outcome))
        }

        named = %{"entryId" => @entry_id, "list" => "train-snake"}
        assert json(HighScores.answer(answer)) == Map.merge(unquote(Macro.escape(fields)), named)
      end
    end
  end
end
