defmodule Gobusgo.Application do
  @moduledoc false
  use Application

  require Logger

  alias Gobusgo.Assert
  alias Gobusgo.Config
  alias Gobusgo.Credits
  alias Gobusgo.Demand
  alias Gobusgo.Gbfs.VehicleStatusView
  alias Gobusgo.Gbfs.VehicleTiles
  alias Gobusgo.Gbfs.VehicleTypeRecords
  alias Gobusgo.Gtfs.FeedProgress
  alias Gobusgo.HighScores
  alias Gobusgo.OneBusAway.RequestGate
  alias Gobusgo.Region
  alias Gobusgo.S3.Credentials
  alias Gobusgo.ScheduledSources
  alias Gobusgo.Scheduler
  alias Gobusgo.Transit.AgencyView
  alias Gobusgo.Transit.AlertRecords
  alias Gobusgo.Transit.ArrivalRecords
  alias Gobusgo.Transit.DemandKey
  alias Gobusgo.Transit.FetchView
  alias Gobusgo.Transit.RoutePathRecords
  alias Gobusgo.Transit.RouteRecords
  alias Gobusgo.Transit.RouteScheduleView
  alias Gobusgo.Transit.StopView
  alias Gobusgo.Transit.VehicleView
  alias Gobusgo.Usage

  @ingestion_task_count_max 12
  @restart_count_max 3
  @restart_window_seconds 5

  # 48 random bytes encode to the 64 characters a session secret needs.
  @generated_secret_byte_count 48

  # The two route views are fetch views under these names: the routes of
  # each agency, and the paths of each route.
  @route_view Gobusgo.Transit.RouteView
  @route_path_view Gobusgo.Transit.RoutePathView
  @route_view_agency_count_max 64
  @route_path_view_route_count_max 5_000

  # The stop view holds the stops of as many routes as the path view holds
  # paths. The 391 routes of 2026-10-05 reference 13,026 stops.
  @stop_view_stop_count_max 100_000

  # The arrivals view is a fetch view of the arrivals at each stop. It drops
  # a fetch five minutes after the end of the fetch's horizon, when every
  # arrival in it is past its scheduled time.
  @arrival_view Gobusgo.Transit.ArrivalView
  @arrival_view_stop_count_max 2_000
  @arrival_view_fetch_age_ms_max ArrivalRecords.horizon_ms() + 5 * 60 * 1_000

  # The alert views are fetch views of the alerts of each agency and of each
  # stop. The stop view has the arrivals view's bounds, so a stop's alerts
  # expire at the age its arrivals do.
  @agency_alert_view Gobusgo.Transit.AgencyAlertView
  @agency_alert_view_agency_count_max 64
  @stop_alert_view Gobusgo.Transit.StopAlertView

  # The shared vehicle view holds the newest fetch of each GBFS system.
  @vehicle_status_view_system_count_max 8
  # The vehicle type view is a fetch view of each GBFS system's vehicle
  # types at each version that publishes them.
  @vehicle_type_view Gobusgo.Gbfs.VehicleTypeView
  @vehicle_type_view_id_count_max 32

  @impl Application
  def start(_type, _args) do
    with {:ok, %{ip: ip, port: port}} <- Config.http(),
         {:ok, configured_secret} <- Config.secret_key_base(),
         {:ok, public_host} <- Config.public_host(),
         {:ok, %{scheduled: scheduled}} <- Config.ingestion(),
         {:ok, %{recorded: recorded}} <- Config.usage(),
         {:ok, %{kept: kept}} <- Config.high_scores(),
         {:ok, shared_vehicles} <- Config.shared_vehicles(),
         {:ok, _vehicle_motion} <- Config.vehicle_motion(),
         {:ok, storage} <- Config.storage(),
         {:ok, _basemap} <- Config.basemap(),
         {:ok, _tiles} <- Config.tiles(),
         {:ok, _routing} <- Config.routing(),
         {:ok, _shared_vehicle_tiles} <- Config.shared_vehicle_tiles(),
         {:ok, _revision} <- Config.revision(),
         {:ok, _donation_url} <- Config.donation_url(),
         {:ok, _file_origin} <- Config.file_origin(),
         {:ok, _walk_basis} <- Config.walk_basis(),
         {:ok, region} <- Config.region() do
      %{specs: specs, rebuilds: rebuilds, one_bus_away: one_bus_away} =
        ScheduledSources.plan(%{
          region: region,
          scheduled: scheduled,
          one_bus_away: Config.one_bus_away(),
          shared_vehicles: shared_vehicles,
          storage: storage
        })

      :ok = log_one_bus_away(one_bus_away)
      :ok = log_providers(region)

      # A scheduler starts its runs under the task supervisor, so the task
      # supervisor starts before the schedulers and stops after them. Every
      # run's requests take their permits from the gate, which starts first.
      # The rebuilds fill the views before the first cycles read them, and the
      # endpoint starts before them, so the health check answers while they
      # run.
      children =
        [{Phoenix.PubSub, name: Gobusgo.PubSub}] ++
          storage_children(storage) ++
          [
            {AgencyView, name: AgencyView, pubsub: Gobusgo.PubSub},
            {VehicleView, name: VehicleView, pubsub: Gobusgo.PubSub},
            {FetchView,
             name: @route_view,
             pubsub: Gobusgo.PubSub,
             records: RouteRecords,
             id_count_max: @route_view_agency_count_max},
            {FetchView,
             name: @route_path_view,
             pubsub: Gobusgo.PubSub,
             records: RoutePathRecords,
             id_count_max: @route_path_view_route_count_max},
            {StopView,
             name: StopView,
             pubsub: Gobusgo.PubSub,
             route_count_max: @route_path_view_route_count_max,
             stop_count_max: @stop_view_stop_count_max},
            {RouteScheduleView,
             name: RouteScheduleView, route_count_max: @route_path_view_route_count_max},
            {FetchView,
             name: @arrival_view,
             pubsub: Gobusgo.PubSub,
             records: ArrivalRecords,
             id_count_max: @arrival_view_stop_count_max,
             fetch_age_ms_max: @arrival_view_fetch_age_ms_max},
            {FetchView,
             name: @agency_alert_view,
             pubsub: Gobusgo.PubSub,
             records: {AlertRecords, :agency},
             id_count_max: @agency_alert_view_agency_count_max},
            {FetchView,
             name: @stop_alert_view,
             pubsub: Gobusgo.PubSub,
             records: {AlertRecords, :stop},
             id_count_max: @arrival_view_stop_count_max,
             fetch_age_ms_max: @arrival_view_fetch_age_ms_max},
            {VehicleStatusView,
             name: VehicleStatusView,
             pubsub: Gobusgo.PubSub,
             system_count_max: @vehicle_status_view_system_count_max},
            {FetchView,
             name: @vehicle_type_view,
             pubsub: Gobusgo.PubSub,
             records: VehicleTypeRecords,
             id_count_max: @vehicle_type_view_id_count_max},
            {VehicleTiles, name: VehicleTiles, pubsub: Gobusgo.PubSub},
            {FeedProgress, name: FeedProgress},
            {Demand,
             name: Demand,
             datasets: DemandKey.datasets() ++ Gobusgo.Gbfs.DemandKey.datasets(),
             holder_item_count_max: GobusgoWeb.VehicleLive.OpenStops.open_count_max()}
          ] ++
          usage_children(recorded) ++
          high_score_children(kept, region) ++
          pace_children(scheduled) ++
          [
            {RequestGate, name: RequestGate},
            {Task.Supervisor,
             name: Gobusgo.IngestionTaskSupervisor, max_children: @ingestion_task_count_max},
            {GobusgoWeb.RouteStopTiles,
             name: GobusgoWeb.RouteStopTiles,
             provider_ids: Enum.map(Credits.served_transit(region), & &1.id)},
            {Gobusgo.Routing.Snapshots, name: Gobusgo.Routing.Snapshots},
            {Gobusgo.Addresses,
             name: Gobusgo.Addresses,
             county_ids: Enum.map(Credits.served_by(region, :county_addresses), & &1.id)},
            {GobusgoWeb.Mcp.AnswerCache, name: GobusgoWeb.Mcp.AnswerCache},
            {GobusgoWeb.Mcp.StopHolds, name: GobusgoWeb.Mcp.StopHolds},
            {GobusgoWeb.Endpoint,
             [http: [ip: ip, port: port], secret_key_base: configured_secret || generate_secret()] ++
               GobusgoWeb.PublicHost.endpoint_options(public_host)}
          ] ++
          rebuild_children(rebuilds) ++ [scheduler_supervisor(specs)]

      Supervisor.start_link(children,
        strategy: :one_for_one,
        max_restarts: @restart_count_max,
        max_seconds: @restart_window_seconds,
        name: Gobusgo.Supervisor
      )
    else
      {:error, {:invalid, :region_name}} ->
        {:error, {:invalid_setting, :region_name, accepted: Config.region_name_texts()}}

      {:error, {:invalid, key}} ->
        {:error, {:invalid_setting, key}}

      {:error, {:missing, key}} ->
        {:error, {:missing_setting, key}}
    end
  end

  # The credentials start before everything that stores and stop after it:
  # the usage recorder writes its last file as it shuts down.
  defp storage_children(:local), do: []

  defp storage_children(%{credentials: source}) do
    [{Credentials, name: Credentials, source: source}]
  end

  defp rebuild_children(rebuilds) do
    for rebuild <- rebuilds, do: rebuild_child(rebuild)
  end

  defp rebuild_child({module, options}),
    do: {module, [task_supervisor: Gobusgo.IngestionTaskSupervisor] ++ options}

  defp rebuild_child(module), do: rebuild_child({module, []})

  # The recorder starts before the endpoint and stops after it, so the
  # connections the endpoint's shutdown ends are in the recorder's last file.
  defp usage_children(true), do: [{Usage, name: Usage}]
  defp usage_children(false), do: []

  # The lists are read through the storage the credentials above open, in
  # tasks the start does not wait for, and the endpoint starts after their
  # table exists.
  defp high_score_children(true, %Region{time_zone: time_zone}) do
    [{HighScores.Supervisor, name: HighScores, time_zone: time_zone}]
  end

  defp high_score_children(false, _region), do: []

  # The pace table writes its day through the storage the credentials above
  # open, so it starts after them and stops before them.
  defp pace_children(true), do: [{Gobusgo.Pace, name: Gobusgo.Pace}]
  defp pace_children(false), do: []

  defp generate_secret do
    @generated_secret_byte_count |> :crypto.strong_rand_bytes() |> Base.encode64()
  end

  defp log_one_bus_away({:missing_setting, key}) do
    Logger.warning("OneBusAway sources not scheduled", missing_setting: key)
  end

  defp log_one_bus_away(:scheduled), do: :ok
  defp log_one_bus_away(:not_scheduled), do: :ok

  defp log_providers(%Region{name: region_name, providers: providers} = region) do
    served_ids = Enum.map(Credits.served(region), & &1.id)
    transit_ids = for %{kind: :transit, id: id} <- providers, do: id
    source_ids = for %{source_family: family, id: id} <- providers, family != nil, do: id

    Logger.info("Providers decided",
      region_name: region_name,
      served_ids: served_ids,
      unserved_ids: Enum.uniq(transit_ids ++ source_ids) -- served_ids
    )
  end

  defp scheduler_supervisor(specs) do
    # One run is in flight per source, so the sources fit the task supervisor.
    Assert.condition(
      length(specs) <= @ingestion_task_count_max,
      "at most #{@ingestion_task_count_max} sources, got: #{length(specs)}"
    )

    children =
      for spec <- specs do
        {Scheduler, spec: spec, task_supervisor: Gobusgo.IngestionTaskSupervisor}
      end

    %{
      id: Gobusgo.SchedulerSupervisor,
      type: :supervisor,
      start:
        {Supervisor, :start_link,
         [
           children,
           [
             strategy: :one_for_one,
             max_restarts: @restart_count_max,
             max_seconds: @restart_window_seconds,
             name: Gobusgo.SchedulerSupervisor
           ]
         ]}
    }
  end
end
