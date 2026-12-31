defmodule Gobusgo.Test.LogEvents do
  @moduledoc """
  Hands a test each log event as `:logger` gives it to a handler, before any
  formatter leaves a part of it out, as the message `{:log_event, event}`.

  `attach/0` takes the events of the application's own handler. `attach_raw/0`
  also takes the crash and supervisor reports the application's Logger drops,
  each untranslated, by taking Logger's translator away until the test ends,
  so its test is never one that runs beside others.
  """

  import ExUnit.Callbacks, only: [on_exit: 1]

  @translator :logger_translator

  @doc "Sends the calling test every event from now until it ends."
  @spec attach() :: :ok
  def attach do
    id = :"log_events_#{System.unique_integer([:positive])}"
    :ok = :logger.add_handler(id, __MODULE__, %{config: %{test: self()}})
    on_exit(fn -> :logger.remove_handler(id) end)
  end

  @doc "Does as `attach/0`, with the crash and supervisor reports and none translated."
  @spec attach_raw() :: :ok
  def attach_raw do
    {@translator, filter} = List.keyfind(:logger.get_primary_config().filters, @translator, 0)
    :ok = :logger.remove_primary_filter(@translator)
    on_exit(fn -> :ok = :logger.add_primary_filter(@translator, filter) end)
    attach()
  end

  @doc "The events the calling test was sent and has not taken yet, the oldest first."
  @spec take() :: [:logger.log_event()]
  def take do
    receive do
      {:log_event, event} -> [event | take()]
    after
      0 -> []
    end
  end

  @doc false
  def log(event, %{config: %{test: test}}), do: send(test, {:log_event, event})
end
