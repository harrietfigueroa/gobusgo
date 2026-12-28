defmodule Gobusgo.Gtfs.FeedProgress.State do
  @ask_interval_seconds 3_600

  @moduledoc """
  What has become of one feed, and what is to be done with it next.
  Everything here is pure.

  A feed is asked for once in each hour of the clock, so the first check of
  an hour asks. Its copy is processed when it is another than the last one
  processed, by its SHA-256, or when the wanted service dates are others.
  """

  @typedoc """
  How the processing of a copy ended:

    * `:published` — every record reached the views.
    * `:publish_failed` — a call to the publisher failed, so the views can
      hold some of the records.
    * `:refused` — the copy is no feed that can be read, which reading it
      again for the same dates cannot change.
    * `:failed` — anything else, such as a process killed by its bounds.
  """
  @type outcome :: :published | :publish_failed | :refused | :failed

  @typedoc """
  The last processing: the hash of the copy, `nil` where none was found, the
  service dates it was for, and the processes of the views when it began.
  """
  @type processed :: %{
          outcome: outcome(),
          sha256: String.t() | nil,
          dates: [Date.t(), ...],
          views: [pid() | nil]
        }

  @typedoc """
  `asked_at` is when the feed was last asked for, `processed` the last
  processing, each `nil` before the first, and `route_ids` the published
  identifiers of every route the views can hold.
  """
  @type t :: %{
          asked_at: DateTime.t() | nil,
          processed: processed() | nil,
          route_ids: [String.t()]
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
  def new, do: %{asked_at: nil, processed: nil, route_ids: []}

  @doc """
  What is due at `moment`.

  Service dates that moved come before a request, so an agency that is slow
  to answer does not hold them back. A failed publication is tried again at
  each check, and so is one whose view was started anew since, which left it
  empty. A copy that failed in another way waits for the next request.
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
  def settled(%{processed: processed}, sha256, %{dates: dates, views: views}) do
    case processed do
      %{outcome: :published, sha256: ^sha256, dates: ^dates, views: ^views} -> :published
      %{outcome: :refused, sha256: ^sha256, dates: ^dates} -> :refused
      _other -> nil
    end
  end

  defp dates_moved?(%{processed: nil}, _moment), do: false
  defp dates_moved?(%{processed: processed}, moment), do: processed.dates != moment.dates

  defp ask_due?(%{asked_at: nil}, _moment), do: true
  defp ask_due?(%{asked_at: asked_at}, %{now: now}), do: interval(asked_at) != interval(now)

  defp publish_due?(%{processed: %{outcome: :publish_failed}}, _moment), do: true

  defp publish_due?(%{processed: %{outcome: :published, views: views}}, moment),
    do: views != moment.views

  defp publish_due?(_state, _moment), do: false

  defp interval(%DateTime{} = time) do
    time |> DateTime.to_unix(:second) |> Integer.floor_div(@ask_interval_seconds)
  end
end
