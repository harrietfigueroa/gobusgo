defmodule Gobusgo.Transit.AgencyView do
  @moduledoc """
  The agencies of each feed's latest complete fetch, held in memory for
  readers. This module owns the process and the table; the rules that decide
  which fetch is current and how the feeds are merged live in
  `Gobusgo.Transit.AgencyView.State`.

  A view is a process registered under a name and a table of the same name.
  `apply_records/2` hands it record values, the bytes
  `Gobusgo.Transit.AgencyRecords` builds; `current/1`, `current_fetch/2`, and
  `request_ids/1` read the table and never wait on the process. The table
  holds the merged fetch and each feed's fetch as one entry each, written
  together, so a reader sees a whole fetch or the one before it.

  When the current fetch of at least one feed changes in a call, the view
  announces it once to the processes that called `subscribe/1`, as
  `{:agency_view_switched, view}`, after the table holds the new fetches.

  A value that is not a record is skipped. Each call logs `info` once per
  feed whose current fetch changed, `warning` with the count of skipped
  values, and `warning` when an announcement could not be sent.

  A view starts empty. It holds nothing across a restart.
  """

  use GenServer

  require Logger

  alias Gobusgo.Assert
  alias Gobusgo.Publisher
  alias Gobusgo.Transit.AgencyRecords
  alias Gobusgo.Transit.AgencyView.State

  @call_timeout_ms 5_000
  @current_key :current

  @doc """
  Starts a view registered under `options[:name]` that announces its
  switches on the publish-subscribe server `options[:pubsub]`.
  """
  @spec start_link(name: atom(), pubsub: atom()) :: GenServer.on_start()
  def start_link(options) when is_list(options) do
    options = Keyword.validate!(options, [:name, :pubsub])
    name = Keyword.fetch!(options, :name)
    pubsub = Keyword.fetch!(options, :pubsub)
    Assert.condition(is_atom(name), "name must be an atom, got: #{inspect(name)}")
    Assert.condition(is_atom(pubsub), "pubsub must be an atom, got: #{inspect(pubsub)}")
    GenServer.start_link(__MODULE__, %{name: name, pubsub: pubsub}, name: name)
  end

  @doc """
  Subscribes the calling process to the switches of `view` on `pubsub`, the
  server the view was started with. Each switch arrives as
  `{:agency_view_switched, view}`.
  """
  @spec subscribe(%{view: atom(), pubsub: atom()}) :: :ok
  def subscribe(%{view: view, pubsub: pubsub}) when is_atom(view) and is_atom(pubsub) do
    :ok = Phoenix.PubSub.subscribe(pubsub, topic(view))
  end

  @doc """
  Returns the current fetches of `view` merged into one: the `:request_id`
  and `:fetched_at` of the newest, and the `:agency_ids` in order and
  `:agencies` by identifier of them all. Returns `nil` before a fetch is
  complete and while the view is not running.
  """
  @spec current(atom()) :: State.fetch() | nil
  def current(view) when is_atom(view), do: lookup(view, @current_key)

  @doc """
  Returns the current fetch of the feed `feed_id` in `view`, in the form of
  `current/1`. Returns `nil` before a fetch of the feed is complete and while
  the view is not running.
  """
  @spec current_fetch(atom(), AgencyRecords.feed_id()) :: State.fetch() | nil
  def current_fetch(view, feed_id) when is_atom(view) and is_binary(feed_id) do
    lookup(view, {:feed, feed_id})
  end

  @doc """
  Returns the request identifier of each feed's current fetch, as
  `{feed_id, request_id}` in feed identifier order. The list changes
  whenever what `current/1` returns does. Returns `[]` while the view is not
  running.
  """
  @spec request_ids(atom()) :: [{AgencyRecords.feed_id(), String.t()}]
  def request_ids(view) when is_atom(view) do
    case :ets.whereis(view) do
      :undefined ->
        []

      table ->
        table
        |> :ets.select([{{{:feed, :"$1"}, %{request_id: :"$2"}}, [], [{{:"$1", :"$2"}}]}])
        |> Enum.sort()
    end
  end

  @doc """
  Applies `values`, at most `Gobusgo.Publisher.record_count_max/0` record
  values, to `view` in order, and returns once the table reflects them.
  Exits when the view does not answer within #{@call_timeout_ms} ms.
  """
  @spec apply_records(atom(), [binary()]) :: :ok
  def apply_records(view, values) when is_atom(view) and is_list(values) do
    count = length(values)

    Assert.condition(
      count <= Publisher.record_count_max(),
      "values must hold at most #{Publisher.record_count_max()} records, got: #{count}"
    )

    GenServer.call(view, {:apply_records, values}, @call_timeout_ms)
  end

  @impl GenServer
  def init(%{name: name, pubsub: pubsub}) do
    table = :ets.new(name, [:named_table, :protected, :set, read_concurrency: true])
    {:ok, %{name: name, pubsub: pubsub, table: table, state: State.new()}}
  end

  @impl GenServer
  def handle_call({:apply_records, values}, _from, %{table: table, state: state} = server) do
    {state, %{switched_feed_ids: switched_feed_ids, invalid_count: invalid_count}} =
      Enum.reduce(
        values,
        {state, %{switched_feed_ids: MapSet.new(), invalid_count: 0}},
        &apply_value/2
      )

    if MapSet.size(switched_feed_ids) >= 1 do
      fetches =
        for feed_id <- Enum.sort(switched_feed_ids),
            do: {feed_id, State.current_fetch(state, feed_id)}

      feed_entries = for {feed_id, fetch} <- fetches, do: {{:feed, feed_id}, fetch}
      true = :ets.insert(table, [{@current_key, State.current(state)} | feed_entries])
      Enum.each(fetches, &log_switch/1)
      announce(server)
    end

    if invalid_count >= 1 do
      Logger.warning("Agency view skipped invalid records", invalid_count: invalid_count)
    end

    {:reply, :ok, %{server | state: state}}
  end

  defp lookup(view, key) do
    case :ets.whereis(view) do
      :undefined ->
        nil

      table ->
        case :ets.lookup(table, key) do
          [{^key, fetch}] -> fetch
          [] -> nil
        end
    end
  end

  defp log_switch({feed_id, fetch}) do
    Logger.info("Agency view switched",
      feed_id: feed_id,
      request_id: fetch.request_id,
      fetched_at: DateTime.to_iso8601(fetch.fetched_at, :extended),
      agency_count: length(fetch.agency_ids)
    )
  end

  defp announce(%{name: name, pubsub: pubsub}) do
    case Phoenix.PubSub.broadcast(pubsub, topic(name), {:agency_view_switched, name}) do
      :ok ->
        :ok

      {:error, reason} ->
        Logger.warning("Agency view switch not announced", reason: inspect(reason))
    end
  end

  defp topic(view), do: "agency_view:" <> Atom.to_string(view)

  defp apply_value(value, {state, counts}) do
    case AgencyRecords.decode(value) do
      {:ok, {_kind, %{feed_id: feed_id}} = decoded} ->
        case State.put(state, decoded) do
          {state, :switched} ->
            {state, update_in(counts.switched_feed_ids, &MapSet.put(&1, feed_id))}

          {state, _outcome} ->
            {state, counts}
        end

      {:error, _reason} ->
        {state, %{counts | invalid_count: counts.invalid_count + 1}}
    end
  end
end
