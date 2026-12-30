defmodule GobusgoWeb.VehicleLive.HighScores do
  @moduledoc """
  What a vehicle page answers the browser's high score events with, over the
  lists of `Gobusgo.HighScores`. Every map returned here is sent as JSON, and
  its shape is the contract in `lib/gobusgo_web/live/AGENTS.md`, "High
  scores".

  An event is any term the browser sends. A score is handed on only where its
  four fields are well formed: the name of a list, an entry id, a whole
  number some list takes, and three letters from A to Z. Whether its own list
  takes the number, and whether the letters are on the blocklist, is the
  lists' to judge. An event that is not well formed is refused as malformed,
  and the refusal repeats no more of it than a valid list and a valid id.

  A page sends its well-formed scores within `Budget.page_sends/0` and keeps
  what is left of that, `t:sends/0`, and nothing else of the scores.
  """

  alias Gobusgo.HighScores
  alias Gobusgo.HighScores.Budget
  alias Gobusgo.HighScores.Entry
  alias Gobusgo.HighScores.Initials
  alias Gobusgo.HighScores.Lists
  alias Gobusgo.HighScores.State

  @typedoc "What is left of the scores one page may send."
  @type sends :: Budget.t()

  @type shown :: %{kind: :open, rows: [State.row()]} | %{kind: :unavailable}

  @type reply :: %{
          required(:kind) => :received | :busy | :unavailable | :refused,
          required(:entryId) => Entry.id() | nil,
          required(:list) => Lists.name() | nil,
          optional(:reason) => :malformed
        }

  @typedoc "An answer: the fields of its kind beside the score it is for."
  @type answer :: %{
          required(:kind) => :entered | :notEntered | :refused | :busy | :unavailable,
          required(:entryId) => Entry.id(),
          required(:list) => Lists.name(),
          optional(:reason) => :initials | :impossible,
          optional(:place) => pos_integer(),
          optional(:initials) => String.t(),
          optional(:score) => pos_integer(),
          optional(:rows) => [State.row()]
        }

  @doc "The sends of a page that has sent nothing, at `now_ms` on a clock that never goes back."
  @spec sends(integer()) :: sends()
  def sends(now_ms), do: Budget.new(Budget.page_sends(), now_ms)

  @doc "What each list of the process `server` shows."
  @spec lists(atom()) :: %{lists: %{Lists.name() => shown()}}
  def lists(server) do
    %{lists: Map.new(HighScores.rows(server), fn {name, shown} -> {name, shown(shown)} end)}
  end

  defp shown({:open, rows}), do: %{kind: :open, rows: rows}
  defp shown(:unavailable), do: %{kind: :unavailable}

  @doc """
  Sends the score of `params`, which is any term, to the lists of `server`,
  and returns the reply with what is left of the page's sends. A page with
  none left gets `:busy`, and a malformed event takes none.
  """
  @spec add(GenServer.server(), %{params: term(), sends: sends(), now_ms: integer()}) ::
          %{reply: reply(), sends: sends()}
  def add(server, %{params: params, sends: sends, now_ms: now_ms}) do
    case read(params) do
      {:ok, score} -> send_score(server, %{score: score, sends: sends, now_ms: now_ms})
      :malformed -> %{reply: refusal(params), sends: sends}
    end
  end

  defp send_score(server, %{score: score, sends: sends, now_ms: now_ms}) do
    case Budget.take(sends, now_ms) do
      {:ok, sends} -> %{reply: named(score, %{kind: HighScores.add(server, score)}), sends: sends}
      :exhausted -> %{reply: named(score, %{kind: :busy}), sends: sends}
    end
  end

  defp read(%{"list" => list, "entryId" => id, "score" => score, "initials" => initials}) do
    with true <- Lists.name?(list),
         true <- Entry.id?(id),
         true <- Lists.possible_somewhere?(score),
         true <- Initials.three_letters?(initials) do
      {:ok, %{list: list, entry_id: id, score: score, initials: initials}}
    else
      false -> :malformed
    end
  end

  defp read(_params), do: :malformed

  defp refusal(params) do
    %{
      kind: :refused,
      reason: :malformed,
      list: valid(params, "list", &Lists.name?/1),
      entryId: valid(params, "entryId", &Entry.id?/1)
    }
  end

  defp valid(params, field, valid?) do
    case params do
      %{^field => value} -> if valid?.(value), do: value
      _nameless -> nil
    end
  end

  @doc "What the browser is told of an answer of the lists."
  @spec answer(HighScores.answer()) :: answer()
  def answer(%{outcome: outcome} = answer), do: named(answer, told(outcome))

  defp told({:entered, entry}) do
    entry |> Map.take([:place, :initials, :score, :rows]) |> Map.put(:kind, :entered)
  end

  defp told(:not_entered), do: %{kind: :notEntered}
  defp told({:refused, reason}), do: %{kind: :refused, reason: reason}
  defp told(:busy), do: %{kind: :busy}
  defp told(:unavailable), do: %{kind: :unavailable}

  # Everything told of a score names it, so the browser can tell it from one
  # it sent before.
  defp named(%{list: list, entry_id: id}, fields) do
    Map.merge(fields, %{list: list, entryId: id})
  end
end
