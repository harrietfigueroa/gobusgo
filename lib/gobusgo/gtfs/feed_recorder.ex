defmodule Gobusgo.Gtfs.FeedRecorder do
  @moduledoc """
  Asks for one feed and keeps a whole copy of it stored. This module
  orchestrates; the request is made by `Gobusgo.Gtfs.Client`, the stored form
  is that of `Gobusgo.Gtfs.RawFeed`, and `Gobusgo.Gtfs.StoredFeeds` reads and
  writes it.

  The feed is asked for on the condition that it has changed since the newest
  whole copy stored. A copy fetched from another address than the feed's
  gives no condition, since its validators are that address's own.

  A feed no copy is stored of has its request noted in the store before it is
  made, which `Gobusgo.Gtfs.StoredFeeds.unanswered_requests/2` reads back. A
  store that takes no note would take no copy, so the feed is not asked for
  then.

  ## Results

  `{:ok, recorded}` has the feed's current copy in `:copy` and its archive in
  `:content`, and in `:kind`:

    * `:fetched`: the feed changed, or no copy was held, and it is stored.
    * `:unchanged`: the copy held is still the feed's. `:carry` says what
      became of the day's own copy: `:not_needed` where the copy already
      stood in the day's partition, `:stored` where it was stored there
      again, so the retention deletes no only copy, and `{:failed, reason}`
      where that write failed, which the next call tries again.

  `{:error, %{cause: cause}}` stored no new copy: `{:fetch, failure}` is a
  `t:Gobusgo.Gtfs.Client.failure/0`, and `{:write, reason}` a
  `t:Gobusgo.Writer.error_reason/0` of a feed that was fetched, or of the
  note of its request. A storage that reports a failure after it took the
  write can still hold the copy, which the next call then returns as
  `:unchanged`.

  Both have `:faults`, the stored copies passed over as unreadable.

  A call logs nothing: every outcome returns to the caller.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Gtfs.Client
  alias Gobusgo.Gtfs.Feeds
  alias Gobusgo.Gtfs.RawFeed
  alias Gobusgo.Gtfs.StoredFeeds
  alias Gobusgo.RequestId
  alias Gobusgo.Writer

  @type carry :: :not_needed | :stored | {:failed, Writer.error_reason()}

  @type recorded :: %{
          optional(:carry) => carry(),
          kind: :fetched | :unchanged,
          copy: RawFeed.copy(),
          content: binary(),
          faults: [StoredFeeds.fault()]
        }

  @type error :: %{
          cause: {:fetch, Client.failure()} | {:write, Writer.error_reason()},
          faults: [StoredFeeds.fault()]
        }

  @doc """
  Asks for `feed` and stores what is new.

  Options:

    * `:fetch_options`: options of `Gobusgo.Gtfs.Client.fetch/2` but
      `:validators`.
    * `:read_options` and `:write_options`: options of `Gobusgo.Reader` and
      of `Gobusgo.Writer.write/2`.
    * `:request_id`: the UUID version 7 naming this fetch, by default a new
      one.
    * `:now`: the UTC time of the call, on whose date the search for the held
      copy starts, by default the current one.
  """
  @spec record(Feeds.feed(), Keyword.t()) :: {:ok, recorded()} | {:error, error()}
  def record(%{id: feed_id} = feed, options) when is_list(options) do
    options =
      Keyword.validate!(options, [
        :request_id,
        :now,
        fetch_options: [],
        read_options: [],
        write_options: []
      ])

    request_id = Keyword.get_lazy(options, :request_id, &RequestId.generate/0)
    now = Keyword.get_lazy(options, :now, &DateTime.utc_now/0)
    Assert.condition(RequestId.valid?(request_id), "request_id must be a UUID version 7")
    fetch_options = Keyword.fetch!(options, :fetch_options)

    Assert.condition(
      not Keyword.has_key?(fetch_options, :validators),
      "the validators are the held copy's"
    )

    %{held: held, faults: faults} =
      StoredFeeds.newest(feed_id,
        today: DateTime.to_date(now),
        read_options: Keyword.fetch!(options, :read_options)
      )

    fetch_options = fetch_options ++ validators_option(held, feed)
    write_options = Keyword.fetch!(options, :write_options)
    request = %{feed_id: feed_id, request_id: request_id, asked_at: now}

    with :ok <- note_request(held, request, write_options),
         {:ok, answer} <- fetch(feed, fetch_options),
         {:ok, recorded} <- store(answer, held, request, write_options) do
      {:ok, Map.put(recorded, :faults, faults)}
    else
      {:error, cause} -> {:error, %{cause: cause, faults: faults}}
    end
  end

  defp note_request(nil, request, write_options) do
    with {:error, reason} <- StoredFeeds.note_request(request, write_options),
         do: {:error, {:write, reason}}
  end

  defp note_request(_held, _request, _write_options), do: :ok

  defp fetch(feed, fetch_options) do
    with {:error, failure} <- Client.fetch(feed, fetch_options), do: {:error, {:fetch, failure}}
  end

  defp store(%{kind: :fetched} = fetched, _held, request, write_options) do
    %{feed_id: feed_id, request_id: request_id} = request
    copy = RawFeed.build(%{feed_id: feed_id, fetched: fetched, request_id: request_id})

    case StoredFeeds.store(%{copy: copy, content: fetched.body}, write_options) do
      :ok -> {:ok, %{kind: :fetched, copy: copy, content: fetched.body}}
      {:error, reason} -> {:error, {:write, reason}}
    end
  end

  defp store(%{kind: :not_modified, checked_at: checked_at}, held, _request, write_options) do
    {carry, copy} = carry(held, DateTime.to_date(checked_at), write_options)
    {:ok, %{kind: :unchanged, copy: copy, content: held.content, carry: carry}}
  end

  defp validators_option(%{copy: %{url: url} = copy}, %{url: url}) do
    [validators: Map.take(copy, [:etag, :last_modified])]
  end

  defp validators_option(_none_from_the_address, _feed), do: []

  defp carry(%{copy: copy} = held, date, write_options) do
    if Date.after?(date, copy.stored_on) do
      case StoredFeeds.store_again(held, date, write_options) do
        {:ok, carried} -> {:stored, carried}
        {:error, reason} -> {{:failed, reason}, copy}
      end
    else
      {:not_needed, copy}
    end
  end
end
