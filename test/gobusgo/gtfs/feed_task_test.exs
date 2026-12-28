defmodule Gobusgo.Gtfs.FeedTaskTest do
  # Verifies how each way a function can end comes back to the caller, and
  # that what it was working on reaches neither the error nor the log.
  use ExUnit.Case, async: true

  import ExUnit.CaptureLog

  alias Gobusgo.Gtfs.FeedTask

  @text "OAK ST"

  setup do
    supervisor = start_supervised!(Task.Supervisor)
    %{limits: %{task_supervisor: supervisor, deadline_ms: 5_000, heap_bytes_max: :none}}
  end

  test "a function that returns gives its result", %{limits: limits} do
    assert FeedTask.run(fn -> {:read, 3} end, limits) == {:ok, {:read, 3}}
  end

  test "a function past its deadline is ended", %{limits: limits} do
    caller = self()

    stall = fn ->
      send(caller, {:started, self()})
      Process.sleep(:infinity)
    end

    assert FeedTask.run(stall, %{limits | deadline_ms: 50}) == {:error, :deadline_exceeded}
    assert_received {:started, pid}
    refute Process.alive?(pid)
  end

  test "a heap past its cap is killed", %{limits: limits} do
    build = fn -> 1..1_000_000 |> Enum.to_list() |> length() end
    assert FeedTask.run(build, limits) == {:ok, 1_000_000}
    assert FeedTask.run(build, %{limits | heap_bytes_max: 1_000_000}) == {:error, :killed}
  end

  test "the binaries a process refers to count towards its cap", %{limits: limits} do
    join = fn ->
      1..200 |> Enum.map(fn _index -> :binary.copy("a", 100_000) end) |> Enum.map(&byte_size/1)
    end

    assert FeedTask.run(join, %{limits | heap_bytes_max: 1_000_000}) == {:error, :killed}
  end

  for {name, fun, message} <- [
        {"raises", quote(do: fn -> raise @text end), "RuntimeError"},
        {"exits", quote(do: fn -> exit(@text) end), ":exit"},
        {"throws", quote(do: fn -> throw(@text) end), ":throw"}
      ] do
    test "a function that #{name} is named without its value", %{limits: limits} do
      log =
        capture_log(fn ->
          assert {:error, {:crashed, err}} = FeedTask.run(unquote(fun), limits)
          assert err.message == unquote(message)
          refute inspect(err) =~ @text
        end)

      refute log =~ @text
    end
  end
end
