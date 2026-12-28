defmodule Gobusgo.Gtfs.FeedProgress do
  @moduledoc """
  Holds what has become of each feed, a `Gobusgo.Gtfs.FeedProgress.State` by
  feed identifier, for as long as the node runs. A restart begins with
  nothing known, as the views begin empty.
  """

  use Agent

  alias Gobusgo.Gtfs.FeedProgress.State

  @doc "Starts the process, registered as `options[:name]`."
  @spec start_link(Keyword.t()) :: Agent.on_start()
  def start_link(options) when is_list(options) do
    options = Keyword.validate!(options, [:name])
    Agent.start_link(&Map.new/0, name: Keyword.fetch!(options, :name))
  end

  @doc "What has become of the feed `feed_id`."
  @spec state(Agent.agent(), String.t()) :: State.t()
  def state(server, feed_id) when is_binary(feed_id) do
    Agent.get(server, &Map.get_lazy(&1, feed_id, fn -> State.new() end))
  end

  @doc "Notes that the feed was asked for at `asked_at`."
  @spec note_asked(Agent.agent(), String.t(), DateTime.t()) :: :ok
  def note_asked(server, feed_id, %DateTime{} = asked_at) do
    put(server, feed_id, %{asked_at: asked_at})
  end

  @doc """
  Notes the routes a publication is about to publish. They take the place of
  those noted before, which `Gobusgo.Gtfs.FeedRecords` counts among them.
  """
  @spec note_route_ids(Agent.agent(), String.t(), [String.t()]) :: :ok
  def note_route_ids(server, feed_id, route_ids) when is_list(route_ids) do
    put(server, feed_id, %{route_ids: route_ids})
  end

  @doc "Notes how the processing of a copy of the feed ended."
  @spec note_processed(Agent.agent(), String.t(), State.processed()) :: :ok
  def note_processed(server, feed_id, %{outcome: _outcome} = processed) do
    put(server, feed_id, %{processed: processed})
  end

  defp put(server, feed_id, changes) when is_binary(feed_id) do
    Agent.update(server, fn states ->
      state = Map.get_lazy(states, feed_id, &State.new/0)
      Map.put(states, feed_id, Map.merge(state, changes))
    end)
  end
end
