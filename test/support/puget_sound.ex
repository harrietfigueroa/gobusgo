defmodule Gobusgo.Test.PugetSound do
  @moduledoc """
  A fixed evening of Puget Sound: the stored responses under
  `test/fixtures/puget_sound/responses/`, laid out as the local store lays
  them out, and the global views filled from them by the processors. The
  responses under `test/fixtures/puget_sound/timetable_responses/` add the
  route schedules of two service dates and the path of one more route.

  The responses are synthetic and in the form the recorders store, so each
  file's name and its `meta` carry the hash of its data, and a file edited by
  hand fails to process with `:hash_mismatch`.

  The files under `test/fixtures/puget_sound/expected/` hold what the
  application makes of the responses, which `assert_same/2` compares.
  """

  import ExUnit.Assertions

  alias Gobusgo.OneBusAway.AgencyBatch
  alias Gobusgo.OneBusAway.ArrivalBatch
  alias Gobusgo.OneBusAway.RouteBatch
  alias Gobusgo.OneBusAway.RoutePathBatch
  alias Gobusgo.OneBusAway.RouteScheduleBatch
  alias Gobusgo.OneBusAway.RouteScheduleView
  alias Gobusgo.OneBusAway.VehicleBatch
  alias Gobusgo.Test.TransitSeeds

  @directory Path.expand("../fixtures/puget_sound", __DIR__)
  @responses_directory Path.join(@directory, "responses")
  @timetable_directory Path.join(@directory, "timetable_responses")
  @expected_directory Path.join(@directory, "expected")

  # The processor of the responses under each directory of the store.
  @processors %{
    "agencies-with-coverage" => AgencyBatch,
    "arrivals-and-departures-for-stop" => ArrivalBatch,
    "routes-for-agency" => RouteBatch,
    "schedule-for-route" => RouteScheduleBatch,
    "stops-for-route" => RoutePathBatch,
    "vehicles-for-agency" => VehicleBatch
  }

  @doc "The time the fixture is read at, 60 seconds after its last response."
  @spec now() :: DateTime.t()
  def now, do: ~U[2026-10-03 00:06:30Z]

  @doc """
  Empties the global views and fills them with every stored response of the
  evening. The views that drop a fetch by its age read `now/0` as their clock
  until the test exits, when every view is emptied again. The views are
  global, so a test that calls this does not run concurrently with others.
  """
  @spec fill_views() :: :ok
  def fill_views do
    :ok = restart_views()
    ExUnit.Callbacks.on_exit(&restart_views/0)
    :ok = fix_clocks()
    process_all(@responses_directory)
  end

  @doc """
  Fills the global views as `fill_views/0` does, and then with the
  timetable's responses.
  """
  @spec fill_timetable_views() :: :ok
  def fill_timetable_views do
    :ok = fill_views()
    process_all(@timetable_directory)
  end

  @doc "The content of the expected file `name`."
  @spec read_expected(String.t()) :: binary()
  def read_expected(name), do: File.read!(Path.join(@expected_directory, name))

  @doc "Writes `content` as the expected file `name`."
  @spec write_expected(String.t(), binary()) :: :ok
  def write_expected(name, content) do
    File.mkdir_p!(@expected_directory)
    File.write!(Path.join(@expected_directory, name), content)
  end

  @doc "Writes `value` as indented JSON, whose diff reads line by line."
  @spec write_expected_json(String.t(), term()) :: :ok
  def write_expected_json(name, value) do
    formatted = value |> JSON.encode!() |> JSON.decode!() |> :json.format(&format_value/3)
    write_expected(name, IO.iodata_to_binary(formatted))
  end

  defp format_value(nil, _encode, _state), do: "null"
  defp format_value(value, encode, state), do: :json.format_value(value, encode, state)

  @doc """
  Asserts that `value` is what the expected file `name` holds. The decoded
  JSON is compared strictly, so a whole number and a float differ and a
  failure shows the difference by field.
  """
  @spec assert_same(term(), String.t()) :: true
  def assert_same(value, name) do
    assert value |> JSON.encode!() |> JSON.decode!() === JSON.decode!(read_expected(name))
  end

  defp restart_views do
    :ok = TransitSeeds.restart_views()
    :ok = Supervisor.terminate_child(Gobusgo.Supervisor, RouteScheduleView)
    {:ok, _pid} = Supervisor.restart_child(Gobusgo.Supervisor, RouteScheduleView)
    :ok
  end

  defp process_all(directory) do
    paths = Path.wildcard(Path.join(directory, "raw/oba/**/*.json"))
    assert paths != []
    Enum.each(paths, &process(Path.relative_to(&1, directory), directory))
  end

  defp process(destination, directory) do
    ["raw", "oba", dataset | _rest] = Path.split(destination)
    processor = Map.fetch!(@processors, dataset)

    assert {:ok, _result} =
             processor.process(destination, read_options: [base_dir: directory])
  end

  # Runs each expiring view under the test's supervisor with the fixture's
  # clock, in place of the application's child of the same name. The test's
  # supervisor stops before the `on_exit` callback restarts that child.
  defp fix_clocks do
    for {id, _pid, _type, _modules} <- Supervisor.which_children(Gobusgo.Supervisor),
        {:ok, spec} = :supervisor.get_childspec(Gobusgo.Supervisor, id),
        expiring?(spec) do
      %{start: {module, function, [options]}} = spec
      :ok = Supervisor.terminate_child(Gobusgo.Supervisor, id)
      options = Keyword.put(options, :clock, &now/0)
      ExUnit.Callbacks.start_supervised!(%{spec | start: {module, function, [options]}})
    end

    :ok
  end

  defp expiring?(%{start: {_module, _function, [options]}}) do
    Keyword.keyword?(options) and Keyword.get(options, :fetch_age_ms_max) != nil
  end

  defp expiring?(_spec), do: false
end
