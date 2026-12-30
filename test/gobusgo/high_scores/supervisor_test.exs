defmodule Gobusgo.HighScores.SupervisorTest do
  # Starts the lists under the running application's own supervisor, as the
  # application does outside of test, and ends their process until their
  # supervisor gives up. It reads the application's children, which every test
  # shares, so it runs apart from them.
  use ExUnit.Case, async: false

  import Phoenix.ConnTest

  alias Gobusgo.HighScores
  alias Gobusgo.HighScores.Lists
  alias Gobusgo.Test.HighScoreStore, as: Store

  @endpoint GobusgoWeb.Endpoint
  @moduletag :tmp_dir
  @moduletag capture_log: true

  setup %{tmp_dir: tmp_dir} do
    options = tmp_dir |> Store.local() |> Store.options()

    {:ok, supervisor} =
      Supervisor.start_child(Gobusgo.Supervisor, {HighScores.Supervisor, options})

    on_exit(fn -> Supervisor.terminate_child(Gobusgo.Supervisor, HighScores.Supervisor) end)
    Store.await_open(options[:name])
    %{lists: options[:name], supervisor: supervisor}
  end

  defp children do
    for {id, pid, _type, _modules} <- Supervisor.which_children(Gobusgo.Supervisor), do: {id, pid}
  end

  defp end_process(lists, supervisor) do
    case Process.whereis(lists) do
      nil -> :ok
      server -> Process.exit(server, :kill)
    end

    not Process.alive?(supervisor)
  end

  test "a supervisor that gives up ends the high scores and nothing else",
       %{lists: lists, supervisor: supervisor} do
    others = List.keydelete(children(), HighScores.Supervisor, 0)
    assert {HighScores.Supervisor, supervisor} in children()

    assert Store.await(fn -> end_process(lists, supervisor) end)

    assert Store.await(fn -> children() == others end)
    assert json_response(get(build_conn(), "/health"), 200)
    assert HighScores.rows(lists) == Map.new(Lists.names(), &{&1, :unavailable})
    score = %{list: "blackjack", entry_id: Store.id(1), score: 50, initials: "ADA"}
    assert HighScores.add(lists, score) == :unavailable
  end
end
