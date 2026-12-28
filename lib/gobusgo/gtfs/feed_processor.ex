defmodule Gobusgo.Gtfs.FeedProcessor do
  @heap_bytes_max 128 * 1024 * 1024
  @deadline_ms 60_000

  @moduledoc """
  Processes one stored copy of a feed: expands its archive, reads the whole
  of it with `Gobusgo.Gtfs.FeedRecords`, and publishes the records.

  The work runs in a process of its own, capped at #{@heap_bytes_max} bytes
  of heap with the shared binaries it refers to and at #{@deadline_ms} ms, and
  is killed where it passes either. `AGENTS.md` beside this module holds the
  measurements the bounds were set from.

  The records are published in the order `Gobusgo.Gtfs.FeedRecords` gives
  them, one call to the publisher for each batch, and no further than the
  first call that fails. A copy that is refused publishes nothing.

  The archive is expanded in a working directory, which is made for it and is
  removed however the process ends. Copies are processed one at a time in a
  working directory.

  Nothing here logs an outcome: every one is returned.
  """

  alias Gobusgo.Gtfs.FeedFiles
  alias Gobusgo.Gtfs.FeedRecords
  alias Gobusgo.Gtfs.FeedTask
  alias Gobusgo.Gtfs.RawFeed
  alias Gobusgo.Gtfs.ServiceDays
  alias Gobusgo.Publisher
  alias Gobusgo.RequestId

  # The faults of this machine's file system, where every other fault of an
  # archive is the archive's own.
  @file_system_faults [:directory_unavailable, :unreadable_archive, :unwritable_file]

  @typedoc """
  The copy with its archive, the service days wanted, and the routes the
  views can still hold, as `Gobusgo.Gtfs.FeedRecords` takes them.
  """
  @type request :: %{
          copy: RawFeed.copy(),
          content: binary(),
          service_days: [ServiceDays.service_day(), ...],
          published_route_ids: [String.t()]
        }

  @type published :: %{route_count: non_neg_integer(), record_count: pos_integer()}

  @typedoc """
    * `{:refused, reason}` — the archive or the feed in it cannot be used, for
      a reason of `Gobusgo.Gtfs.FeedFiles` or `Gobusgo.Gtfs.FeedRecords`.
    * `{:publish_failed, reason}` — the publisher failed, and the records of
      the calls before that one are published.
    * `{:failed, reason}` — the process ended as `Gobusgo.Gtfs.FeedTask`
      says, or the file system failed. Some records can be published.
  """
  @type error ::
          {:refused, FeedFiles.error() | FeedRecords.error()}
          | {:publish_failed, Publisher.error_reason()}
          | {:failed, FeedTask.error() | FeedFiles.error()}

  @doc "The most milliseconds a processing takes, unless its options name another."
  @spec deadline_ms() :: pos_integer()
  def deadline_ms, do: @deadline_ms

  @doc """
  The working directory of this instance: one under the system's directory
  for temporary files, named by the operating system's process, so that two
  instances on one machine have one each.
  """
  @spec working_directory() :: Path.t()
  def working_directory, do: Path.join(System.tmp_dir!(), "gobusgo-gtfs-#{System.pid()}")

  @doc """
  Processes a copy.

  The records name a new request identifier, since a view ignores a fetch
  with the identifier it holds, and the time the copy was fetched.

  Options:

    * `:task_supervisor` (required): the `Task.Supervisor` the process runs
      under.
    * `:note_route_ids` (required): called with the identifier of every route
      about to be published, before the first record is.
    * `:working_directory`: by default `working_directory/0`.
    * `:publish_options`: options of `Gobusgo.Publisher.publish/2`.
    * `:heap_bytes_max` and `:deadline_ms`: the bounds of the process.
  """
  @spec process(request(), Keyword.t()) :: {:ok, published()} | {:error, error()}
  def process(%{copy: %{feed_id: feed_id}} = request, options) when is_list(options) do
    options =
      Keyword.validate!(options, [
        :task_supervisor,
        :note_route_ids,
        :working_directory,
        publish_options: [],
        heap_bytes_max: @heap_bytes_max,
        deadline_ms: @deadline_ms
      ])

    directory = Keyword.get_lazy(options, :working_directory, &working_directory/0)

    limits =
      options |> Keyword.take([:task_supervisor, :heap_bytes_max, :deadline_ms]) |> Map.new()

    case File.mkdir_p(directory) do
      :ok ->
        result = FeedTask.run(fn -> read_and_publish(request, directory, options) end, limits)
        # A killed process leaves the feed's files behind.
        FeedFiles.remove(%{feed_id: feed_id, parent_directory: directory})
        # Only an empty directory is removed, so one that is shared stays.
        _removed = File.rmdir(directory)
        outcome(result)

      {:error, reason} ->
        {:error, {:failed, {:directory_unavailable, reason}}}
    end
  end

  defp outcome({:ok, result}), do: result
  defp outcome({:error, reason}), do: {:error, {:failed, reason}}

  defp read_and_publish(%{copy: copy, content: content} = request, directory, options) do
    archive = %{
      feed_id: copy.feed_id,
      archive: {:memory, content},
      parent_directory: directory
    }

    case FeedFiles.with_files(archive, &FeedRecords.read(records_request(&1, request))) do
      {:ok, {:ok, %{batches: batches, route_ids: route_ids}}} ->
        :ok = Keyword.fetch!(options, :note_route_ids).(route_ids)

        with {:ok, record_count} <- publish(batches, Keyword.fetch!(options, :publish_options)) do
          {:ok, %{route_count: length(route_ids), record_count: record_count}}
        end

      {:ok, {:error, reason}} ->
        {:error, {:refused, reason}}

      {:error, {fault, _detail} = reason} when fault in @file_system_faults ->
        {:error, {:failed, reason}}

      {:error, reason} ->
        {:error, {:refused, reason}}
    end
  end

  defp records_request(files, %{copy: copy} = request) do
    %{
      feed_id: copy.feed_id,
      chunks: Map.new(files, fn {name, path} -> {name, FeedFiles.chunks(path)} end),
      service_days: request.service_days,
      request_id: RequestId.generate(),
      fetched_at: copy.fetched_at,
      published_route_ids: request.published_route_ids
    }
  end

  defp publish(batches, publish_options) do
    Enum.reduce_while(batches, {:ok, 0}, fn batch, {:ok, record_count} ->
      case Publisher.publish(batch, publish_options) do
        :ok -> {:cont, {:ok, record_count + length(batch)}}
        {:error, reason} -> {:halt, {:error, {:publish_failed, reason}}}
      end
    end)
  end
end
