defmodule Gobusgo.Gtfs.FeedProgress do
  @moduledoc """
  Holds what has become of each feed, a `Gobusgo.Gtfs.FeedProgress.State` by
  feed identifier, for as long as the node runs, and when it started. A
  restart begins with nothing known, as the views begin empty.

  What each value means is said at `t:Gobusgo.Gtfs.FeedProgress.State.t/0`.
  """

  use Agent

  alias Gobusgo.RequestId
  alias Gobusgo.Gtfs.FeedProgress.State
  alias Gobusgo.Gtfs.RawFeed

  @type publication :: %{
          route_ids: [String.t()],
          views_fetched_at: DateTime.t(),
          processed: State.processed()
        }

  @doc "Starts the process, registered as `options[:name]`."
  @spec start_link(Keyword.t()) :: Agent.on_start()
  def start_link(options) when is_list(options) do
    options = Keyword.validate!(options, [:name])
    Agent.start_link(&new/0, name: Keyword.fetch!(options, :name))
  end

  defp new, do: %{started_ms: System.monotonic_time(:millisecond), states: %{}}

  @doc "The monotonic time in milliseconds at which the process started."
  @spec started_ms(Agent.agent()) :: integer()
  def started_ms(server), do: Agent.get(server, & &1.started_ms)

  @doc "What has become of the feed `feed_id`."
  @spec state(Agent.agent(), String.t()) :: State.t()
  def state(server, feed_id) when is_binary(feed_id) do
    Agent.get(server, &Map.get_lazy(&1.states, feed_id, fn -> State.new() end))
  end

  @doc "Notes that the feed was attempted, however that ended."
  @spec note_attempted(Agent.agent(), String.t()) :: :ok
  def note_attempted(server, feed_id), do: put(server, feed_id, %{attempted?: true})

  @doc "Notes that the feed was asked for at `asked_at`."
  @spec note_asked(Agent.agent(), String.t(), DateTime.t()) :: :ok
  def note_asked(server, feed_id, %DateTime{} = asked_at) do
    put(server, feed_id, %{asked_at: asked_at})
  end

  @doc "Notes how many requests in a row left the feed without a stored copy."
  @spec note_unanswered(Agent.agent(), String.t(), non_neg_integer()) :: :ok
  def note_unanswered(server, feed_id, count) when is_integer(count) and count >= 0 do
    put(server, feed_id, %{unanswered_count: count})
  end

  @doc """
  Notes a publication that is about to begin: the routes and the fetch time
  it publishes, and the processing it is part of. The routes take the place
  of those noted before, which `Gobusgo.Gtfs.FeedRecords` counts among them.
  """
  @spec note_publication(Agent.agent(), String.t(), publication()) :: :ok
  def note_publication(server, feed_id, %{processed: %{outcome: :publish_failed}} = publication) do
    put(server, feed_id, Map.take(publication, [:route_ids, :views_fetched_at, :processed]))
  end

  @doc "Notes how the processing of a copy of the feed ended."
  @spec note_processed(Agent.agent(), String.t(), State.processed()) :: :ok
  def note_processed(server, feed_id, %{outcome: _outcome} = processed) do
    put(server, feed_id, %{processed: processed})
  end

  @doc "Notes the copy whose every record reached the views."
  @spec note_accepted(Agent.agent(), String.t(), RawFeed.copy()) :: :ok
  def note_accepted(server, feed_id, %{request_id: _request_id} = copy) do
    put(server, feed_id, %{accepted: copy})
  end

  @doc "Notes the older copy the views were seen to hold, or `nil` where they hold the newest."
  @spec note_older_in_use(Agent.agent(), String.t(), RequestId.t() | nil) :: :ok
  def note_older_in_use(server, feed_id, request_id) do
    put(server, feed_id, %{older_in_use: request_id})
  end

  defp put(server, feed_id, changes) when is_binary(feed_id) do
    Agent.update(server, fn %{states: states} = held ->
      state = Map.get_lazy(states, feed_id, &State.new/0)
      %{held | states: Map.put(states, feed_id, Map.merge(state, changes))}
    end)
  end
end
