defmodule Gobusgo.HighScores.StateTest do
  # Checks each rule of the lists as a function of a state, a score or a
  # storage result, and the moment it comes at. A test plays the storage
  # itself: it takes the operation the state asks for and hands back a result.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.HighScores.Budget
  alias Gobusgo.HighScores.Entry
  alias Gobusgo.HighScores.Lists
  alias Gobusgo.HighScores.State

  @list "train-snake"
  @date ~D[2026-12-30]
  @prefix "high-scores/train-snake/"
  @minute_ms 60_000

  defp id(number) do
    number |> Integer.to_string(16) |> String.downcase() |> String.pad_leading(32, "0")
  end

  defp destination(number), do: Entry.destination(@list, id(number))

  defp moment(now_ms \\ 0, changes \\ %{}) do
    Map.merge(%{now_ms: now_ms, date: @date, jitter: 0.0}, changes)
  end

  # The file of an entry whose id is made from its number.
  defp file(score, number, initials \\ "ADA") do
    Entry.file(@list, %{
      id: id(number),
      initials: initials,
      score: score,
      date: @date,
      number: number
    })
  end

  # The entry `add/4` sends under the id and with the number `number`.
  defp new_entry(number, date) do
    %{id: id(number), initials: "BEE", score: 50, date: date, number: number}
  end

  # Ten files of the scores 11 to 20, the best accepted first.
  defp ten_files, do: for(number <- 1..10, do: file(21 - number, number))

  defp add(state, number, changes \\ %{}, moment \\ moment()) do
    submission =
      Map.merge(
        %{list: @list, entry_id: id(number), score: 50, initials: "BEE", caller: number},
        changes
      )

    State.add(state, %{submission: submission, moment: moment})
  end

  defp finish(state, result, moment \\ moment()) do
    State.finished(state, %{list: @list, result: result, moment: moment})
  end

  # Starts a state and answers its first discoveries and reads, for the list
  # under test from `files` and for every other list with none.
  defp start(files \\ []) do
    {state, effects} = State.tick(State.new(0), moment())

    Enum.reduce(effects, {state, []}, fn {:run, list, {:discover, request}}, {state, kept} ->
      destinations =
        for %{destination: destination} <- files,
            String.starts_with?(destination, request.prefix),
            do: destination

      page = %{destinations: destinations, cursor: nil}
      finished = %{list: list, result: {:ok, page}, moment: moment()}
      {state, effects} = State.finished(state, finished)
      {state, effects} = read_each(state, effects, files)
      {state, if(list == @list, do: effects, else: kept)}
    end)
  end

  defp read_each(state, [{:run, list, {:read_each, destinations}}], files) do
    contents = Map.new(files, &{&1.destination, &1.content})
    results = for destination <- destinations, do: {destination, {:ok, contents[destination]}}
    State.finished(state, %{list: list, result: results, moment: moment()})
  end

  defp read_each(state, effects, _files), do: {state, effects}

  defp opened(files \\ []) do
    {state, _effects} = start(files)
    state
  end

  # Loads the list under test from read results by number.
  defp start_with(results) do
    {state, _effects} = State.tick(State.new(0), moment())
    destinations = for {number, _result} <- results, do: destination(number)
    {state, effects} = finish(state, {:ok, %{destinations: destinations, cursor: nil}})
    assert operation(effects) == {:read_each, destinations}
    finish(state, for({number, result} <- results, do: {destination(number), result}))
  end

  defp rows(state), do: State.rows(state)[@list]
  defp scores(state), do: state |> rows() |> elem(1) |> Enum.map(& &1.score)

  defp operation(effects) do
    case for({:run, @list, operation} <- effects, do: operation) do
      [operation] -> operation
      [] -> :none
    end
  end

  defp answers(effects) do
    for {:answer, caller, %{list: @list} = answer} <- effects, do: {caller, answer.outcome}
  end

  defp logs(effects), do: for({:log, event, metadata} <- effects, do: {event, metadata})

  # Adds a score and has its write succeed, with every delete that follows.
  defp accept(state, number, score, moment \\ moment()) do
    {state, :received, effects} = add(state, number, %{score: score}, moment)
    {:write, _file} = operation(effects)
    {state, effects} = finish(state, :ok, moment)
    {state, _effects, _count} = delete_all(state, effects, moment)
    state
  end

  # Has every delete that runs next succeed, and counts them.
  defp delete_all(state, effects, moment, count \\ 0) do
    case operation(effects) do
      {:delete, _request} ->
        {state, effects} = finish(state, :ok, moment)
        delete_all(state, effects, moment, count + 1)

      _other ->
        {state, effects, count}
    end
  end

  # Has the write of a new score fail with nothing known of its object.
  defp unsettle(state, number, moment \\ moment()) do
    {state, :received, _effects} = add(state, number, %{}, moment)
    {state, effects} = finish(state, {:error, :io_failure}, moment)
    assert operation(effects) == {:read, destination(number)}
    finish(state, {:error, :io_failure}, moment)
  end

  # A list of ten whose pushed out tenth, number 10, was not deleted.
  defp undeleted do
    {state, :received, _effects} = add(opened(ten_files()), 11)
    {state, _effects} = finish(state, :ok)
    finish(state, {:error, :io_failure})
  end

  # Twenty writes at one time, of the scores 201 to 220.
  defp spend(state) do
    for number <- 101..120, reduce: state do
      state -> accept(state, number, 100 + number)
    end
  end

  # The number the next score, of the id made from `number`, is written with.
  defp next_number(state, number) do
    {_state, :received, effects} = add(state, number)
    {:write, %{content: content}} = operation(effects)
    JSON.decode!(content)["number"]
  end

  describe "moment/1" do
    for {name, time_zone, utc_now, date} <- [
          {"an evening of Puget Sound", "America/Los_Angeles", ~U[2026-12-31 07:59:59Z],
           ~D[2026-12-30]},
          {"midnight of Puget Sound", "America/Los_Angeles", ~U[2026-12-31 08:00:00Z],
           ~D[2026-12-31]},
          {"midnight of Puget Sound in summer", "America/Los_Angeles", ~U[2027-07-01 07:00:00Z],
           ~D[2027-07-01]},
          {"midnight of Washington DC", "America/New_York", ~U[2026-12-31 05:00:00Z],
           ~D[2026-12-31]}
        ] do
      test "takes the date of #{name}, and no time of day" do
        assert State.moment(%{
                 utc_now: unquote(Macro.escape(utc_now)),
                 time_zone: unquote(time_zone),
                 now_ms: 5,
                 jitter: 0.5
               }) == %{now_ms: 5, date: unquote(Macro.escape(date)), jitter: 0.5}
      end
    end
  end

  describe "a start" do
    test "shows every list as unavailable" do
      assert State.rows(State.new(0)) == Map.new(Lists.names(), &{&1, :unavailable})
    end

    test "discovers at most 100 files of each list" do
      {_state, effects} = State.tick(State.new(0), moment())

      expected =
        for list <- Lists.names() do
          request = %{prefix: "high-scores/#{list}/", limit: 100, order: :ascending, cursor: nil}
          {:run, list, {:discover, request}}
        end

      assert effects == expected
    end

    test "opens a list with no file" do
      {state, effects} = start()
      assert effects == [{:publish, @list, []}]
      assert rows(state) == {:open, []}
    end

    test "opens a list with its files in order, their initials and scores alone" do
      {state, effects} = start([file(10, 3, "CAT"), file(30, 2, "BEE"), file(30, 1, "ADA")])

      rows = [
        %{initials: "ADA", score: 30},
        %{initials: "BEE", score: 30},
        %{initials: "CAT", score: 10}
      ]

      assert effects == [{:publish, @list, rows}]
      assert rows(state) == {:open, rows}
    end

    test "refuses scores while its files are being read" do
      {state, _effects} = State.tick(State.new(0), moment())
      assert {^state, :unavailable, []} = add(state, 1)
    end

    test "keeps the ten best of more files and deletes the rest one at a time" do
      {state, effects} = start(ten_files() ++ [file(1, 11), file(2, 12)])
      assert scores(state) == Enum.to_list(20..11//-1)

      assert {:delete, %{destination: first, within: @prefix}} = operation(effects)
      {state, effects} = finish(state, :ok)
      assert {:delete, %{destination: second, within: @prefix}} = operation(effects)
      assert Enum.sort([first, second]) == [destination(11), destination(12)]

      {_state, effects} = finish(state, {:error, :not_found})
      assert effects == []
    end

    test "opens from 100 files and writes a score once 90 are deleted" do
      {state, effects} = start(for number <- 1..100, do: file(number, number))
      {state, :received, []} = add(state, 101, %{score: 285})
      {state, effects, delete_count} = delete_all(state, effects, moment())

      assert delete_count == 90
      assert {:write, _file} = operation(effects)
      assert scores(state) == Enum.to_list(100..91//-1)
    end

    test "leaves a list of more than 100 files unavailable" do
      {state, _effects} = State.tick(State.new(0), moment())
      destinations = for number <- 1..100, do: destination(number)
      page = %{destinations: destinations, cursor: List.last(destinations)}
      {state, effects} = finish(state, {:ok, page})

      assert effects == [{:log, :list_not_read, %{list: @list, reason: :file_count_exceeded}}]
      assert rows(state) == :unavailable
    end

    test "skips a file gone since the listing" do
      {state, effects} = start_with(%{1 => {:ok, file(30, 1).content}, 2 => {:error, :not_found}})
      assert effects == [{:publish, @list, [%{initials: "ADA", score: 30}]}]
      assert scores(state) == [30]
    end

    test "leaves out files it cannot use, in one line, and deletes none" do
      {state, effects} =
        start_with(%{
          1 => {:ok, file(30, 1).content},
          2 => {:ok, "not JSON"},
          3 => {:error, :content_too_large},
          4 => {:ok, String.replace(file(30, 1).content, "ADA", "KKK")},
          5 => {:error, {:invalid_destination, :redirected}}
        })

      assert scores(state) == [30]
      assert logs(effects) == [{:files_left_out, %{list: @list, file_count: 4}}]
      assert operation(effects) == :none
    end

    for reason <- [:io_failure, :permission_denied] do
      test "leaves the list unavailable for one read that ends in #{reason}" do
        {state, effects} =
          start_with(%{1 => {:ok, file(30, 1).content}, 2 => {:error, unquote(reason)}})

        assert effects == [{:log, :list_not_read, %{list: @list, reason: unquote(reason)}}]
        assert rows(state) == :unavailable
      end
    end

    test "leaves the list unavailable when the reads as a whole fail" do
      {state, _effects} = State.tick(State.new(0), moment())
      {state, _effects} = finish(state, {:ok, %{destinations: [destination(1)], cursor: nil}})
      {state, effects} = finish(state, {:error, :io_failure})

      assert effects == [{:log, :list_not_read, %{list: @list, reason: :io_failure}}]
      assert rows(state) == :unavailable
    end
  end

  describe "a list that was not read" do
    for {jitter, delays_ms} <- [
          {0.0, [5_000, 10_000, 20_000, 40_000, 80_000, 160_000, 300_000, 300_000, 300_000]},
          {0.5, [3_750, 7_500, 15_000, 30_000, 60_000, 120_000, 225_000, 225_000, 225_000]}
        ] do
      test "is read again after a delay that doubles, with a jitter of #{jitter}" do
        {state, _effects} = State.tick(State.new(0), moment())

        Enum.reduce(unquote(delays_ms), {state, 0}, fn delay_ms, {state, now_ms} ->
          failed_at = moment(now_ms, %{jitter: unquote(jitter)})
          {state, _effects} = finish(state, {:error, :io_failure}, failed_at)

          {state, effects} = State.tick(state, moment(now_ms + delay_ms - 1))
          assert operation(effects) == :none
          {state, effects} = State.tick(state, moment(now_ms + delay_ms))
          assert {:discover, _request} = operation(effects)
          {state, now_ms + delay_ms}
        end)
      end
    end

    test "opens once it is read" do
      {state, _effects} = State.tick(State.new(0), moment())
      {state, _effects} = finish(state, {:error, :io_failure})
      {state, _effects} = State.tick(state, moment(5_000))
      {state, effects} = finish(state, {:ok, %{destinations: [], cursor: nil}}, moment(5_000))

      assert effects == [{:publish, @list, []}]
      assert rows(state) == {:open, []}
    end

    test "leaves the other lists open" do
      {state, effects} = State.tick(State.new(0), moment())
      {state, _effects} = finish(state, {:error, :io_failure})
      page = %{destinations: [], cursor: nil}

      state =
        for {:run, list, _operation} <- effects, list != @list, reduce: state do
          state ->
            finished = %{list: list, result: {:ok, page}, moment: moment()}
            {state, _effects} = State.finished(state, finished)
            state
        end

      assert Enum.count(State.rows(state), &match?({_list, {:open, []}}, &1)) == 5
      assert rows(state) == :unavailable
    end
  end

  describe "a new score" do
    test "is written with the date of the moment and the next number" do
      state = opened([file(30, 7)])
      {_state, :received, effects} = add(state, 8, %{}, moment(0, %{date: ~D[2027-01-01]}))

      assert effects == [{:run, @list, {:write, Entry.file(@list, new_entry(8, ~D[2027-01-01]))}}]
    end

    test "is shown and answered once it is written, and not before" do
      {state, :received, effects} = add(opened([file(60, 1)]), 2)
      assert answers(effects) == []
      assert scores(state) == [60]

      {state, effects} = finish(state, :ok)
      rows = [%{initials: "ADA", score: 60}, %{initials: "BEE", score: 50}]
      outcome = {:entered, %{place: 2, initials: "BEE", score: 50, rows: rows}}

      assert effects == [
               {:publish, @list, rows},
               {:answer, 2, %{list: @list, entry_id: id(2), outcome: outcome}},
               {:log, :score_accepted, %{list: @list, place: 2}}
             ]

      assert rows(state) == {:open, rows}
    end

    test "pushes the tenth out, whose file is deleted after the answer" do
      {state, :received, _effects} = add(opened(ten_files()), 11)
      {state, effects} = finish(state, :ok)

      assert List.last(effects) ==
               {:run, @list, {:delete, %{destination: destination(10), within: @prefix}}}

      assert scores(state) == [50 | Enum.to_list(20..12//-1)]
    end

    for score <- [11, 10, 1] do
      test "of #{score} does not enter ten whose last is 11, and is not written" do
        {_state, :received, effects} = add(opened(ten_files()), 11, %{score: unquote(score)})
        assert [{:answer, 11, %{outcome: :not_entered}}] = effects
      end
    end

    for {name, changes, reason} <- [
          {"past the highest", %{score: 286}, :impossible},
          {"below the lowest", %{score: 0}, :impossible},
          {"that is no number", %{score: "50"}, :impossible},
          {"with blocked initials", %{initials: "KKK"}, :initials},
          {"with malformed initials", %{initials: "bee"}, :initials},
          {"with no initials", %{initials: nil}, :initials},
          {"with neither right", %{score: 286, initials: "KKK"}, :impossible}
        ] do
      test "#{name} is refused as #{reason}, with no line and no write" do
        {_state, :received, effects} = add(opened(), 1, unquote(Macro.escape(changes)))
        assert [{:answer, 1, %{outcome: {:refused, unquote(reason)}}}] = effects
      end
    end

    test "is accepted by its own list alone" do
      {state, :received, _effects} = add(opened(), 1)
      assert {_state, :received, effects} = add(state, 1, %{list: "solitaire"})
      assert [{:run, "solitaire", {:write, _file}}] = effects
    end
  end

  describe "two scores at once" do
    test "are judged one after the other, the second with the first in the list" do
      state = opened(for number <- 1..10, do: file(49, number))
      {state, :received, _effects} = add(state, 11, %{score: 285})
      {state, :received, []} = add(state, 12, %{score: 49})
      {state, :received, []} = add(state, 13, %{score: 50})

      {state, _effects} = finish(state, :ok)
      {state, effects} = finish(state, :ok)
      assert answers(effects) == [{12, :not_entered}]
      assert {:write, %{destination: written}} = operation(effects)
      assert written == destination(13)
      {state, _effects} = finish(state, :ok)
      assert scores(state) == [285, 50 | List.duplicate(49, 8)]
    end

    test "wait ten to a list, and the next is told that the list is busy" do
      {state, :received, _effects} = add(opened(), 1)

      state =
        for number <- 2..11, reduce: state do
          state ->
            {state, :received, []} = add(state, number)
            state
        end

      assert {^state, :busy, []} = add(state, 12)
      assert {_state, :received, _effects} = add(state, 12, %{list: "solitaire"})

      {state, _effects} = finish(state, :ok)
      assert {_state, :received, []} = add(state, 12)
    end

    test "leave room for others where one page has sent its burst" do
      state =
        for number <- 1..Budget.page_sends().burst_count, reduce: opened() do
          state ->
            {state, :received, _effects} = add(state, number)
            state
        end

      assert {_state, :received, []} = add(state, 100)
    end
  end

  describe "an id the list holds" do
    test "is answered with its place and stored contents, whatever is sent" do
      state = opened(ten_files())

      for changes <- [%{}, %{score: 1}, %{score: 286}, %{score: nil}, %{initials: "KKK"}] do
        {after_add, :received, effects} = add(state, 3, changes)

        assert [{3, {:entered, %{place: 3, initials: "ADA", score: 18}}}] = answers(effects)
        assert length(effects) == 1
        assert after_add == state
      end
    end

    test "is answered while other work runs and ten scores wait" do
      {state, :received, _effects} = add(opened([file(30, 1)]), 2)

      state =
        for number <- 3..12, reduce: state do
          state ->
            {state, :received, []} = add(state, number)
            state
        end

      assert {^state, :received, effects} = add(state, 1, %{score: 286})
      assert [{1, {:entered, %{place: 1}}}] = answers(effects)
    end

    test "sent again while its write runs is entered once and answered twice" do
      {state, :received, _effects} = add(opened(), 1, %{caller: :first})
      {state, :received, []} = add(state, 1, %{caller: :second, score: 90})
      {state, effects} = finish(state, :ok)

      assert [{:first, {:entered, %{score: 50}}}, {:second, {:entered, %{score: 50}}}] =
               answers(effects)

      assert operation(effects) == :none
      assert scores(state) == [50]
    end

    test "that was pushed out is judged again" do
      state = accept(opened(ten_files()), 11, 50)
      {_state, :received, effects} = add(state, 10, %{score: 11})
      assert answers(effects) == [{10, :not_entered}]
    end
  end

  describe "the write budget of a list" do
    test "is 20 at once and 10 a minute after them" do
      state = spend(opened())
      {state, :received, effects} = add(state, 1, %{score: 285})
      assert answers(effects) == [{1, :busy}]

      {state, :received, effects} = add(state, 1, %{score: 285}, moment(5_999))
      assert answers(effects) == [{1, :busy}]

      {_state, :received, effects} = add(state, 1, %{score: 285}, moment(6_000))
      assert {:write, _file} = operation(effects)
    end

    test "is not spent by a held id, a refused score, or one that does not enter" do
      state = opened(ten_files())
      changes = [%{score: 1}, %{score: 0}, %{initials: "KKK"}]

      state =
        for _send <- 1..30, changes <- changes, reduce: state do
          state ->
            {state, :received, _effects} = add(state, 11, changes)
            {state, :received, _effects} = add(state, 1)
            state
        end

      assert scores(spend(state)) == Enum.to_list(220..211//-1)
    end

    test "answers a held id once it is spent" do
      {_state, :received, effects} = add(spend(opened()), 120)
      assert [{120, {:entered, %{place: 1}}}] = answers(effects)
    end

    test "is one list's own" do
      {_state, :received, effects} = add(spend(opened()), 1, %{list: "blackjack"})
      assert [{:run, "blackjack", {:write, _file}}] = effects
    end
  end

  describe "a write whose object is already there" do
    test "enters what is stored, whatever was sent" do
      {state, :received, _effects} = add(opened([file(60, 1)]), 2)
      {state, effects} = finish(state, {:error, :already_exists})
      assert effects == [{:run, @list, {:read, destination(2)}}]

      {state, effects} = finish(state, {:ok, file(70, 2, "CAT").content})
      assert [{2, {:entered, %{place: 1, initials: "CAT", score: 70}}}] = answers(effects)
      assert logs(effects) == [{:score_accepted, %{list: @list, place: 1}}]
      assert scores(state) == [70, 60]
    end

    test "deletes what is stored where that is past the ten" do
      {state, :received, _effects} = add(opened(ten_files()), 11)
      {state, _effects} = finish(state, {:error, :already_exists})
      {state, effects} = finish(state, {:ok, file(5, 11).content})

      assert answers(effects) == [{11, :not_entered}]
      assert {:delete, %{destination: deleted}} = operation(effects)
      assert deleted == destination(11)
      assert logs(effects) == []
      assert length(scores(state)) == 10
    end

    test "gives later scores numbers past a higher one it finds" do
      {state, :received, _effects} = add(opened(), 1)
      {state, _effects} = finish(state, {:error, :already_exists})
      stored = Entry.file(@list, %{new_entry(1, @date) | number: 40})
      {state, _effects} = finish(state, {:ok, stored.content})

      assert next_number(state, 2) == 41
    end

    test "is unavailable where the object cannot be used, and is not deleted" do
      {state, :received, _effects} = add(opened(), 1)
      {state, _effects} = finish(state, {:error, :already_exists})
      {state, effects} = finish(state, {:ok, "not JSON"})

      assert answers(effects) == [{1, :unavailable}]

      assert logs(effects) == [
               {:files_left_out, %{list: @list, file_count: 1}},
               {:score_not_written, %{list: @list, reason: :content_invalid}}
             ]

      assert {_state, []} = State.tick(state, moment(@minute_ms))
    end
  end

  describe "a failed write" do
    for reason <- [
          :permission_denied,
          :storage_full,
          :read_only,
          :destination_conflict,
          :content_too_large,
          {:invalid_destination, :redirected}
        ] do
      test "for #{inspect(reason)} is unavailable, and nothing is read" do
        {state, :received, _effects} = add(opened(), 1)
        {state, effects} = finish(state, {:error, unquote(reason)})

        assert effects == [
                 {:answer, 1, %{list: @list, entry_id: id(1), outcome: :unavailable}},
                 {:log, :score_not_written, %{list: @list, reason: unquote(reason)}}
               ]

        assert rows(state) == {:open, []}
        assert {_state, []} = State.tick(state, moment(@minute_ms))
      end
    end

    test "whose object is there after all enters the score, with no error line" do
      {state, :received, effects} = add(opened(), 1)
      {:write, %{content: content}} = operation(effects)
      {state, effects} = finish(state, {:error, :io_failure})
      assert effects == [{:run, @list, {:read, destination(1)}}]

      {state, effects} = finish(state, {:ok, content})
      assert [{1, {:entered, %{place: 1, score: 50}}}] = answers(effects)
      assert logs(effects) == [{:score_accepted, %{list: @list, place: 1}}]
      assert scores(state) == [50]
    end

    test "whose object is missing is unavailable and not read again" do
      {state, :received, _effects} = add(opened(), 1)
      {state, _effects} = finish(state, {:error, :io_failure})
      {state, effects} = finish(state, {:error, :not_found})

      assert answers(effects) == [{1, :unavailable}]
      assert logs(effects) == [{:score_not_written, %{list: @list, reason: :io_failure}}]
      assert {_state, []} = State.tick(state, moment(@minute_ms))
    end
  end

  describe "an unsettled destination" do
    test "is unavailable, and is read again each minute until it is found" do
      {state, effects} = unsettle(opened(), 1)
      assert answers(effects) == [{1, :unavailable}]
      assert logs(effects) == [{:score_not_written, %{list: @list, reason: :io_failure}}]

      assert {^state, []} = State.tick(state, moment(@minute_ms - 1))
      {state, effects} = State.tick(state, moment(@minute_ms))
      assert effects == [{:run, @list, {:read, destination(1)}}]

      {state, []} = finish(state, {:error, :io_failure}, moment(@minute_ms))
      {state, effects} = State.tick(state, moment(2 * @minute_ms))
      assert effects == [{:run, @list, {:read, destination(1)}}]

      {state, effects} = finish(state, {:ok, file(50, 1).content}, moment(2 * @minute_ms))
      assert answers(effects) == []
      assert logs(effects) == [{:score_accepted, %{list: @list, place: 1}}]
      assert scores(state) == [50]
      assert {_state, []} = State.tick(state, moment(3 * @minute_ms))
    end

    test "is let go once it is missing" do
      {state, _effects} = unsettle(opened(), 1)
      {state, _effects} = State.tick(state, moment(@minute_ms))
      {state, []} = finish(state, {:error, :not_found}, moment(@minute_ms))
      assert {_state, []} = State.tick(state, moment(2 * @minute_ms))
    end

    test "is read at a resend of its id, and found" do
      {state, _effects} = unsettle(opened(), 1)
      {state, :received, effects} = add(state, 1, %{caller: :again, score: 286}, moment(1))
      assert effects == [{:run, @list, {:read, destination(1)}}]

      {_state, effects} = finish(state, {:ok, file(50, 1).content}, moment(1))
      assert [{:again, {:entered, %{place: 1}}}] = answers(effects)
    end

    test "that a resend finds missing is written again" do
      {state, _effects} = unsettle(opened(), 1)
      {state, :received, _effects} = add(state, 1, %{caller: :again})
      {state, effects} = finish(state, {:error, :not_found})
      assert answers(effects) == []
      assert {:write, %{destination: written}} = operation(effects)
      assert written == destination(1)

      {_state, effects} = finish(state, :ok)
      assert [{:again, {:entered, %{place: 1}}}] = answers(effects)
    end

    test "that a resend cannot read is unavailable, and waits a minute from then" do
      {state, _effects} = unsettle(opened(), 1)
      {state, :received, _effects} = add(state, 1, %{caller: :again}, moment(1_000))
      {state, effects} = finish(state, {:error, :io_failure}, moment(1_000))

      assert effects == [
               {:answer, :again, %{list: @list, entry_id: id(1), outcome: :unavailable}}
             ]

      assert {_state, []} = State.tick(state, moment(@minute_ms))
      assert {_state, [_read]} = State.tick(state, moment(@minute_ms + 1_000))
    end

    test "found past the ten is deleted" do
      {state, _effects} = unsettle(opened(ten_files()), 11)

      state =
        for number <- 12..21, reduce: state do
          state -> accept(state, number, 100)
        end

      {state, :received, _effects} = add(state, 11)
      {_state, effects} = finish(state, {:ok, file(50, 11).content})
      assert answers(effects) == [{11, :not_entered}]
      assert {:delete, %{destination: deleted}} = operation(effects)
      assert deleted == destination(11)
    end

    test "keeps its number, so it goes before an equal score accepted later" do
      {state, _effects} = unsettle(opened(), 1)
      state = accept(state, 2, 50)
      {state, _effects} = State.tick(state, moment(@minute_ms))
      {state, _effects} = finish(state, {:ok, file(50, 1, "CAT").content}, moment(@minute_ms))

      assert {:open, [%{initials: "CAT"}, %{initials: "BEE"}]} = rows(state)
      assert next_number(state, 3) == 3
    end

    test "that is the twentieth closes the list to new scores until one settles" do
      state =
        for number <- 1..20, reduce: opened([file(60, 100)]) do
          state ->
            {state, _effects} = unsettle(state, number)
            state
        end

      now = moment(@minute_ms - 1)
      {state, :received, effects} = add(state, 21, %{}, now)
      assert answers(effects) == [{21, :unavailable}]

      assert logs(effects) == [
               {:score_not_written, %{list: @list, reason: :loose_file_count_exceeded}}
             ]

      assert {_state, :received, effects} = add(state, 100, %{}, now)
      assert [{100, {:entered, _entered}}] = answers(effects)

      {state, :received, effects} = add(state, 5, %{}, now)
      assert operation(effects) == {:read, destination(5)}
      {state, effects} = finish(state, {:ok, file(50, 5).content}, now)
      assert [{5, {:entered, _entered}}] = answers(effects)

      {_state, :received, effects} = add(state, 21, %{}, now)
      assert {:write, _file} = operation(effects)
    end
  end

  describe "a failed delete" do
    test "is logged once, leaves the list right, and is tried again each minute" do
      {state, effects} = undeleted()
      assert effects == [{:log, :file_not_deleted, %{list: @list, reason: :io_failure}}]
      assert scores(state) == [50 | Enum.to_list(20..12//-1)]

      assert {^state, []} = State.tick(state, moment(@minute_ms - 1))
      {state, effects} = State.tick(state, moment(@minute_ms))
      assert {:delete, %{destination: deleted}} = operation(effects)
      assert deleted == destination(10)

      {state, []} = finish(state, {:error, :io_failure}, moment(@minute_ms))
      {state, [_delete]} = State.tick(state, moment(2 * @minute_ms))
      {state, []} = finish(state, {:error, :not_found}, moment(2 * @minute_ms))
      assert {_state, []} = State.tick(state, moment(3 * @minute_ms))
    end

    test "is not tried again for an id that enters once more" do
      {state, _effects} = undeleted()
      state = accept(state, 10, 90)
      assert [90 | _rest] = scores(state)

      assert {_state, []} = State.tick(state, moment(@minute_ms))
    end

    test "that is the twentieth closes the list to new scores until one succeeds" do
      {state, effects} =
        for _delete <- 1..20, reduce: start(for number <- 1..30, do: file(number, number)) do
          {state, effects} ->
            assert {:delete, _request} = operation(effects)
            finish(state, {:error, :permission_denied})
        end

      assert operation(effects) == :none
      {state, :received, effects} = add(state, 31)
      assert answers(effects) == [{31, :unavailable}]

      {state, _effects} = State.tick(state, moment(@minute_ms))
      {state, effects} = finish(state, :ok, moment(@minute_ms))
      assert {:delete, _request} = operation(effects)
      {state, :received, []} = add(state, 31, %{}, moment(@minute_ms))
      {_state, effects} = finish(state, {:error, :io_failure}, moment(@minute_ms))
      assert {:write, _file} = operation(effects)
    end
  end

  describe "the files of a list" do
    test "stay at most 100, counting those it cannot use" do
      left_out = for number <- 1..99, do: %{file(1, number) | content: "not JSON"}
      state = accept(opened(left_out), 100, 50)
      {_state, :received, effects} = add(state, 101)

      assert answers(effects) == [{101, :unavailable}]
      assert logs(effects) == [{:score_not_written, %{list: @list, reason: :file_count_exceeded}}]
    end

    test "end at the highest number, which every file read back keeps to" do
      stored = Entry.file(@list, %{new_entry(1, @date) | number: Entry.number_max()})
      {_state, :received, effects} = add(opened([stored]), 2)

      assert answers(effects) == [{2, :unavailable}]
      assert logs(effects) == [{:score_not_written, %{list: @list, reason: :number_exceeded}}]
    end
  end

  describe "the order of a list's work" do
    test "puts a score that waits before the reads and deletes that are due" do
      {state, _effects} = unsettle(opened(), 1)
      {state, :received, _effects} = add(state, 2)
      {state, :received, []} = add(state, 3)
      {state, effects} = finish(state, :ok, moment(@minute_ms))
      assert {:write, %{destination: written}} = operation(effects)
      assert written == destination(3)

      {_state, effects} = finish(state, :ok, moment(@minute_ms))
      assert operation(effects) == {:read, destination(1)}
    end

    test "is one operation at a time" do
      {state, _effects} = unsettle(opened(), 1)
      {state, :received, _effects} = add(state, 2)
      assert {^state, []} = State.tick(state, moment(@minute_ms))
    end
  end

  describe "a call no caller may make" do
    # Each breaks an assertion with initials and an id at hand.
    for {name, call} <- [
          {"a malformed id", quote(do: &add(&1, 1, %{entry_id: "ID-OF-ADA"}))},
          {"an unknown list", quote(do: &add(&1, 1, %{list: "chess", initials: "ADA"}))},
          {"a result with no work", quote(do: &finish(&1, {:ok, "ADA"}))},
          {"a result of another operation",
           quote do
             fn state ->
               {state, :received, _effects} = add(state, 1, %{initials: "ADA"})
               finish(state, {:ok, "ADA"})
             end
           end},
          {"a jitter past 1",
           quote(do: &add(&1, 1, %{initials: "ADA"}, moment(0, %{jitter: 1.5})))}
        ] do
      test "raises for #{name} and names neither initials nor id" do
        error = assert_raise AssertionError, fn -> unquote(call).(opened()) end

        for value <- ["ADA", id(1)], do: refute(error.message =~ value)
      end
    end
  end
end
