defmodule Gobusgo.Test.HighScoreStore do
  @moduledoc """
  A storage of a test's own for `Gobusgo.HighScores`, on the local backends
  or on the S3 backends over `Gobusgo.Test.FakeS3`, and the processes a test
  starts over it, on a clock the test moves.

  `local/1` and `s3/2` make a store. `start/2` starts the lists over it and
  `open/2` also waits until every list is read. Whatever a test waits for, it
  waits for with `await/1`, which returns the first truthy value.
  """

  import ExUnit.Callbacks, only: [start_supervised!: 2]

  alias Gobusgo.Deleter
  alias Gobusgo.HighScores
  alias Gobusgo.HighScores.Entry
  alias Gobusgo.HighScores.Lists
  alias Gobusgo.Reader
  alias Gobusgo.Test.FakeS3
  alias Gobusgo.Writer

  @poll_ms 2
  @poll_count_max 2_500
  @tick_interval_ms 5

  @type t :: %{
          read_options: Keyword.t(),
          write_options: Keyword.t(),
          delete_options: Keyword.t(),
          clock: pid()
        }

  @doc "A store of files under `base_dir`."
  @spec local(String.t()) :: t()
  def local(base_dir) do
    store(%{
      reader: [backend: Reader.LocalFile, base_dir: base_dir],
      writer: [backend: Writer.LocalFile, base_dir: base_dir],
      deleter: [backend: Deleter.LocalFile, base_dir: base_dir]
    })
  end

  @doc "A store of objects of `bucket` under the key prefix `prefix`."
  @spec s3(pid(), String.t()) :: t()
  def s3(bucket, prefix \\ "") do
    options = FakeS3.options(bucket, prefix)

    store(%{
      reader: [backend: Reader.S3] ++ options,
      writer: [backend: Writer.S3] ++ options,
      deleter: [backend: Deleter.S3] ++ options
    })
  end

  defp store(%{reader: reader, writer: writer, deleter: deleter}) do
    clock = start_supervised!({Agent, fn -> 0 end}, id: make_ref())
    %{read_options: reader, write_options: writer, delete_options: deleter, clock: clock}
  end

  @doc "Starts the lists over `store` and returns their name. `changes` replace options."
  @spec start(t(), Keyword.t()) :: atom()
  def start(store, changes \\ []) do
    options = Keyword.merge(options(store), changes)
    start_supervised!({HighScores.Supervisor, options}, id: options[:name])
    options[:name]
  end

  @doc "The options `start/2` starts the lists with, under a new name."
  @spec options(t()) :: Keyword.t()
  def options(%{clock: clock} = store) do
    [
      name: Module.concat(__MODULE__, "Lists#{System.unique_integer([:positive])}"),
      time_zone: "America/Los_Angeles",
      read_options: store.read_options,
      write_options: store.write_options,
      delete_options: store.delete_options,
      clock: fn -> ~U[2026-12-31 06:00:00Z] end,
      monotonic_time_ms: fn -> Agent.get(clock, & &1) end,
      jitter: fn -> 0.0 end,
      tick_interval_ms: @tick_interval_ms
    ]
  end

  @doc "Starts the lists as `start/2` does and waits until each is read."
  @spec open(t(), Keyword.t()) :: atom()
  def open(store, changes \\ []) do
    name = start(store, changes)
    await_open(name)
    name
  end

  @doc "Waits until every list of `name` is read."
  @spec await_open(atom()) :: true
  def await_open(name) do
    await(fn -> Enum.all?(HighScores.rows(name), &match?({_list, {:open, _rows}}, &1)) end)
  end

  @doc "Moves the clock of the lists over `store`."
  @spec advance(t(), pos_integer()) :: :ok
  def advance(%{clock: clock}, ms), do: Agent.update(clock, &(&1 + ms))

  @doc "Stores the file of `entry` in the list `list`."
  @spec put(t(), Lists.name(), Entry.t()) :: :ok
  def put(store, list, entry), do: put_content(store, Entry.file(list, entry))

  @doc "Stores `file` as it is."
  @spec put_content(t(), Entry.file()) :: :ok
  def put_content(%{write_options: options}, file), do: :ok = Writer.write(file, options)

  @doc "The destination of every file under `prefix`, in order."
  @spec destinations(t(), String.t()) :: [String.t()]
  def destinations(store, prefix \\ "high-scores/"), do: page(store, prefix, nil)

  defp page(%{read_options: options} = store, prefix, cursor) do
    request = %{prefix: prefix, limit: 100, order: :ascending, cursor: cursor}
    {:ok, %{destinations: destinations, cursor: next}} = Reader.discover(request, options)
    if next, do: destinations ++ page(store, prefix, next), else: destinations
  end

  @doc "The entry of the id `id` that the store holds a file of in the list `list`."
  @spec entry(t(), Lists.name(), Entry.id()) :: Entry.t()
  def entry(%{read_options: options}, list, id) do
    destination = Entry.destination(list, id)
    {:ok, content} = Reader.read(destination, options)
    {:ok, entry} = Entry.parse(list, %{destination: destination, content: content})
    entry
  end

  @doc "An entry id made of `number`."
  @spec id(non_neg_integer()) :: Entry.id()
  def id(number) do
    number |> Integer.to_string(16) |> String.downcase() |> String.pad_leading(32, "0")
  end

  @doc "Calls `fun` until it returns a truthy value, which is returned."
  @spec await((-> as_boolean(value))) :: value when value: term()
  def await(fun), do: await(fun, @poll_count_max)

  defp await(_fun, 0), do: raise("what the test waits for did not come")

  defp await(fun, count) do
    case fun.() do
      falsy when falsy in [false, nil] ->
        Process.sleep(@poll_ms)
        await(fun, count - 1)

      value ->
        value
    end
  end
end
