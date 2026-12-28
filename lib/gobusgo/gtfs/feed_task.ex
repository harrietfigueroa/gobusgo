defmodule Gobusgo.Gtfs.FeedTask do
  @moduledoc """
  Runs a function of one feed in a process of its own, under a deadline and a
  heap cap, and returns how it ended.

  What the function raises stays in its process and comes back as a
  `t:Gobusgo.Crash.err/0`, which holds no value the function was working on,
  so no text of a feed reaches a log.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Crash

  @typedoc """
  `heap_bytes_max` caps the process's heap with the shared binaries it refers
  to, and is `:none` for a function without a cap.
  """
  @type limits :: %{
          task_supervisor: Supervisor.supervisor(),
          deadline_ms: pos_integer(),
          heap_bytes_max: pos_integer() | :none
        }

  @typedoc """
    * `:deadline_exceeded` — the function ran past its deadline.
    * `:killed` — the process was killed, which the heap cap does.
    * `{:crashed, err}` — the function raised, exited, or threw.
  """
  @type error :: :deadline_exceeded | :killed | {:crashed, Crash.err()}

  @doc "Calls `fun` under `limits` and returns `{:ok, result}` with what it returned."
  @spec run((-> result), limits()) :: {:ok, result} | {:error, error()} when result: term()
  def run(fun, %{task_supervisor: task_supervisor, deadline_ms: deadline_ms} = limits)
      when is_function(fun, 0) do
    Assert.condition(is_integer(deadline_ms), "deadline_ms must be an integer")
    Assert.condition(deadline_ms > 0, "deadline_ms must be positive, got: #{deadline_ms}")
    heap_cap = heap_cap(limits.heap_bytes_max)

    task =
      Task.Supervisor.async_nolink(task_supervisor, fn ->
        Process.flag(:max_heap_size, heap_cap)
        call(fun)
      end)

    case Task.yield(task, deadline_ms) || Task.shutdown(task, :brutal_kill) do
      {:ok, outcome} -> outcome
      nil -> {:error, :deadline_exceeded}
      {:exit, :killed} -> {:error, :killed}
      {:exit, reason} -> {:error, {:crashed, Crash.err(reason)}}
    end
  end

  defp call(fun) do
    {:ok, fun.()}
  rescue
    exception -> {:error, {:crashed, Crash.err({exception, __STACKTRACE__})}}
  catch
    kind, _value -> {:error, {:crashed, Crash.err(kind)}}
  end

  # A size of zero is no cap.
  defp heap_cap(:none), do: heap_cap_of_words(0)

  defp heap_cap(bytes_max) do
    Assert.condition(is_integer(bytes_max), "heap_bytes_max must be an integer or :none")
    Assert.condition(bytes_max > 0, "heap_bytes_max must be positive, got: #{bytes_max}")
    heap_cap_of_words(div(bytes_max, :erlang.system_info(:wordsize)))
  end

  defp heap_cap_of_words(word_count) do
    %{size: word_count, kill: true, error_logger: false, include_shared_binaries: true}
  end
end
