defmodule Gobusgo.Gtfs.StoredFeeds do
  @names_per_day_max 100

  @moduledoc """
  Stores the copies of a feed through `Gobusgo.Writer` and finds the newest
  whole one through `Gobusgo.Reader`. The stored form is that of
  `Gobusgo.Gtfs.RawFeed`.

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
  that does not describe its copy, and `:content_mismatch` an archive that is
  not the one its sidecar states.
  """
  @type fault :: %{
          destination: String.t(),
          reason: Reader.error_reason() | :invalid_sidecar | :content_mismatch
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

    write = fn file ->
      case Writer.write(file, write_options) do
        {:error, :already_exists} -> :ok
        result -> result
      end
    end

    with :ok <- write_each(RawFeed.files(copy, content), write), do: {:ok, copy}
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
    options = Keyword.validate!(options, [:today, read_options: []])
    today = Keyword.get_lazy(options, :today, &Date.utc_today/0)
    read_options = Keyword.fetch!(options, :read_options)

    found =
      0..RetentionPolicy.gtfs_feed_day_count()
      |> Stream.map(&RawFeed.partition_prefix(feed_id, Date.add(today, -&1)))
      |> Stream.flat_map(&list(&1, read_options))
      |> Enum.reduce_while(%{held: nil, faults: []}, fn listed, found ->
        with {:ok, named} <- listed,
             {:ok, held} <- read(named, read_options) do
          {:halt, %{found | held: held}}
        else
          {:error, fault} -> {:cont, %{found | faults: [fault | found.faults]}}
        end
      end)

    %{found | faults: Enum.reverse(found.faults)}
  end

  defp list(prefix, read_options) do
    request = %{prefix: prefix, limit: @names_per_day_max, order: :descending, cursor: nil}

    case Reader.discover(request, read_options) do
      {:ok, %{destinations: destinations}} ->
        for named <- RawFeed.named_copies(destinations), do: {:ok, named}

      {:error, reason} ->
        [{:error, %{destination: prefix, reason: reason}}]
    end
  end

  defp read(named, read_options) do
    sidecar = RawFeed.sidecar_destination(named)
    archive = RawFeed.archive_destination(named)

    with {:ok, text} <- blame(Reader.read(sidecar, read_options), sidecar),
         {:ok, copy} <- blame(RawFeed.parse_sidecar(named, text), sidecar),
         {:ok, content} <- blame(Reader.read(archive, read_options), archive),
         :ok <- blame(RawFeed.check_content(copy, content), archive) do
      {:ok, %{copy: copy, content: content}}
    end
  end

  defp blame({:error, reason}, destination) do
    {:error, %{destination: destination, reason: reason}}
  end

  defp blame(result, _destination), do: result
end
