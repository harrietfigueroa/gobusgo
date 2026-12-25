defmodule Gobusgo.Transit.AgencyView.State do
  @feed_count_max 32
  @held_fetch_count_max 8
  @agency_count_max 1_000

  @moduledoc """
  The rules of the agency view: which fetch of each feed is current, which
  records are held until their fetch is complete, and how the feeds are
  merged into one fetch. Everything here is pure.

  ## Per feed

  A fetch is complete when its manifest and every agency the manifest names
  have been put. A feed switches to a complete fetch in one step, so its
  current fetch always holds exactly the agencies its manifest names, and
  every other feed keeps its own.

  A record is ignored when its fetch is its feed's current one or is older
  than it, so records published again change nothing and an old fetch never
  replaces a newer one of the same feed. A fetch with the same fetch time as
  the current one and another request identifier replaces it.

  At most #{@held_fetch_count_max} incomplete fetches of a feed are held, the
  oldest forgotten first, each with at most #{@agency_count_max} agencies. A
  switch forgets every held fetch of the feed older than its new current one.

  At most #{@feed_count_max} feeds are kept, a feed counting from its first
  record. A record of a feed beyond them is ignored.

  ## Merged

  The merged fetch holds the agencies of every feed's current fetch. Its
  request identifier and fetch time are those of the newest of them, and of
  two with one fetch time, those of the greater request identifier. An agency
  identifier names one agency within an instance; where two feeds name the
  same one all the same, the merged fetch holds the agency of the feed whose
  identifier sorts first, whatever the order of the fetches, and each feed's
  own fetch keeps its own.
  """

  alias Gobusgo.RequestId
  alias Gobusgo.Transit.AgencyRecords

  @type agency :: %{String.t() => term()}

  @type fetch :: %{
          request_id: RequestId.t(),
          fetched_at: DateTime.t(),
          agency_ids: [String.t()],
          agencies: %{String.t() => agency()}
        }

  @type held :: %{
          fetched_at: DateTime.t(),
          agencies: %{String.t() => agency()},
          agency_ids: [String.t()] | nil
        }

  @type feed :: %{current: fetch() | nil, held: %{RequestId.t() => held()}}

  @type t :: %{feeds: %{AgencyRecords.feed_id() => feed()}}

  @type outcome :: :held | :switched | :ignored

  @doc "A view with no feed."
  @spec new() :: t()
  def new, do: %{feeds: %{}}

  @doc "Feeds kept at once."
  @spec feed_count_max() :: pos_integer()
  def feed_count_max, do: @feed_count_max

  @doc "Incomplete fetches of one feed held at once."
  @spec held_fetch_count_max() :: pos_integer()
  def held_fetch_count_max, do: @held_fetch_count_max

  @doc "Every feed's current fetch merged into one, or `nil` before any fetch is complete."
  @spec current(t()) :: fetch() | nil
  def current(%{feeds: feeds}) do
    fetches =
      for {_feed_id, %{current: %{} = fetch}} <- Enum.sort_by(feeds, &elem(&1, 0)), do: fetch

    case fetches do
      [] -> nil
      fetches -> merge(fetches)
    end
  end

  @doc "The current fetch of the feed `feed_id`, or `nil` before one is complete."
  @spec current_fetch(t(), AgencyRecords.feed_id()) :: fetch() | nil
  def current_fetch(%{feeds: feeds}, feed_id) do
    case feeds do
      %{^feed_id => %{current: current}} -> current
      _other -> nil
    end
  end

  @doc "Applies one decoded record and says what became of it."
  @spec put(t(), AgencyRecords.decoded()) :: {t(), outcome()}
  def put(%{feeds: feeds} = state, {_kind, %{feed_id: feed_id}} = decoded) do
    if is_map_key(feeds, feed_id) or map_size(feeds) < @feed_count_max do
      {feed, outcome} =
        feeds |> Map.get(feed_id, %{current: nil, held: %{}}) |> put_record(decoded)

      {%{state | feeds: Map.put(feeds, feed_id, feed)}, outcome}
    else
      {state, :ignored}
    end
  end

  # The fetches come in feed identifier order, so an agency already merged is
  # that of the feed whose identifier sorts first.
  defp merge(fetches) do
    newest =
      Enum.max_by(fetches, &{DateTime.to_unix(&1.fetched_at, :microsecond), &1.request_id})

    agencies =
      Enum.reduce(fetches, %{}, fn fetch, merged -> Map.merge(fetch.agencies, merged) end)

    %{
      request_id: newest.request_id,
      fetched_at: newest.fetched_at,
      agency_ids: agencies |> Map.keys() |> Enum.sort(),
      agencies: agencies
    }
  end

  defp put_record(%{current: current, held: held} = feed, {kind, record}) do
    %{request_id: request_id} = record

    fetch =
      Map.get(held, request_id, %{fetched_at: record.fetched_at, agencies: %{}, agency_ids: nil})

    if accepted?(current, fetch, record) do
      case hold(fetch, kind, record) do
        {:ok, fetch} -> settle(feed, request_id, fetch)
        :full -> {feed, :ignored}
      end
    else
      {feed, :ignored}
    end
  end

  defp accepted?(current, fetch, record) do
    if DateTime.compare(record.fetched_at, fetch.fetched_at) == :eq do
      not superseded?(current, record)
    else
      false
    end
  end

  defp superseded?(nil, _record), do: false
  defp superseded?(%{request_id: request_id}, %{request_id: request_id}), do: true

  defp superseded?(%{fetched_at: current_fetched_at}, %{fetched_at: fetched_at}) do
    DateTime.before?(fetched_at, current_fetched_at)
  end

  defp hold(fetch, :manifest, %{agency_ids: agency_ids}) do
    {:ok, %{fetch | agency_ids: agency_ids}}
  end

  defp hold(%{agencies: agencies} = fetch, :agency, %{agency: %{"id" => id} = agency}) do
    if is_map_key(agencies, id) or map_size(agencies) < @agency_count_max do
      {:ok, %{fetch | agencies: Map.put(agencies, id, agency)}}
    else
      :full
    end
  end

  defp settle(feed, request_id, fetch) do
    if complete?(fetch) do
      {switch(feed, request_id, fetch), :switched}
    else
      held = feed.held |> Map.put(request_id, fetch) |> bound()
      {%{feed | held: held}, :held}
    end
  end

  defp complete?(%{agency_ids: nil}), do: false

  defp complete?(%{agency_ids: agency_ids, agencies: agencies}) do
    Enum.all?(agency_ids, &is_map_key(agencies, &1))
  end

  defp switch(%{held: held}, request_id, fetch) do
    current = %{
      request_id: request_id,
      fetched_at: fetch.fetched_at,
      agency_ids: fetch.agency_ids,
      agencies: Map.take(fetch.agencies, fetch.agency_ids)
    }

    held =
      held
      |> Map.delete(request_id)
      |> Map.reject(fn {_request_id, other} ->
        DateTime.before?(other.fetched_at, fetch.fetched_at)
      end)

    %{current: current, held: held}
  end

  defp bound(held) do
    if map_size(held) <= @held_fetch_count_max do
      held
    else
      {oldest, _fetch} =
        Enum.min_by(
          held,
          fn {request_id, fetch} ->
            {DateTime.to_unix(fetch.fetched_at, :microsecond), request_id}
          end
        )

      Map.delete(held, oldest)
    end
  end
end
