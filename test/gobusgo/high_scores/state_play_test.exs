defmodule Gobusgo.HighScores.StatePlayTest do
  # Plays the lists at random from written seeds, against a storage that loses
  # answers, refuses writes, and fails reads and deletes, with restarts from
  # its files at any moment. After every step each list is compared with a
  # plain model: the ten best of every entry the storage has shown the server.
  use ExUnit.Case, async: true

  alias Gobusgo.HighScores.Entry
  alias Gobusgo.HighScores.Initials
  alias Gobusgo.HighScores.State

  @lists ["train-snake", "solitaire"]
  @seeds 1..100
  @step_count 400
  @drain_step_count_max 2_000

  # Ten kept, twenty loose, and what a restart in the middle of a write adds.
  @file_count_max 35

  # So few scores that many are equal.
  @scores 30..60

  test "no accepted score is lost, none is listed twice, and a restart gives the same lists" do
    counts =
      for seed <- @seeds, reduce: %{} do
        counts ->
          :rand.seed(:exsss, {seed, seed, seed})
          play = Enum.reduce(1..@step_count, start(seed), fn _step, play -> step(play) end)
          Map.merge(counts, drain(play).counts, fn _event, left, right -> left + right end)
      end

    # The play is worth something only where each of these came about often.
    for event <- [
          :entered,
          :not_entered,
          :refused,
          :busy,
          :unavailable,
          :restart,
          :restart_same,
          :restart_more,
          :write_lost,
          :write_met_itself,
          :delete_failed,
          :read_failed,
          :list_not_read,
          :found_late
        ] do
      assert Map.get(counts, event, 0) >= 50, "#{event} came about #{counts[event]} times"
    end
  end

  defp start(seed) do
    boot(%{
      seed: seed,
      now_ms: 0,
      caller_next: 1,
      storage: %{},
      known: Map.new(@lists, &{&1, %{}}),
      sent: Map.new(@lists, &{&1, []}),
      counts: %{}
    })
  end

  # A server started on the storage as it is.
  defp boot(play) do
    play
    |> Map.merge(%{state: State.new(play.now_ms), operations: %{}, open_answers: %{}})
    |> tick()
  end

  defp step(play) do
    play = %{play | now_ms: play.now_ms + :rand.uniform(8_000)}

    case :rand.uniform(100) do
      roll when roll <= 30 -> add_new(play)
      roll when roll <= 45 -> add_again(play)
      roll when roll <= 88 -> run_operation(play, :faulty)
      roll when roll <= 98 -> tick(play)
      _roll -> restart(play)
    end
  end

  defp moment(play) do
    %{now_ms: play.now_ms, date: ~D[2026-12-30], jitter: :rand.uniform()}
  end

  defp tick(play) do
    {state, effects} = State.tick(play.state, moment(play))
    apply_effects(%{play | state: state}, effects)
  end

  defp add_new(play) do
    submission = %{
      list: Enum.random(@lists),
      entry_id: Base.encode16(:rand.bytes(16), case: :lower),
      score: if(:rand.uniform(20) == 1, do: 0, else: Enum.random(@scores)),
      initials: initials(play.caller_next)
    }

    play |> update_in([:sent, submission.list], &[submission | &1]) |> add(submission)
  end

  # A score sent before, one time in four with another score.
  defp add_again(play) do
    case play.sent[Enum.random(@lists)] do
      [] ->
        play

      sent ->
        submission = sent |> Enum.take(12) |> Enum.random()
        changed = %{submission | score: Enum.random(@scores)}
        add(play, if(:rand.uniform(4) == 1, do: changed, else: submission))
    end
  end

  defp add(%{caller_next: caller} = play, submission) do
    play = %{play | caller_next: caller + 1}
    call = Map.put(submission, :caller, caller)
    {state, reply, effects} = State.add(play.state, %{submission: call, moment: moment(play)})
    play = %{play | state: state}

    case reply do
      :received -> play |> put_in([:open_answers, caller], submission) |> apply_effects(effects)
      refusal when effects == [] -> count(play, refusal)
    end
  end

  # Three letters no other score of the play has.
  defp initials(number) do
    initials = for power <- [676, 26, 1], into: "", do: <<rem(div(number, power), 26) + ?A>>
    if Initials.acceptable?(initials), do: initials, else: "QQQ"
  end

  defp apply_effects(play, effects) do
    play = Enum.reduce(effects, play, &apply_effect(&2, &1))
    Enum.each(@lists, &assert_list(play, &1))
    play
  end

  defp apply_effect(play, {:run, list, operation}) when list in @lists do
    refute is_map_key(play.operations, list), where(play, "two operations at once")

    with {:delete, %{destination: destination}} <- operation do
      best = for entry <- best(play, list), do: Entry.destination(list, entry.id)
      refute destination in best, where(play, "a file of the ten is deleted")
    end

    put_in(play.operations[list], operation)
  end

  defp apply_effect(play, {:run, list, {:discover, _request}}) do
    page = %{destinations: [], cursor: nil}
    finished = %{list: list, result: {:ok, page}, moment: moment(play)}
    {state, _effects} = State.finished(play.state, finished)
    %{play | state: state}
  end

  defp apply_effect(play, {:publish, list, rows}) do
    assert State.rows(play.state)[list] == {:open, rows}, where(play, "other rows published")
    play
  end

  defp apply_effect(play, {:answer, caller, %{list: list, entry_id: id, outcome: outcome}}) do
    {submission, open_answers} = Map.pop!(play.open_answers, caller)
    assert %{list: ^list, entry_id: ^id} = submission
    assert_outcome(play, submission, outcome)
    kind = if is_tuple(outcome), do: elem(outcome, 0), else: outcome
    count(%{play | open_answers: open_answers}, kind)
  end

  defp apply_effect(play, {:log, _event, _metadata}), do: play

  defp assert_outcome(play, %{list: list, entry_id: id}, {:entered, answer}) do
    best = best(play, list)
    index = Enum.find_index(best, &(&1.id == id))
    assert index, where(play, "a score entered that is not of the ten")
    stored = Enum.at(best, index)

    assert answer == %{
             place: index + 1,
             initials: stored.initials,
             score: stored.score,
             rows: rows(best)
           }
  end

  defp assert_outcome(play, %{list: list, entry_id: id, score: score}, :not_entered) do
    best = best(play, list)
    refute Enum.any?(best, &(&1.id == id)), where(play, "a score of the ten did not enter")
    assert length(best) == 10, where(play, "a list with room took no score")
    tenth = List.last(best).score
    past_tenth = if list == "solitaire", do: score >= tenth, else: score <= tenth

    assert past_tenth or is_map_key(play.known[list], id),
           where(play, "a better score was kept out")
  end

  defp assert_outcome(play, %{score: score}, {:refused, :impossible}) do
    assert score == 0, where(play, "a possible score was refused")
  end

  defp assert_outcome(_play, _submission, outcome) when outcome in [:busy, :unavailable], do: :ok

  defp assert_list(play, list) do
    file_count = Enum.count(play.storage, &in_list?(&1, list))
    assert file_count <= @file_count_max, where(play, "#{file_count} files")

    case State.rows(play.state)[list] do
      {:open, rows} -> assert rows == rows(best(play, list)), where(play, "another list")
      :unavailable -> :ok
    end
  end

  # The model: the ten best entries the storage has shown, by its own order.
  defp best(play, list), do: ten_best(Map.values(play.known[list]), list)

  defp ten_best(entries, list) do
    entries
    |> Enum.sort_by(fn entry ->
      {if(list == "solitaire", do: entry.score, else: -entry.score), entry.number, entry.id}
    end)
    |> Enum.take(10)
  end

  defp rows(entries), do: Enum.map(entries, &Map.take(&1, [:initials, :score]))

  defp in_list?({destination, _content}, list) do
    String.starts_with?(destination, "high-scores/#{list}/")
  end

  defp stored(play, list) do
    for {destination, content} = file <- play.storage, in_list?(file, list), into: %{} do
      {:ok, entry} = Entry.parse(list, %{destination: destination, content: content})
      {entry.id, entry}
    end
  end

  defp run_operation(%{operations: operations} = play, _faults) when operations == %{}, do: play

  defp run_operation(play, faults) do
    {list, operation} = Enum.random(play.operations)
    {play, result} = perform(play, {list, operation}, faults)
    play = learn(play, list, operation, result)
    finished = %{list: list, result: result, moment: moment(play)}
    {state, effects} = State.finished(play.state, finished)
    apply_effects(%{play | state: state, operations: Map.delete(play.operations, list)}, effects)
  end

  # What the server has been shown by the result of an operation.
  defp learn(play, list, {:write, file}, :ok), do: learn_file(play, list, file)

  defp learn(play, list, {:read, destination}, {:ok, content}) do
    file = %{destination: destination, content: content}
    play |> learn_file(list, file) |> count(:found_late)
  end

  defp learn(play, list, {:read_each, _destinations}, results) when is_list(results) do
    case Enum.any?(results, &match?({_destination, {:error, _reason}}, &1)) do
      true -> count(play, :list_not_read)
      false -> play |> check_restart(list) |> put_in([:known, list], stored(play, list))
    end
  end

  defp learn(play, _list, {:read_each, _destinations}, _failure), do: count(play, :list_not_read)
  defp learn(play, _list, _operation, _result), do: play

  defp learn_file(play, list, file) do
    {:ok, entry} = Entry.parse(list, file)
    put_in(play.known[list][entry.id], entry)
  end

  # The ten a server shows from the files are the ten the last one showed, but
  # for a file the last one could not know was stored.
  defp check_restart(play, list) do
    before = play.known[list]
    stored = stored(play, list)
    after_restart = ten_best(Map.values(stored), list)
    all = ten_best(Map.values(Map.merge(before, stored)), list)
    assert after_restart == all, where(play, "a restart lost an accepted score")

    same = after_restart == ten_best(Map.values(before), list)
    unknown = Map.keys(stored) -- Map.keys(before)
    assert same or unknown != [], where(play, "a restart changed a list")
    count(play, if(same, do: :restart_same, else: :restart_more))
  end

  defp perform(play, {_list, {:write, file}}, faults) do
    stored = put_in(play.storage[file.destination], file.content)

    case {is_map_key(play.storage, file.destination), fault(faults)} do
      {_exists, 1} -> {play, {:error, :io_failure}}
      {_exists, 2} -> {play, {:error, :permission_denied}}
      {true, _fault} -> {play, {:error, :already_exists}}
      {false, 3} -> {count(stored, :write_lost), {:error, :io_failure}}
      {false, 4} -> {count(stored, :write_met_itself), {:error, :already_exists}}
      {false, _fault} -> {stored, :ok}
    end
  end

  defp perform(play, {_list, {:read, destination}}, faults) do
    case fault(faults) do
      fault when fault in 1..4 -> {count(play, :read_failed), {:error, :io_failure}}
      _fault -> {play, fetch(play, destination)}
    end
  end

  defp perform(play, {_list, {:delete, %{destination: destination}}}, faults) do
    deleted = %{play | storage: Map.delete(play.storage, destination)}

    case {is_map_key(play.storage, destination), fault(faults)} do
      {_exists, fault} when fault in 1..3 -> {count(play, :delete_failed), {:error, :io_failure}}
      {true, 4} -> {count(deleted, :delete_failed), {:error, :io_failure}}
      {true, _fault} -> {deleted, :ok}
      {false, _fault} -> {play, {:error, :not_found}}
    end
  end

  defp perform(play, {list, {:discover, %{limit: limit}}}, faults) do
    destinations = for file <- Enum.sort(play.storage), in_list?(file, list), do: elem(file, 0)
    assert length(destinations) <= limit

    case fault(faults) do
      1 -> {play, {:error, :io_failure}}
      _fault -> {play, {:ok, %{destinations: destinations, cursor: nil}}}
    end
  end

  defp perform(play, {_list, {:read_each, destinations}}, faults) do
    results = for destination <- destinations, do: {destination, fetch(play, destination)}

    case fault(faults) do
      1 -> {play, {:error, :io_failure}}
      2 -> {play, List.replace_at(results, 0, {hd(destinations), {:error, :io_failure}})}
      _fault -> {play, results}
    end
  end

  defp fetch(play, destination) do
    case play.storage do
      %{^destination => content} -> {:ok, content}
      %{} -> {:error, :not_found}
    end
  end

  defp fault(:none), do: 0
  defp fault(:faulty), do: :rand.uniform(10)

  # Stops the server at any moment. A write or a delete in flight reaches the
  # storage or does not, and nobody hears of it.
  defp restart(play) do
    play =
      Enum.reduce(play.operations, play, fn {list, operation}, play ->
        {play, _result} = perform(play, {list, operation}, :faulty)
        play
      end)

    play |> count(:restart) |> boot()
  end

  # Runs on with a storage that works until nothing is left to do. Then every
  # score has its answer and the storage holds the files of the ten alone.
  defp drain(play), do: drain(play, @drain_step_count_max)

  defp drain(play, step_count) do
    assert step_count > 0, where(play, "work without an end")
    play = tick(%{play | now_ms: play.now_ms + 60_000})

    case play.operations do
      operations when operations == %{} ->
        assert play.open_answers == %{}, where(play, "a score without an answer")

        for list <- @lists do
          files = play |> stored(list) |> Map.keys() |> Enum.sort()
          ten = for(entry <- best(play, list), do: entry.id) |> Enum.sort()
          assert files == ten, where(play, "files that are not the ten")
        end

        play

      _operations ->
        play |> run_operation(:none) |> drain(step_count - 1)
    end
  end

  defp count(play, event),
    do: update_in(play.counts, &Map.update(&1, event, 1, fn n -> n + 1 end))

  defp where(play, what), do: "seed #{play.seed}, at #{play.now_ms} ms: #{what}"
end
