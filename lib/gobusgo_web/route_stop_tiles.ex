defmodule GobusgoWeb.RouteStopTiles do
  @prefix "tiles/route-stops"
  @name_prefix "route-stops-"
  @extension ".pmtiles"
  @check_interval_ms 600_000
  @run_deadline_ms 120_000
  @content_sha256_bytes 32
  @reader_keep_seconds 31_536_000
  @answer_timeout_ms 5_000
  @unnamed_provider_id "onebusaway"

  @moduledoc """
  The tile archive of the routes and stops a map page draws, and the process
  that holds the destination of the current one.

  An archive is stored through `Gobusgo.Writer` at
  `#{@prefix}/dt=<date>/#{@name_prefix}<time>-<sha256>#{@extension}`, the UTC
  date and time of its build and the SHA-256 of what it was built from, its
  features and the providers its metadata names, so destinations sort in the
  order of their builds. The writer only creates, so each build is a
  destination of its own and no stored name points at the current one: the
  process holds it, and after a start finds the newest stored archive with
  `Gobusgo.Reader.discover/2` and reads it.

  That archive becomes the current one only where every provider its
  metadata names, as `GobusgoWeb.RouteStopTiles.ArchiveProviders` reads
  them, is one of the process's `:provider_ids`, those the region serves. An
  archive that names none holds the data of `#{@unnamed_provider_id}` alone
  and is judged as one that names it. A process that adopts no archive, or
  is started with no provider, holds none until a build.

  The process also holds that SHA-256 and the time the current archive was
  built, so a build of the same features and providers as a current archive
  younger than its renewal age is passed over, however recently the data
  behind them was fetched. After a start the process reads both from the
  name of the archive it adopts, so a start from the same views and
  providers builds nothing; an archive whose name holds no SHA-256 leaves
  both unknown, and the first check builds.

  `spec/1` is the spec of the scheduler that checks every
  #{@check_interval_ms} ms whether to build, with #{@run_deadline_ms} ms for
  a run.

  ## Logs

  `Route stop tiles discovery failed` at `warning`, with the `reason`, when
  the newest stored archive cannot be found or read after a start, and
  `Route stop tiles not adopted` at `info`, with its `destination` and the
  `unserved_ids`, when it names a provider that is not served; the process
  then holds no destination until its first build.
  """

  use GenServer

  require Logger

  alias Gobusgo.Assert
  alias Gobusgo.Reader
  alias Gobusgo.Scheduler
  alias GobusgoWeb.RouteStopTiles.ArchiveProviders
  alias GobusgoWeb.RouteStopTiles.Build

  @type server :: GenServer.server()

  @doc "The prefix of every stored archive's destination, without a trailing `/`."
  @spec prefix() :: String.t()
  def prefix, do: @prefix

  @doc """
  How long a reader may keep a stored archive, a year: each archive's name is
  that of its own build, so the content at a destination never changes.
  """
  @spec reader_keep_seconds() :: pos_integer()
  def reader_keep_seconds, do: @reader_keep_seconds

  @doc """
  The destination of an archive built at `archive.built_at` from the
  content whose SHA-256 is `archive.content_sha256`. The name holds both,
  the time first, so names sort in the order of their builds and a process
  that discovers an archive after a start knows what it was built from.
  """
  @spec destination(%{built_at: DateTime.t(), content_sha256: binary()}) :: String.t()
  def destination(%{built_at: %DateTime{} = built_at, content_sha256: content_sha256})
      when byte_size(content_sha256) == @content_sha256_bytes do
    built_at = DateTime.shift_zone!(built_at, "Etc/UTC")
    date = built_at |> DateTime.to_date() |> Date.to_iso8601()
    time = Calendar.strftime(built_at, "%Y%m%dT%H%M%S%fZ")
    sha256 = Base.encode16(content_sha256, case: :lower)
    destination = "#{@prefix}/dt=#{date}/#{@name_prefix}#{time}-#{sha256}#{@extension}"
    Assert.condition(String.starts_with?(destination, @prefix <> "/"), "under the prefix")
    destination
  end

  @doc """
  The time the archive at `destination` was built, read from its name as
  `destination/1` writes it, or `:unrecognized` for a name that holds none.
  """
  @spec built_at(String.t()) :: {:ok, DateTime.t()} | :unrecognized
  def built_at(destination) when is_binary(destination) do
    with [_name, date, time, fraction | _sha256] <-
           Regex.run(name_pattern(), Path.basename(destination)),
         {:ok, built_at, 0} <- DateTime.from_iso8601(iso8601(date, time, fraction)) do
      {:ok, built_at}
    else
      _unrecognized -> :unrecognized
    end
  end

  @doc """
  The SHA-256 of the content the archive at `destination` was built from,
  read from its name as `destination/1` writes it, or `:unrecognized` for a
  name that holds none, such as one stored before names held it.
  """
  @spec content_sha256(String.t()) :: {:ok, binary()} | :unrecognized
  def content_sha256(destination) when is_binary(destination) do
    case Regex.run(name_pattern(), Path.basename(destination)) do
      [_name, _date, _time, _fraction, sha256] -> {:ok, Base.decode16!(sha256, case: :lower)}
      _unrecognized -> :unrecognized
    end
  end

  # `%f` of `Calendar.strftime/2` writes one to six digits, as many as the
  # time's precision, and one `0` for a precision of none. A name stored
  # before names held the features' SHA-256 ends at the time.
  defp name_pattern do
    ~r/\A#{@name_prefix}(\d{8})T(\d{6})(\d{1,6})Z(?:-([0-9a-f]{64}))?#{Regex.escape(@extension)}\z/
  end

  defp iso8601(date, time, fraction) do
    <<year::binary-4, month::binary-2, day::binary-2>> = date
    <<hour::binary-2, minute::binary-2, second::binary-2>> = time
    "#{year}-#{month}-#{day}T#{hour}:#{minute}:#{second}.#{fraction}Z"
  end

  @doc """
  How fresh the archive at `destination` is at `now`: `:none` with no
  destination, `{:current, age_seconds}` while its age is under
  `GobusgoWeb.RouteStopTiles.Build.renewal_age_seconds/0`, `{:stale,
  age_seconds}` from that age on, and `:unrecognized` for a name that holds
  no build time. The age is `now` less the build time the name holds, so an
  archive discovered after a start counts as one built on this node does.
  """
  @spec freshness(%{destination: String.t() | nil, now: DateTime.t()}) ::
          :none | :unrecognized | {:current | :stale, integer()}
  def freshness(%{destination: nil, now: %DateTime{}}), do: :none

  def freshness(%{destination: destination, now: %DateTime{} = now})
      when is_binary(destination) do
    case built_at(destination) do
      {:ok, built_at} ->
        age_seconds = DateTime.diff(now, built_at, :second)

        if age_seconds < Build.renewal_age_seconds() do
          {:current, age_seconds}
        else
          {:stale, age_seconds}
        end

      :unrecognized ->
        :unrecognized
    end
  end

  @doc """
  Starts the process. `:name` registers it; `:provider_ids` are the
  identifiers of the transit providers the instance serves, by which it
  decides whether the newest stored archive becomes the current one;
  `:read_options` go to `Gobusgo.Reader.discover/2` and
  `Gobusgo.Reader.read/2`.
  """
  @spec start_link(Keyword.t()) :: GenServer.on_start()
  def start_link(options) when is_list(options) do
    options = Keyword.validate!(options, [:name, :provider_ids, read_options: []])
    name = Keyword.fetch!(options, :name)
    Assert.condition(is_atom(name), "name must be an atom, got: #{inspect(name)}")
    provider_ids = Keyword.fetch!(options, :provider_ids)

    Assert.condition(
      is_list(provider_ids) and Enum.all?(provider_ids, &is_binary/1),
      "provider_ids must be a list of identifiers, got: #{inspect(provider_ids)}"
    )

    GenServer.start_link(
      __MODULE__,
      %{provider_ids: provider_ids, read_options: Keyword.fetch!(options, :read_options)},
      name: name
    )
  end

  @doc """
  The destination of the current archive, or `nil` while there is none.
  Exits as `GenServer.call/3` does where the process does not answer within
  `timeout_ms`, as while it reads the archive it adopts at its start.
  """
  @spec current_destination(server(), pos_integer()) :: String.t() | nil
  def current_destination(server, timeout_ms \\ @answer_timeout_ms),
    do: GenServer.call(server, :current_destination, timeout_ms)

  @doc """
  The SHA-256 of the content the current archive was built from and the
  time it was built, or `nil` while there is no archive or its name does not
  hold them.
  """
  @spec built(server()) :: %{content_sha256: binary(), built_at: DateTime.t()} | nil
  def built(server), do: GenServer.call(server, :built)

  @doc """
  Makes the archive at `build.destination`, built at `build.built_at` from
  the content whose SHA-256 is `build.content_sha256`, the current one.
  """
  @spec record(server(), %{
          destination: String.t(),
          content_sha256: binary(),
          built_at: DateTime.t()
        }) :: :ok
  def record(
        server,
        %{destination: destination, content_sha256: content_sha256, built_at: %DateTime{}} = build
      )
      when is_binary(destination) and is_binary(content_sha256) do
    Assert.condition(String.starts_with?(destination, @prefix <> "/"), "an archive destination")

    Assert.condition(
      byte_size(content_sha256) == @content_sha256_bytes,
      "a SHA-256 is #{@content_sha256_bytes} bytes, got: #{byte_size(content_sha256)}"
    )

    GenServer.call(server, {:record, build})
  end

  @doc """
  The spec of the scheduler that builds the archive of `options[:server]`.
  The other options go to `GobusgoWeb.RouteStopTiles.Build.run/1`. The spec
  passes `Gobusgo.Scheduler.assert_spec/1`.
  """
  @spec spec(Keyword.t()) :: Scheduler.spec()
  def spec(options) when is_list(options) do
    spec = %{
      name: GobusgoWeb.RouteStopTilesScheduler,
      run: fn -> Build.run(options) end,
      cadence: %{policy: {:fixed, @check_interval_ms}, signals: &no_signals/0},
      deadline_ms: @run_deadline_ms
    }

    Scheduler.assert_spec(spec)
    spec
  end

  defp no_signals, do: %{}

  @impl GenServer
  def init(%{provider_ids: []}), do: {:ok, %{destination: nil, built: nil}}

  def init(%{provider_ids: [_id | _rest]} = source) do
    {:ok, %{destination: nil, built: nil}, {:continue, {:discover, source}}}
  end

  # The process hibernates once it has read the archive, which frees the
  # archive's bytes.
  @impl GenServer
  def handle_continue({:discover, source}, state) do
    case newest_stored(source.read_options) do
      {:ok, %{destination: destination, provider_ids: named_ids}} ->
        {:noreply, adopted(destination, named_ids -- source.provider_ids, state), :hibernate}

      :none ->
        {:noreply, state}

      {:error, reason} ->
        Logger.warning("Route stop tiles discovery failed", reason: inspect(reason))
        {:noreply, state, :hibernate}
    end
  end

  defp newest_stored(read_options) do
    request = %{prefix: @prefix <> "/", limit: 1, order: :descending, cursor: nil}

    with {:ok, %{destinations: [destination]}} <- Reader.discover(request, read_options),
         {:ok, archive} <- Reader.read(destination, read_options),
         {:ok, provider_ids} <- named_provider_ids(archive) do
      {:ok, %{destination: destination, provider_ids: provider_ids}}
    else
      {:ok, %{destinations: []}} -> :none
      {:error, reason} -> {:error, reason}
    end
  end

  defp named_provider_ids(archive) do
    case ArchiveProviders.ids(archive) do
      :none_named -> {:ok, [@unnamed_provider_id]}
      ids_or_error -> ids_or_error
    end
  end

  defp adopted(destination, [], state),
    do: %{state | destination: destination, built: discovered_build(destination)}

  defp adopted(destination, unserved_ids, state) do
    Logger.info("Route stop tiles not adopted",
      destination: destination,
      unserved_ids: unserved_ids
    )

    state
  end

  @impl GenServer
  def handle_call(:current_destination, _from, state), do: {:reply, state.destination, state}
  def handle_call(:built, _from, state), do: {:reply, state.built, state}

  def handle_call({:record, %{destination: destination} = build}, _from, state) do
    built = Map.take(build, [:content_sha256, :built_at])
    {:reply, :ok, %{state | destination: destination, built: built}}
  end

  # What a discovered archive was built from, when its name says.
  defp discovered_build(destination) do
    with {:ok, built_at} <- built_at(destination),
         {:ok, content_sha256} <- content_sha256(destination) do
      %{content_sha256: content_sha256, built_at: built_at}
    else
      :unrecognized -> nil
    end
  end
end
