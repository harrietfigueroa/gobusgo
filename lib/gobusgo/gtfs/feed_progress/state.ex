defmodule Gobusgo.Gtfs.FeedProgress.State do
  @ask_interval_seconds 3_600
  @first_delay_seconds 300
  @doubling_count_max 4

  @moduledoc """
  What has become of one feed, and what is to be done with it next.
  Everything here is pure.

  A feed is asked for once in each hour of the clock, so the first check of
  an hour asks. One that no copy is stored of is asked for again
  #{@first_delay_seconds} seconds after the first request that brought none,
  and each further delay is twice the one before it, up to
  #{@ask_interval_seconds} seconds.

  A copy is processed when it is another than those processed before, by its
  SHA-256, or when the wanted service dates are others.
  """

  alias Gobusgo.Gtfs.RawFeed

  @typedoc """
  How the processing of a copy ended:

    * `:published` — every record reached the views.
    * `:publish_failed` — a call to the publisher failed, or the publication
      is under way, so the views can hold some of the records.
    * `:refused` — the copy is no feed that can be read, which reading it
      again for the same dates cannot change.
    * `:failed` — anything else, such as a process killed by its bounds.
    * `:unfinished` — the copy cannot be used, and older ones were left to
      try.
  """
  @type outcome :: :published | :publish_failed | :refused | :failed | :unfinished

  @typedoc "The copies that cannot be used, by SHA-256, and why."
  @type passed_over :: %{String.t() => :refused | :failed}

  @typedoc """
  The last processing: the hash of the copy, `nil` where none was found, the
  service dates it was for, the processes of the views when it began, and the
  copies passed over for those dates.
  """
  @type processed :: %{
          outcome: outcome(),
          sha256: String.t() | nil,
          dates: [Date.t(), ...],
          views: [pid() | nil],
          passed_over: passed_over()
        }

  @typedoc """
    * `asked_at`: when the feed was last asked for.
    * `attempted?`: whether the views were filled with a copy or a check did
      what was due of the feed, however that ended.
    * `unanswered_count`: the requests that count towards the growing delays,
      0 for a feed asked for once an hour. They are those made since a copy
      was last stored. A feed that nothing is known of starts with 1 where
      the store does not say which were made, whether a copy is stored or
      not. A count of 0 stays 0 until a read of the whole store finds no copy.
    * `processed`: the last processing.
    * `accepted`: the last copy whose every record reached the views.
    * `older_in_use`: the request identifier of the accepted copy, where the
      views were seen to hold it while a newer copy was stored.
    * `route_ids`: the published identifiers of every route the views can
      hold.
    * `views_fetched_at`: the latest fetch time of a record the views can
      hold.

  What there is none of yet is `nil`.
  """
  @type t :: %{
          asked_at: DateTime.t() | nil,
          attempted?: boolean(),
          unanswered_count: non_neg_integer(),
          processed: processed() | nil,
          accepted: RawFeed.copy() | nil,
          older_in_use: String.t() | nil,
          route_ids: [String.t()],
          views_fetched_at: DateTime.t() | nil
        }

  @typedoc "The time of a check, the service dates wanted then, and the processes of the views."
  @type moment :: %{now: DateTime.t(), dates: [Date.t(), ...], views: [pid() | nil]}

  @typedoc """
    * `:process_stored` — process the copy stored, without asking the agency.
    * `:ask` — ask for the feed, and process what is new.
    * `:wait` — nothing is due.
  """
  @type step :: :process_stored | :ask | :wait

  @doc "A feed nothing has been done with."
  @spec new() :: t()
  def new do
    %{
      asked_at: nil,
      attempted?: false,
      unanswered_count: 0,
      processed: nil,
      accepted: nil,
      older_in_use: nil,
      route_ids: [],
      views_fetched_at: nil
    }
  end

  @doc """
  What is due at `moment`.

  Service dates that moved come before a request, so an agency that is slow
  to answer does not hold them back. A failed publication is tried again at
  each check, and so is one whose view was started anew since, which left it
  empty. Older copies that were left to try are tried at the next check. A
  copy that failed in another way waits for the next request.
  """
  @spec step(t(), moment()) :: step()
  def step(state, moment) do
    cond do
      dates_moved?(state, moment) -> :process_stored
      ask_due?(state, moment) -> :ask
      publish_due?(state, moment) -> :process_stored
      true -> :wait
    end
  end

  @doc """
  How the copy whose hash is `sha256` was settled for the dates and the views
  of `moment`: `:published`, `:refused`, or `nil` where it is still to be
  processed. No view matters to a refusal.
  """
  @spec settled(t(), String.t(), moment()) :: :published | :refused | nil
  def settled(%{processed: processed} = state, sha256, moment) do
    cond do
      in_use?(state, moment) and processed.sha256 == sha256 -> :published
      passed_over(state, moment)[sha256] == :refused -> :refused
      true -> nil
    end
  end

  @doc "Whether the views of `moment` hold a whole copy, read for its dates."
  @spec in_use?(t(), moment()) :: boolean()
  def in_use?(%{processed: processed}, %{dates: dates, views: views}) do
    match?(%{outcome: :published, dates: ^dates, views: ^views}, processed)
  end

  @doc "The copies passed over for the dates of `moment`."
  @spec passed_over(t(), moment()) :: passed_over()
  def passed_over(%{processed: processed}, %{dates: dates}) do
    case processed do
      %{dates: ^dates, passed_over: passed_over} -> passed_over
      _none_for_the_dates -> %{}
    end
  end

  @doc "Whether the last processing was for other dates than those of `moment`."
  @spec dates_moved?(t(), moment()) :: boolean()
  def dates_moved?(%{processed: nil}, _moment), do: false
  def dates_moved?(%{processed: processed}, moment), do: processed.dates != moment.dates

  defp ask_due?(%{asked_at: nil}, _moment), do: true

  defp ask_due?(%{asked_at: asked_at, unanswered_count: 0}, %{now: now}),
    do: interval(asked_at) != interval(now)

  defp ask_due?(%{asked_at: asked_at, unanswered_count: count}, %{now: now}),
    do: DateTime.diff(now, asked_at, :second) >= delay_seconds(count)

  # The doublings are bounded, since the count is not.
  defp delay_seconds(unanswered_count) do
    doubling_count = min(unanswered_count - 1, @doubling_count_max)
    min(@first_delay_seconds * Integer.pow(2, doubling_count), @ask_interval_seconds)
  end

  defp publish_due?(%{processed: %{outcome: outcome}}, _moment)
       when outcome in [:publish_failed, :unfinished], do: true

  defp publish_due?(%{processed: %{outcome: :published, views: views}}, moment),
    do: views != moment.views

  defp publish_due?(_state, _moment), do: false

  defp interval(%DateTime{} = time) do
    time |> DateTime.to_unix(:second) |> Integer.floor_div(@ask_interval_seconds)
  end
end
