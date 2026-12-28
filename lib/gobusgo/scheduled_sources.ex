defmodule Gobusgo.ScheduledSources do
  @moduledoc """
  The scheduler specs and the view rebuilds an instance runs, decided from
  the region it serves, whether its sources are scheduled, and its
  settings. Everything here is pure: a spec names the processes its runs
  reach, and building one starts nothing, so the decision is checked
  without starting the application.
  """

  alias Gobusgo.Addresses
  alias Gobusgo.Addresses.Build
  alias Gobusgo.Assert
  alias Gobusgo.Config
  alias Gobusgo.Credits
  alias Gobusgo.Credits.Entry
  alias Gobusgo.Demand
  alias Gobusgo.Gbfs.Systems
  alias Gobusgo.Gbfs.VehicleStatusCycle
  alias Gobusgo.Gbfs.VehicleStatusRetention
  alias Gobusgo.Gbfs.VehicleStatusView
  alias Gobusgo.Gbfs.VehicleTiles
  alias Gobusgo.Gbfs.VehicleTypesCycle
  alias Gobusgo.Gtfs.FeedCycle
  alias Gobusgo.Gtfs.FeedRebuild
  alias Gobusgo.Gtfs.Feeds
  alias Gobusgo.OneBusAway.RouteRebuild
  alias Gobusgo.OneBusAway.RouteScheduleRebuild
  alias Gobusgo.OneBusAway.Sources
  alias Gobusgo.Region
  alias Gobusgo.RetentionPolicy
  alias Gobusgo.Scheduler

  @one_bus_away_provider_id "onebusaway"

  @typedoc """
  What became of the OneBusAway sources: `:scheduled`; `:not_scheduled`,
  where the sources are not scheduled or the region runs no OneBusAway; or
  `{:missing_setting, key}`, where the region runs OneBusAway and the
  setting `key` is absent.
  """
  @type one_bus_away_outcome ::
          :scheduled | :not_scheduled | {:missing_setting, :base_url | :api_key}

  @typedoc "A rebuild's module, with the options it takes beside those every rebuild takes."
  @type rebuild :: module() | {module(), Keyword.t()}

  @type input :: %{
          region: Region.t(),
          scheduled: boolean(),
          one_bus_away: {:ok, Config.OneBusAway.t()} | {:error, Config.one_bus_away_error()},
          shared_vehicles: Config.shared_vehicles(),
          storage: Config.storage()
        }

  @doc """
  The specs of every source `input` schedules, in the order their
  schedulers start, the rebuilds that fill the views from what is stored, in
  the order they start, and what became of the OneBusAway sources. The
  providers the region serves, as `Gobusgo.Credits` decides, say whether the
  OneBusAway sources and rebuilds, the GTFS feeds and their rebuild, and the
  Lime Seattle GBFS sources run, and which counties' addresses are built; the
  route and stop tiles, the routing snapshots, and the cleanup of local
  content run in every region. The OneBusAway rebuilds run in a region that
  serves OneBusAway whether or not its settings are present. A region that lists
  the provider of the shared vehicles and does not serve it runs one source
  for it, which deletes every file stored of it. Nothing runs where the
  sources are not scheduled.

  Raises where a source reads a provider that is not listed, and where the
  region serves a provider no source reads, whatever `scheduled` is.
  """
  @spec plan(input()) :: %{
          specs: [Scheduler.spec()],
          rebuilds: [rebuild()],
          one_bus_away: one_bus_away_outcome()
        }
  def plan(%{region: %Region{} = region, scheduled: false}) do
    :ok = assert_sources(region)
    %{specs: [], rebuilds: [], one_bus_away: :not_scheduled}
  end

  def plan(%{region: %Region{} = region, scheduled: true} = input) do
    :ok = assert_sources(region)
    is_one_bus_away_served = Credits.serves?(region, :one_bus_away)

    %{specs: one_bus_away_specs, outcome: one_bus_away} =
      one_bus_away_specs(is_one_bus_away_served, input.one_bus_away)

    is_gtfs_served = Credits.serves?(region, :gtfs)

    specs =
      one_bus_away_specs ++
        gtfs_specs(is_gtfs_served, region) ++
        gbfs_specs(shared_vehicle_use(region), input.shared_vehicles) ++
        [tile_spec(region), routing_spec(region)] ++
        address_specs(address_sources(region)) ++ cleanup_specs(input.storage)

    names = Enum.map(specs, & &1.name)

    Assert.condition(
      names == Enum.uniq(names),
      "spec names must be unique, got: #{inspect(names)}"
    )

    %{
      specs: specs,
      rebuilds:
        one_bus_away_rebuilds(is_one_bus_away_served) ++ gtfs_rebuilds(is_gtfs_served, region),
      one_bus_away: one_bus_away
    }
  end

  @doc "The identifiers of the providers the sources of each source family read."
  @spec provider_ids() :: %{Entry.source_family() => [String.t(), ...]}
  def provider_ids do
    system_provider_ids = Enum.map(Systems.all(), & &1.provider_id)

    %{
      one_bus_away: [@one_bus_away_provider_id],
      gtfs: Enum.map(Feeds.all(), & &1.id),
      lime_seattle: Enum.uniq(system_provider_ids),
      county_addresses: Build.county_ids()
    }
  end

  defp assert_sources(region) do
    provider_ids = provider_ids()
    Enum.each(provider_ids, fn {family, ids} -> Credits.assert_listed(family, ids) end)

    Enum.each(Credits.served(region), fn %Entry{id: id, source_family: family} ->
      read_ids = Map.get(provider_ids, family, [])
      Assert.condition(id in read_ids, "no source of #{family} reads the provider #{id}")
    end)
  end

  # A region that serves OneBusAway needs its settings, and runs none of its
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

  # The feeds are public downloads, so they need no setting. The cycle and the
  # rebuild ask the region which of them it serves.
  defp gtfs_specs(false, _region), do: []

  defp gtfs_specs(true, region) do
    [
      FeedCycle.spec(region: region, task_supervisor: Gobusgo.IngestionTaskSupervisor)
    ]
  end

  defp gtfs_rebuilds(false, _region), do: []
  defp gtfs_rebuilds(true, region), do: [{FeedRebuild, region: region}]

  defp shared_vehicle_use(%Region{providers: providers} = region) do
    is_served = Credits.serves?(region, :lime_seattle)
    is_listed = Enum.any?(providers, &(&1.source_family == :lime_seattle))

    cond do
      is_served -> :served
      is_listed -> :not_served
      true -> :not_listed
    end
  end

  # The GBFS feeds are public, so their sources need no settings. The
  # retention source deletes the stored shared vehicle files whether or not
  # the shared vehicle source is paused. Where the provider is not served it
  # deletes every one of them on each run, since an instance of the region
  # that still serves it can store more after this one starts.
  defp gbfs_specs(:not_listed, _shared_vehicles), do: []

  defp gbfs_specs(:not_served, _shared_vehicles),
    do: [VehicleStatusRetention.spec(deletion_age_ms: 0)]

  defp gbfs_specs(:served, shared_vehicles) do
    [
      VehicleTypesCycle.spec([]),
      VehicleStatusCycle.spec(shared_vehicles,
        demand: Demand,
        cycle_options: [view: VehicleStatusView, tile_options: [server: VehicleTiles]]
      ),
      VehicleStatusRetention.spec([])
    ]
  end

  # The files built from the views name the providers the region serves.
  defp tile_spec(region) do
    GobusgoWeb.RouteStopTiles.spec(
      server: GobusgoWeb.RouteStopTiles,
      providers: Credits.served_transit(region)
    )
  end

  defp routing_spec(region) do
    Gobusgo.Routing.Snapshots.spec(
      server: Gobusgo.Routing.Snapshots,
      providers: Credits.served_transit(region)
    )
  end

  defp address_sources(region) do
    served_ids = Enum.map(Credits.served_by(region, :county_addresses), & &1.id)
    Enum.filter(Build.sources(), &(Build.county_id(&1) in served_ids))
  end

  # The counties' address points are a public download, so the build needs
  # no setting.
  defp address_specs([]), do: []
  defp address_specs(sources), do: [Addresses.spec(server: Addresses, sources: sources)]

  # A bucket expires its own objects by its lifecycle rules.
  defp cleanup_specs(:local), do: [RetentionPolicy.cleanup_spec([])]
  defp cleanup_specs(%{bucket: _bucket}), do: []
end
