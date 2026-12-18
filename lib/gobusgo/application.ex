defmodule Gobusgo.Application do
  @moduledoc false
  use Application

  require Logger

  alias Gobusgo.Assert
  alias Gobusgo.Config
  alias Gobusgo.Demand
  alias Gobusgo.Gbfs.VehicleStatusView
  alias Gobusgo.Gbfs.VehicleTiles
  alias Gobusgo.Gbfs.VehicleTypeRecords
  alias Gobusgo.OneBusAway.AgencyView
  alias Gobusgo.OneBusAway.ArrivalBatch
  alias Gobusgo.OneBusAway.FetchView
  alias Gobusgo.OneBusAway.DemandKey
  alias Gobusgo.OneBusAway.RequestGate
  alias Gobusgo.OneBusAway.RouteBatch
  alias Gobusgo.OneBusAway.RoutePathBatch
  alias Gobusgo.OneBusAway.RouteRebuild
  alias Gobusgo.OneBusAway.RouteScheduleRebuild
  alias Gobusgo.OneBusAway.RouteScheduleView
  alias Gobusgo.OneBusAway.StopView
  alias Gobusgo.OneBusAway.VehicleBatch
  alias Gobusgo.OneBusAway.VehicleView
  alias Gobusgo.S3.Credentials
  alias Gobusgo.ScheduledSources
  alias Gobusgo.Scheduler
  alias Gobusgo.Usage

  @ingestion_task_count_max 12
  @restart_count_max 3
  @restart_window_seconds 5

  # 48 random bytes encode to the 64 characters a session secret needs.
  @generated_secret_byte_count 48

  # The two route views are fetch views under these names: the routes of
  # each agency, and the paths of each route.
  @route_view Gobusgo.OneBusAway.RouteView
  @route_path_view Gobusgo.OneBusAway.RoutePathView
  @route_view_agency_count_max 64
  @route_path_view_route_count_max 5_000

  # The stop view holds the stops of as many routes as the path view holds
  # paths. The 391 routes of 2026-10-05 reference 13,026 stops.
  @stop_view_stop_count_max 100_000

  # The arrivals view is a fetch view of the arrivals at each stop. A
  # response covers the 35 minutes after its fetch, so a fetch is of no use
  # five minutes after that.
  @arrival_view Gobusgo.OneBusAway.ArrivalView
  @arrival_view_stop_count_max 2_000
  @arrival_view_fetch_age_ms_max 40 * 60 * 1_000

  # The situation views are fetch views of the situations each response
  # references: those of each agency's vehicle fetch, and those of each
  # stop's arrivals fetch, which leave with the arrivals they came with.
  @vehicle_situation_view Gobusgo.OneBusAway.VehicleSituationView
  @vehicle_situation_view_agency_count_max 64
  @arrival_situation_view Gobusgo.OneBusAway.ArrivalSituationView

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
      %{specs: specs, one_bus_away: one_bus_away} =
        ScheduledSources.plan(%{
          region: region,
          scheduled: scheduled,
          one_bus_away: Config.one_bus_away(),
          shared_vehicles: shared_vehicles,
          storage: storage
        })

      :ok = log_one_bus_away(one_bus_away)

      # A scheduler starts its runs under the task supervisor, so the task
      # supervisor starts before the schedulers and stops after them. Every
      # run's requests take their permits from the gate, which starts first.
      # The rebuild fills the route views before the first route cycle reads
      # them, and the endpoint starts before it, so the health check answers
      # while it runs.
      children =
        [{Phoenix.PubSub, name: Gobusgo.PubSub}] ++
          storage_children(storage) ++
          [
            {AgencyView, name: AgencyView, pubsub: Gobusgo.PubSub},
            {VehicleView, name: VehicleView, pubsub: Gobusgo.PubSub},
            {FetchView,
             name: @route_view,
             pubsub: Gobusgo.PubSub,
             records: RouteBatch.Records,
             id_count_max: @route_view_agency_count_max},
            {FetchView,
             name: @route_path_view,
             pubsub: Gobusgo.PubSub,
             records: RoutePathBatch.Records,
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
             records: ArrivalBatch.Records,
             id_count_max: @arrival_view_stop_count_max,
             fetch_age_ms_max: @arrival_view_fetch_age_ms_max},
            {FetchView,
             name: @vehicle_situation_view,
             pubsub: Gobusgo.PubSub,
             records: VehicleBatch.SituationRecords,
             id_count_max: @vehicle_situation_view_agency_count_max},
            {FetchView,
             name: @arrival_situation_view,
             pubsub: Gobusgo.PubSub,
             records: ArrivalBatch.SituationRecords,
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
            {Demand,
             name: Demand,
             datasets: DemandKey.datasets() ++ Gobusgo.Gbfs.DemandKey.datasets(),
             holder_item_count_max: GobusgoWeb.VehicleLive.OpenStops.open_count_max()}
          ] ++
          usage_children(recorded) ++
          pace_children(scheduled) ++
          [
            {RequestGate, name: RequestGate},
            {Task.Supervisor,
             name: Gobusgo.IngestionTaskSupervisor, max_children: @ingestion_task_count_max},
            {GobusgoWeb.RouteStopTiles, name: GobusgoWeb.RouteStopTiles},
            {Gobusgo.Routing.Snapshots, name: Gobusgo.Routing.Snapshots},
            {Gobusgo.Addresses, name: Gobusgo.Addresses},
            {GobusgoWeb.Mcp.AnswerCache, name: GobusgoWeb.Mcp.AnswerCache},
            {GobusgoWeb.Mcp.StopHolds, name: GobusgoWeb.Mcp.StopHolds},
            {GobusgoWeb.Endpoint,
             [http: [ip: ip, port: port], secret_key_base: configured_secret || generate_secret()] ++
               GobusgoWeb.PublicHost.endpoint_options(public_host)}
          ] ++
          rebuild_children(scheduled) ++ [scheduler_supervisor(specs)]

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

  # The views are rebuilt wherever the sources are scheduled, from whatever
  # the reader holds.
  defp rebuild_children(true) do
    [
      {RouteRebuild, task_supervisor: Gobusgo.IngestionTaskSupervisor},
      {RouteScheduleRebuild, task_supervisor: Gobusgo.IngestionTaskSupervisor}
    ]
  end

  defp rebuild_children(false), do: []

  # The recorder starts before the endpoint and stops after it, so the
  # connections the endpoint's shutdown ends are in the recorder's last file.
  defp usage_children(true), do: [{Usage, name: Usage}]
  defp usage_children(false), do: []

  # The pace table learns from the vehicle fetches, which run wherever the
  # sources are scheduled, and writes its day through the storage the
  # credentials above open.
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
