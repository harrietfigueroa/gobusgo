defmodule Gobusgo.Gtfs.FeedOutcome do
  @cause_depth_max 8

  @moduledoc """
  What became of one feed, told from the report of its walk, and the log line
  that says so.

  ## Logs

  `GTFS feed asked for`, with the `outcome` `:fetched`, `:unchanged`,
  `:refused`, or `:failed`, or `GTFS stored feed processed`, with
  `:published`, `:refused`, or `:failed`. It is an `error` for a feed refused
  or failed, a `warning` where a stored copy could not be read or the day's
  copy could not be stored, and `info` otherwise. Its properties are those
  that apply of:

    * `agency_id` and `elapsed_ms`.
    * `processing`, what became of the first copy gone through, the newest
      unless it was passed over before: `:published`, `:publish_failed`,
      `:refused`, `:failed`, `:no_copy`, or, for a copy that was settled
      before, `:already_published` or `:already_refused`.
    * `older_processing`, what became of the last older copy gone through
      after it, `older_cause`, why that one failed, and `tried_count`, the
      copies processed.
    * `byte_count`, `route_count`, and `record_count` of the copy and of what
      was published.
    * `ask_cause` and `process_cause`, why each failed, with the `file_name`
      and the `line_number` of a refusal, and `err` for a process that
      crashed. They name a reason and never hold a text of the feed.
    * `fault_count`, the stored copies that could not be read, and `carry`,
      why the day's copy was not stored. `older_carry` says the same of the
      older copy in use.
  """

  require Logger

  alias Gobusgo.Gtfs.CopyWalk
  alias Gobusgo.Gtfs.FeedFiles
  alias Gobusgo.Gtfs.StoredFeeds

  @typedoc """
  The report of a feed's walk. One that was asked for has `asked`, how the
  agency answered, with `ask_error` where it did not, and `carry` and
  `older_carry`, why a copy was not stored again.
  """
  @type report :: %{
          optional(:asked) => :fetched | :unchanged | :failed,
          optional(:ask_error) => term(),
          optional(:carry) => term(),
          optional(:older_carry) => term(),
          results: [CopyWalk.result(), ...],
          processed_count: non_neg_integer(),
          faults: [StoredFeeds.fault()]
        }

  @type t :: :fetched | :unchanged | :published | :refused | :failed

  @type check :: %{
          step: :ask | :process_stored,
          report: report(),
          agency_id: String.t(),
          elapsed_ms: non_neg_integer()
        }

  @doc """
  The outcome of a feed.

  One that was asked for and cannot be had has failed, whatever became of the
  copy that took its place, and so has one whose newest copy cannot be used,
  whatever became of an older one.
  """
  @spec of(report()) :: t()
  def of(%{asked: :failed}), do: :failed
  def of(%{results: [first | _older]} = report), do: outcome(first.processing, report)

  defp outcome(:refused, _report), do: :refused

  defp outcome(processing, _report) when processing in [:failed, :publish_failed, :no_copy],
    do: :failed

  defp outcome(_processing, %{asked: kind}), do: kind
  defp outcome(:already_refused, _report), do: :refused
  defp outcome(_published, _report), do: :published

  @doc "Logs what became of a feed, and returns its outcome."
  @spec log(check()) :: t()
  def log(%{step: step, report: report} = check) do
    outcome = of(report)
    %{results: [first | older]} = report
    process_error = first[:process_error]
    last_older = List.last(older, %{})
    published = List.last(report.results)
    fault_count = length(report.faults)

    properties = [
      agency_id: check.agency_id,
      outcome: outcome,
      processing: first.processing,
      older_processing: last_older[:processing],
      tried_count: if(older != [], do: report.processed_count),
      elapsed_ms: check.elapsed_ms,
      byte_count: first[:byte_count],
      route_count: published[:route_count],
      record_count: published[:record_count],
      ask_cause: cause(report[:ask_error]),
      process_cause: cause(process_error),
      older_cause: cause(last_older[:process_error]),
      file_name: file_name(process_error),
      line_number: line_number(process_error),
      err: err(process_error) || err(report[:ask_error]) || err(last_older[:process_error]),
      fault_count: fault_count,
      carry: cause(report[:carry]),
      older_carry: cause(report[:older_carry])
    ]

    applying = Enum.reject(properties, fn {_name, value} -> value == nil end)
    Logger.log(level(outcome, report), message(step), applying)
    outcome
  end

  defp message(:ask), do: "GTFS feed asked for"
  defp message(:process_stored), do: "GTFS stored feed processed"

  defp level(outcome, _report) when outcome in [:refused, :failed], do: :error

  defp level(_outcome, report) do
    degraded? = report.faults != [] or report[:carry] != nil or report[:older_carry] != nil
    if degraded?, do: :warning, else: :info
  end

  @doc """
  A reason by its name, with each detail that is a whole number or a name of
  its own, joined by colons. It takes any term. A detail of another kind,
  such as a text, is left out, since it can be one of the feed, and a reason
  that names nothing is `unnamed`.
  """
  @spec cause(term()) :: String.t() | nil
  def cause(nil), do: nil

  def cause(reason) do
    case names(reason, @cause_depth_max) do
      [] -> "unnamed"
      names -> Enum.join(names, ":")
    end
  end

  # What is nested deeper than the bound is left out.
  defp names(_reason, 0), do: []
  defp names(%{reason: reason}, depth_left), do: names(reason, depth_left - 1)

  defp names(reason, depth_left) when is_tuple(reason) do
    reason |> Tuple.to_list() |> Enum.flat_map(&names(&1, depth_left - 1))
  end

  defp names(nil, _depth_left), do: []
  defp names(name, _depth_left) when is_atom(name), do: [Atom.to_string(name)]
  defp names(number, _depth_left) when is_integer(number), do: [Integer.to_string(number)]
  defp names(_unnamed, _depth_left), do: []

  defp file_name(%{file: file_name}), do: file_name

  defp file_name({_name, detail}) when is_binary(detail) do
    if detail in FeedFiles.names(), do: detail
  end

  defp file_name(_reason), do: nil

  defp line_number(%{line: line_number}), do: line_number
  defp line_number(_reason), do: nil

  defp err({:crashed, err}), do: err
  defp err(_reason), do: nil
end
