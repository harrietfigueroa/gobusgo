defmodule Gobusgo.HighScores.Supervisor do
  @restart_count_max 3
  @restart_window_seconds 5

  @moduledoc """
  The supervisor of `Gobusgo.HighScores` and of the tasks that run its
  storage operations. The two start and end together, so no operation goes on
  for a process that has forgotten it.

  It is a `:temporary` child: when the process ends more than
  #{@restart_count_max} times in #{@restart_window_seconds} seconds, this
  supervisor ends and is not started again, and its own supervisor goes on
  without high scores.
  """

  use Supervisor, restart: :temporary

  alias Gobusgo.HighScores

  @doc """
  Starts the lists. `options` are those of `Gobusgo.HighScores.start_link/1`
  without the task supervisor, which is started here under a name of its own.
  """
  @spec start_link(Keyword.t()) :: Supervisor.on_start()
  def start_link(options) when is_list(options), do: Supervisor.start_link(__MODULE__, options)

  @impl Supervisor
  def init(options) do
    task_supervisor = Module.concat(Keyword.fetch!(options, :name), TaskSupervisor)

    children = [
      {Task.Supervisor, name: task_supervisor},
      {HighScores, [task_supervisor: task_supervisor] ++ options}
    ]

    Supervisor.init(children,
      strategy: :one_for_all,
      max_restarts: @restart_count_max,
      max_seconds: @restart_window_seconds
    )
  end
end
