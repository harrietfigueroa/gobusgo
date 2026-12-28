defmodule Gobusgo.Gtfs.StoredFeeds do
  @names_per_day_max 100

  @moduledoc """
  Stores the copies of a feed through `Gobusgo.Writer` and finds the newest
  whole ones through `Gobusgo.Reader`, with the requests made while no copy
  was stored. The stored form is that of `Gobusgo.Gtfs.RawFeed`.

  The archive of a copy is written before its sidecar. A write that stops
  between the two leaves an archive without a sidecar, which `newest/2`
  passes over.

  Nothing here logs: every fault is returned.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Gtfs.RawFeed
  alias Gobusgo.Reader
  alias Gobusgo.RetentionPolicy
  alias Gobusgo.Writer

  @typedoc "A whole copy with its archive."
  @type held :: %{copy: RawFeed.copy(), content: binary()}

  @typedoc """
  Something stored that could not be read: the `destination`, or the prefix
  of a day whose listing failed, and why. `:invalid_sidecar` is a sidecar
  that does not describe its copy, `:content_mismatch` an archive that is
  not the one its sidecar states, and `:invalid_request_note` a note that
  does not describe its request.
  """
  @type fault :: %{
          destination: String.t(),
          reason:
            Reader.error_reason() | :invalid_sidecar | :content_mismatch | :invalid_request_note
        }

  @doc """
  Stores a copy fetched under a new request identifier. An error leaves no
  whole copy, unless the storage kept a sidecar whose write it reported as
  failed.
  """
  @spec store(held(), Keyword.t()) :: :ok | {:error, Writer.error_reason()}
  def store(%{copy: copy, content: content}, write_options) when is_list(write_options) do
    write_each(RawFeed.files(copy, content), &Writer.write(&1, write_options))
  end

  @doc """
  Stores `held` again on the UTC `date`, under the same request identifier
  and with the same sidecar, and returns the copy of that date. A file that
  an earlier call stored there is left as it is, so a call that stopped
  between the two files is finished by the next.
  """
  @spec store_again(held(), Date.t(), Keyword.t()) ::
          {:ok, RawFeed.copy()} | {:error, Writer.error_reason()}
  def store_again(%{copy: copy, content: content}, %Date{} = date, write_options)
      when is_list(write_options) do
    Assert.condition(Date.after?(date, copy.stored_on), "a copy is stored again on a later date")
    copy = %{copy | stored_on: date}
    write = &write_once(&1, write_options)

    with :ok <- write_each(RawFeed.files(copy, content), write), do: {:ok, copy}
  end

  @doc """
  Reads the archive of `copy` and stores the copy again on the UTC `date` as
  `store_again/3` does. Options: `:read_options` and `:write_options`.
  """
  @spec carry(RawFeed.copy(), Date.t(), Keyword.t()) ::
          {:ok, RawFeed.copy()} | {:error, fault() | Writer.error_reason()}
  def carry(copy, %Date{} = date, options) when is_list(options) do
    options = Keyword.validate!(options, read_options: [], write_options: [])

    with {:ok, content} <- read_content(copy, Keyword.fetch!(options, :read_options)) do
      store_again(%{copy: copy, content: content}, date, Keyword.fetch!(options, :write_options))
    end
  end

  @doc "Stores the note of a request that is about to be made for a feed without a copy."
  @spec note_request(RawFeed.request(), Keyword.t()) :: :ok | {:error, Writer.error_reason()}
  def note_request(%{asked_at: %DateTime{}} = request, write_options)
      when is_list(write_options) do
    request |> RawFeed.request_file() |> write_once(write_options)
  end

  # A file that is stored already is left as it is.
  defp write_once(file, write_options) do
    case Writer.write(file, write_options) do
      {:error, :already_exists} -> :ok
      result -> result
    end
  end

  defp write_each(files, write) do
    Enum.reduce_while(files, :ok, fn file, :ok ->
      case write.(file) do
        :ok -> {:cont, :ok}
        {:error, _reason} = error -> {:halt, error}
      end
    end)
  end

  @doc """
  Finds the newest whole copy of the feed `feed_id` stored on any day that
  `Gobusgo.RetentionPolicy` keeps, today included. `:held` is `nil` where
  there is none, and `:faults` lists what was passed over as unreadable on
  the way, the newest first. An archive or a sidecar without the other is
  passed over and is no fault.

  A day's newest #{@names_per_day_max} files are looked at. Options: `:today`,
  the UTC date, and `:read_options`, those of `Gobusgo.Reader`.
  """
  @spec newest(String.t(), Keyword.t()) :: %{held: held() | nil, faults: [fault()]}
  def newest(feed_id, options) when is_binary(feed_id) and is_list(options) do
    feed_id |> newest_besides([], options) |> Map.take([:held, :faults])
  end

  @doc """
  Finds the newest whole copy as `newest/2` does, among those whose SHA-256
  is none of `passed_over`. Calls that each pass over what the calls before
  them returned give the copies newest first. The archive of a copy passed
  over is not read.

  `:newest` is the newest copy of all, one passed over included, or `nil`
  where there is none.
  """
  @spec newest_besides(String.t(), [String.t()], Keyword.t()) :: %{
          held: held() | nil,
          newest: RawFeed.copy() | nil,
          faults: [fault()]
        }
  def newest_besides(feed_id, passed_over, options)
      when is_binary(feed_id) and is_list(passed_over) and is_list(options) do
    options = Keyword.validate!(options, [:today, read_options: []])
    today = Keyword.get_lazy(options, :today, &Date.utc_today/0)
    read_options = Keyword.fetch!(options, :read_options)

    found =
      0..RetentionPolicy.gtfs_feed_day_count()
      |> Stream.flat_map(&named_copies(feed_id, Date.add(today, -&1), read_options))
      |> Enum.reduce_while(%{held: nil, newest: nil, faults: []}, fn listed, found ->
        with {:ok, named} <- listed,
             {:ok, copy} <- read_sidecar(named, read_options),
             :ok <- check_untried(copy, passed_over),
             {:ok, content} <- read_content(copy, read_options) do
          held = %{copy: copy, content: content}
          {:halt, %{found | held: held, newest: found.newest || copy}}
        else
          {:passed_over, copy} -> {:cont, %{found | newest: found.newest || copy}}
          {:error, fault} -> {:cont, %{found | faults: [fault | found.faults]}}
        end
      end)

    %{found | faults: Enum.reverse(found.faults)}
  end

  defp check_untried(%{sha256: sha256} = copy, passed_over) do
    if sha256 in passed_over, do: {:passed_over, copy}, else: :ok
  end

  @doc """
  The requests for the feed `feed_id` noted on the UTC date `:today` and the
  day before it, and when the last of them was made: none where a copy was
  stored on either day. Options: those of `newest/2`.
  """
  @spec unanswered_requests(String.t(), Keyword.t()) ::
          {:ok, %{count: non_neg_integer(), last_asked_at: DateTime.t() | nil}}
          | {:error, fault()}
  def unanswered_requests(feed_id, options) when is_binary(feed_id) and is_list(options) do
    options = Keyword.validate!(options, [:today, read_options: []])
    today = Keyword.get_lazy(options, :today, &Date.utc_today/0)
    read_options = Keyword.fetch!(options, :read_options)

    with {:ok, today_files} <- day_files(feed_id, today, read_options),
         {:ok, earlier_files} <- day_files(feed_id, Date.add(today, -1), read_options) do
      files = today_files ++ earlier_files

      case {RawFeed.named_copies(files), RawFeed.named_requests(files)} do
        {[], [last | _earlier] = requests} ->
          with {:ok, asked_at} <- read_request(last, read_options),
               do: {:ok, %{count: length(requests), last_asked_at: asked_at}}

        _none_unanswered ->
          {:ok, %{count: 0, last_asked_at: nil}}
      end
    end
  end

  defp named_copies(feed_id, date, read_options) do
    case day_files(feed_id, date, read_options) do
      {:ok, files} -> for named <- RawFeed.named_copies(files), do: {:ok, named}
      {:error, fault} -> [{:error, fault}]
    end
  end

  defp day_files(feed_id, date, read_options) do
    prefix = RawFeed.partition_prefix(feed_id, date)
    request = %{prefix: prefix, limit: @names_per_day_max, order: :descending, cursor: nil}

    with {:ok, %{destinations: destinations}} <-
           blame(Reader.discover(request, read_options), prefix),
         do: {:ok, destinations}
  end

  defp read_sidecar(named, read_options) do
    sidecar = RawFeed.sidecar_destination(named)

    with {:ok, text} <- blame(Reader.read(sidecar, read_options), sidecar),
         do: blame(RawFeed.parse_sidecar(named, text), sidecar)
  end

  defp read_content(copy, read_options) do
    archive = RawFeed.archive_destination(copy)

    with {:ok, content} <- blame(Reader.read(archive, read_options), archive),
         :ok <- blame(RawFeed.check_content(copy, content), archive),
         do: {:ok, content}
  end

  defp read_request(named, read_options) do
    note = RawFeed.request_destination(named)

    with {:ok, text} <- blame(Reader.read(note, read_options), note),
         do: blame(RawFeed.parse_request(named, text), note)
  end

  defp blame({:error, reason}, destination) do
    {:error, %{destination: destination, reason: reason}}
  end

  defp blame(result, _destination), do: result
end
