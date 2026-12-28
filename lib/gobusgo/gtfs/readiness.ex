defmodule Gobusgo.Gtfs.Readiness do
  @wait_ms_max 10 * 60_000

  @moduledoc """
  Whether the feeds a region serves have been attempted since the start, so
  that the views hold what could be had of them.

  A feed is attempted once the views hold a copy of it or a check of
  `Gobusgo.Gtfs.FeedCycle` has done what was due of it, whether or not the
  agency answered and the feed was accepted. The feeds are those of the
  providers `Gobusgo.Credits.served_by/2` gives for the family `:gtfs`, so
  one that is not permitted is not waited for.

  The wait ends #{div(@wait_ms_max, 60_000)} minutes after the
  `Gobusgo.Gtfs.FeedProgress` process started, whatever became of the feeds,
  so that an instance whose feeds are never attempted still serves its pages.
  A read starts no fetch.
  """

  alias Gobusgo.Credits
  alias Gobusgo.Gtfs.FeedProgress
  alias Gobusgo.Region

  @source_family :gtfs

  @typedoc "Why the node is still filling: the count of feeds not attempted, one or more."
  @type gap :: {:feeds_unattempted, pos_integer()}

  @doc "The most milliseconds after a start that the feeds are waited for."
  @spec wait_ms_max() :: pos_integer()
  def wait_ms_max, do: @wait_ms_max

  @doc """
  Returns `:ready`, or `{:filling, gap}`.

  Options:

    * `:progress`: the `Gobusgo.Gtfs.FeedProgress` process. Defaults to the
      one of that name.
    * `:now_ms`: the monotonic time in milliseconds. Defaults to the current
      one.
  """
  @spec read(Region.t(), Keyword.t()) :: :ready | {:filling, gap()}
  def read(%Region{} = region, options) when is_list(options) do
    options =
      Keyword.validate!(options,
        progress: FeedProgress,
        now_ms: System.monotonic_time(:millisecond)
      )

    progress = Keyword.fetch!(options, :progress)
    feed_ids = for %{id: id} <- Credits.served_by(region, @source_family), do: id
    waited_ms = Keyword.fetch!(options, :now_ms) - FeedProgress.started_ms(progress)

    case Enum.count(feed_ids, &(not FeedProgress.state(progress, &1).attempted?)) do
      0 -> :ready
      _left when waited_ms >= @wait_ms_max -> :ready
      left_count -> {:filling, {:feeds_unattempted, left_count}}
    end
  end
end
