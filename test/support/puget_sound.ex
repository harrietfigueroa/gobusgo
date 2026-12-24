defmodule Gobusgo.Test.PugetSound do
  @moduledoc """
  A fixed evening of Puget Sound: the stored responses under
  `test/fixtures/puget_sound/responses/`, laid out as the local store lays
  them out, and the global views filled from them by the processors.

  The responses are synthetic and in the form the recorders store, so each
  file's name and its `meta` carry the hash of its data, and a file edited by
  hand fails to process with `:hash_mismatch`.
  """

  import ExUnit.Assertions

  alias Gobusgo.OneBusAway.AgencyBatch
  alias Gobusgo.OneBusAway.ArrivalBatch
  alias Gobusgo.OneBusAway.RouteBatch
  alias Gobusgo.OneBusAway.RoutePathBatch
  alias Gobusgo.OneBusAway.VehicleBatch
  alias Gobusgo.Test.TransitSeeds

  @directory Path.expand("../fixtures/puget_sound", __DIR__)
  @responses_directory Path.join(@directory, "responses")

  # The processor of the responses under each directory of the store.
  @processors %{
    "agencies-with-coverage" => AgencyBatch,
    "arrivals-and-departures-for-stop" => ArrivalBatch,
    "routes-for-agency" => RouteBatch,
    "stops-for-route" => RoutePathBatch,
    "vehicles-for-agency" => VehicleBatch
  }

  @doc "The directory of the fixture's responses and expected files."
  @spec directory() :: String.t()
  def directory, do: @directory

  @doc "The time the fixture is read at, 60 seconds after its last response."
  @spec now() :: DateTime.t()
  def now, do: ~U[2026-10-03 00:06:30Z]

  @doc """
  Empties the global views and fills them with every stored response. The
  views that drop a fetch by its age read `now/0` as their clock until the
  test exits, when every view is emptied again. The views are global, so a
  test that calls this does not run concurrently with others.
  """
  @spec fill_views() :: :ok
  def fill_views do
    :ok = TransitSeeds.restart_views()
    ExUnit.Callbacks.on_exit(&TransitSeeds.restart_views/0)
    :ok = fix_clocks()

    destinations = destinations()
    assert destinations != []
    Enum.each(destinations, &process/1)
  end

  defp destinations do
    for path <- Path.wildcard(Path.join(@responses_directory, "raw/oba/**/*.json")) do
      Path.relative_to(path, @responses_directory)
    end
  end

  defp process(destination) do
    ["raw", "oba", dataset | _rest] = Path.split(destination)
    processor = Map.fetch!(@processors, dataset)

    assert {:ok, _result} =
             processor.process(destination, read_options: [base_dir: @responses_directory])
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
