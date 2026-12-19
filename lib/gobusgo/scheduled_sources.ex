defmodule Gobusgo.ScheduledSources do
  @moduledoc """
  The scheduler specs and the view rebuilds an instance runs, decided from
  the region it serves, whether its sources are scheduled, and its
  settings. Everything here is pure: a spec names the processes its runs
  reach, and building one starts nothing, so the decision is checked
  without starting the application.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Config
  alias Gobusgo.Demand
  alias Gobusgo.Gbfs.VehicleStatusCycle
  alias Gobusgo.Gbfs.VehicleStatusRetention
  alias Gobusgo.Gbfs.VehicleStatusView
  alias Gobusgo.Gbfs.VehicleTiles
  alias Gobusgo.Gbfs.VehicleTypesCycle
  alias Gobusgo.OneBusAway.RouteRebuild
  alias Gobusgo.OneBusAway.RouteScheduleRebuild
  alias Gobusgo.OneBusAway.Sources
  alias Gobusgo.Region
  alias Gobusgo.RetentionPolicy
  alias Gobusgo.Scheduler

  @typedoc """
  What became of the OneBusAway sources: `:scheduled`; `:not_scheduled`,
  where the sources are not scheduled or the region runs no OneBusAway; or
  `{:missing_setting, key}`, where the region runs OneBusAway and the
  setting `key` is absent.
  """
  @type one_bus_away_outcome ::
          :scheduled | :not_scheduled | {:missing_setting, :base_url | :api_key}

  @type input :: %{
          region: Region.t(),
          scheduled: boolean(),
          one_bus_away: {:ok, Config.OneBusAway.t()} | {:error, Config.one_bus_away_error()},
          shared_vehicles: Config.shared_vehicles(),
          storage: Config.storage()
        }

  @doc """
  The specs of every source `input` schedules, in the order their
  schedulers start, the rebuild modules that fill the OneBusAway views from
  the stored responses, in the order they start, and what became of the
  OneBusAway sources. The region's source families decide whether the
  OneBusAway sources and rebuilds, the Lime Seattle GBFS, and the county
  address sources run; the route and stop tiles, the routing snapshots, and
  the cleanup of local content run in every region. The rebuilds run in a
  region that runs OneBusAway whether or not its settings are present.
  Nothing runs where the sources are not scheduled.
  """
  @spec plan(input()) :: %{
          specs: [Scheduler.spec()],
          rebuilds: [module()],
          one_bus_away: one_bus_away_outcome()
        }
  def plan(%{region: %Region{}, scheduled: false}) do
    %{specs: [], rebuilds: [], one_bus_away: :not_scheduled}
  end

  def plan(%{region: %Region{source_families: families}, scheduled: true} = input) do
    Assert.condition(
      Enum.all?(families, &(&1 in Region.source_families())),
      "every source family is one of #{inspect(Region.source_families())}, got: #{inspect(families)}"
    )

    %{specs: one_bus_away_specs, outcome: one_bus_away} =
      one_bus_away_specs(:one_bus_away in families, input.one_bus_away)

    specs =
      one_bus_away_specs ++
        gbfs_specs(:lime_seattle in families, input.shared_vehicles) ++
        [tile_spec(), routing_spec()] ++
        address_specs(:county_addresses in families) ++ cleanup_specs(input.storage)

    names = Enum.map(specs, & &1.name)

    Assert.condition(
      names == Enum.uniq(names),
      "spec names must be unique, got: #{inspect(names)}"
    )

    %{
      specs: specs,
      rebuilds: one_bus_away_rebuilds(:one_bus_away in families),
      one_bus_away: one_bus_away
    }
  end

  # A region that runs OneBusAway needs its settings, and runs none of its
  # sources without them.
  defp one_bus_away_specs(false, _settings), do: %{specs: [], outcome: :not_scheduled}

  defp one_bus_away_specs(true, {:error, {:missing, key}}),
    do: %{specs: [], outcome: {:missing_setting, key}}

  defp one_bus_away_specs(true, {:ok, settings}) do
    specs =
      Sources.specs(settings,
        demand: Demand,
        vehicle_cycle_options: [task_supervisor: Gobusgo.IngestionTaskSupervisor],
        route_cycle_options: [task_supervisor: Gobusgo.IngestionTaskSupervisor],
        route_schedule_cycle_options: [task_supervisor: Gobusgo.IngestionTaskSupervisor],
        arrival_cycle_options: [task_supervisor: Gobusgo.IngestionTaskSupervisor]
      )

    %{specs: specs, outcome: :scheduled}
  end

  defp one_bus_away_rebuilds(false), do: []
  defp one_bus_away_rebuilds(true), do: [RouteRebuild, RouteScheduleRebuild]

  # The GBFS feeds are public, so their sources need no settings. The
  # retention source deletes the stored shared vehicle files whether or not
  # the shared vehicle source is paused.
  defp gbfs_specs(false, _shared_vehicles), do: []

  defp gbfs_specs(true, shared_vehicles) do
    [
      VehicleTypesCycle.spec([]),
      VehicleStatusCycle.spec(shared_vehicles,
        demand: Demand,
        cycle_options: [view: VehicleStatusView, tile_options: [server: VehicleTiles]]
      ),
      VehicleStatusRetention.spec([])
    ]
  end

  defp tile_spec, do: GobusgoWeb.RouteStopTiles.spec(server: GobusgoWeb.RouteStopTiles)
  defp routing_spec, do: Gobusgo.Routing.Snapshots.spec(server: Gobusgo.Routing.Snapshots)

  # The counties' address points are a public download, so the build needs
  # no setting.
  defp address_specs(false), do: []
  defp address_specs(true), do: [Gobusgo.Addresses.spec(server: Gobusgo.Addresses)]

  # A bucket expires its own objects by its lifecycle rules.
  defp cleanup_specs(:local), do: [RetentionPolicy.cleanup_spec([])]
  defp cleanup_specs(%{bucket: _bucket}), do: []
end
