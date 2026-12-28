defmodule Gobusgo.Gtfs.FeedFiles do
  @member_count_max 64
  @member_bytes_max 256 * 1024 * 1024
  @archive_bytes_max 384 * 1024 * 1024
  @chunk_bytes 64 * 1024

  @moduledoc """
  Expands the text files of a feed's archive that are read, for as long as a
  function reads them.

  The files are those of `names/0`; an archive's other members are left
  where they are. An archive holds at most #{@member_count_max} members, a
  file expands to at most #{@member_bytes_max} bytes, and the files of a feed
  to at most #{@archive_bytes_max} together.

  A feed has one directory for its files under the parent directory it is
  given. It is removed when the function returns or raises. A process that is
  killed leaves it to `remove/1`, and the feed's next run removes it before it
  makes its own, so one run of a feed uses a parent directory at a time.
  """

  require Logger

  alias Gobusgo.Assert
  alias Gobusgo.Gtfs.ZipReader

  @names [
    "agency.txt",
    "calendar.txt",
    "calendar_dates.txt",
    "frequencies.txt",
    "routes.txt",
    "shapes.txt",
    "stop_times.txt",
    "stops.txt",
    "trips.txt"
  ]

  @bounds %{
    member_count_max: @member_count_max,
    member_bytes_max: @member_bytes_max,
    archive_bytes_max: @archive_bytes_max
  }

  @feed_id_pattern ~r/\A[a-z0-9]{1,64}\z/

  @type request :: %{
          feed_id: String.t(),
          archive: ZipReader.archive(),
          parent_directory: Path.t()
        }

  @typedoc "The path of each file the archive holds, by its name."
  @type files :: %{String.t() => Path.t()}

  @typedoc "A feed, and the directory its own directory is under."
  @type location :: %{feed_id: String.t(), parent_directory: Path.t()}

  @typedoc """
  What the archive was refused for, or `{:directory_unavailable, reason}`
  where the feed's directory could not be emptied or made.
  """
  @type error :: ZipReader.error() | {:directory_unavailable, atom()}

  @doc "The names of the files that are read."
  @spec names() :: [String.t(), ...]
  def names, do: @names

  @doc """
  Calls `fun` with the files of the archive and returns `{:ok, result}` with
  what it returned. The paths hold until it returns.
  """
  @spec with_files(request(), (files() -> result)) :: {:ok, result} | {:error, error()}
        when result: term()
  def with_files(%{feed_id: feed_id, archive: archive, parent_directory: parent}, fun)
      when is_function(fun, 1) do
    location = %{feed_id: feed_id, parent_directory: parent}
    directory = directory(location)

    with :ok <- make_directory(directory) do
      try do
        request = %{archive: archive, names: @names, bounds: @bounds, directory: directory}
        with {:ok, files} <- ZipReader.expand(request), do: {:ok, fun.(files)}
      after
        remove(location)
      end
    end
  end

  @doc "The content of a file in chunks, for `Gobusgo.Gtfs.Csv.reduce_rows/3`."
  @spec chunks(Path.t()) :: Enumerable.t()
  def chunks(path), do: File.stream!(path, @chunk_bytes)

  @doc """
  Removes the feed's directory with its files, where there is one, while no
  run of the feed uses it.
  """
  @spec remove(location()) :: :ok
  def remove(%{feed_id: feed_id} = location) do
    case File.rm_rf(directory(location)) do
      {:ok, _removed} ->
        :ok

      {:error, reason, _path} ->
        Logger.warning("GTFS files not removed", feed_id: feed_id, reason: reason)
    end
  end

  defp directory(%{feed_id: feed_id, parent_directory: parent}) do
    Assert.condition(feed_id =~ @feed_id_pattern, "a feed identifier is 1 to 64 of a-z and 0-9")
    Path.join(parent, "gobusgo-gtfs-#{feed_id}")
  end

  defp make_directory(directory) do
    with {:ok, _removed} <- File.rm_rf(directory),
         :ok <- File.mkdir(directory) do
      :ok
    else
      {:error, reason, _path} -> {:error, {:directory_unavailable, reason}}
      {:error, reason} -> {:error, {:directory_unavailable, reason}}
    end
  end
end
