defmodule Gobusgo.ScheduledSourcesTest do
  # Verifies which scheduler specs and rebuilds an instance runs for each
  # region, whether its sources are scheduled, and its settings, by the
  # names of the specs the plan returns, the rebuild modules it names, and
  # what it says of the OneBusAway sources. Building a spec starts nothing,
  # so the plan is checked without the application.
  use ExUnit.Case, async: true

  alias Gobusgo.Config.OneBusAway
  alias Gobusgo.Region
  alias Gobusgo.ScheduledSources

  @one_bus_away_names [
    Gobusgo.OneBusAway.AgencyScheduler,
    Gobusgo.OneBusAway.VehicleScheduler,
    Gobusgo.OneBusAway.RouteScheduler,
    Gobusgo.OneBusAway.RouteScheduleScheduler,
    Gobusgo.OneBusAway.ArrivalScheduler
  ]
  @gbfs_names [
    Gobusgo.Gbfs.VehicleTypesScheduler,
    Gobusgo.Gbfs.VehicleStatusScheduler,
    Gobusgo.Gbfs.VehicleStatusRetentionScheduler
  ]
  @view_names [GobusgoWeb.RouteStopTilesScheduler, Gobusgo.Routing.SnapshotScheduler]
  @address_names [Gobusgo.AddressScheduler]
  @cleanup_names [Gobusgo.CleanupScheduler]
  @one_bus_away_rebuilds [
    Gobusgo.OneBusAway.RouteRebuild,
    Gobusgo.OneBusAway.RouteScheduleRebuild
  ]

  @settings %OneBusAway{base_url: "https://oba.example.test", api_key: "test-key"}
  @bucket %{
    bucket: "gobusgo-test",
    prefix: "",
    region: "us-west-2",
    endpoint: "https://s3.us-west-2.amazonaws.com",
    credentials: %{url: "http://169.254.170.2/credentials", authorization: nil}
  }

  defp plan(overrides) do
    %{
      region: Region.definition(:puget_sound),
      scheduled: true,
      one_bus_away: {:ok, @settings},
      shared_vehicles: %{interval_ms: 60_000},
      storage: :local
    }
    |> Map.merge(overrides)
    |> ScheduledSources.plan()
  end

  defp names(%{specs: specs}), do: Enum.map(specs, & &1.name)

  for {region_name, expected} <- [
        puget_sound:
          @one_bus_away_names ++ @gbfs_names ++ @view_names ++ @address_names ++ @cleanup_names,
        washington_dc: @view_names ++ @cleanup_names
      ] do
    test "the #{region_name} region schedules the sources of its source families and every region's" do
      region = Region.definition(unquote(region_name))

      assert names(plan(%{region: region})) == unquote(expected)
    end
  end

  for region_name <- Region.names() do
    test "the #{region_name} region schedules nothing where the sources are not scheduled" do
      region = Region.definition(unquote(region_name))

      assert plan(%{region: region, scheduled: false}) == %{
               specs: [],
               rebuilds: [],
               one_bus_away: :not_scheduled
             }
    end
  end

  for {region_name, one_bus_away, expected} <- [
        {:puget_sound, {:ok, @settings}, @one_bus_away_rebuilds},
        {:puget_sound, {:error, {:missing, :api_key}}, @one_bus_away_rebuilds},
        {:washington_dc, {:ok, @settings}, []},
        {:washington_dc, {:error, {:missing, :base_url}}, []}
      ] do
    test "the #{region_name} region with OneBusAway settings #{inspect(elem(one_bus_away, 0))} rebuilds #{inspect(expected)}" do
      region = Region.definition(unquote(region_name))
      one_bus_away = unquote(Macro.escape(one_bus_away))

      assert plan(%{region: region, one_bus_away: one_bus_away}).rebuilds == unquote(expected)
    end
  end

  for {region_name, one_bus_away, expected} <- [
        {:puget_sound, {:ok, @settings}, :scheduled},
        {:puget_sound, {:error, {:missing, :api_key}}, {:missing_setting, :api_key}},
        {:washington_dc, {:ok, @settings}, :not_scheduled},
        {:washington_dc, {:error, {:missing, :base_url}}, :not_scheduled}
      ] do
    test "the #{region_name} region with OneBusAway settings #{inspect(elem(one_bus_away, 0))} says the OneBusAway sources are #{inspect(expected)}" do
      region = Region.definition(unquote(region_name))
      one_bus_away = unquote(Macro.escape(one_bus_away))

      assert plan(%{region: region, one_bus_away: one_bus_away}).one_bus_away ==
               unquote(Macro.escape(expected))
    end
  end

  test "the Puget Sound region without the OneBusAway settings schedules every other source" do
    result = plan(%{one_bus_away: {:error, {:missing, :api_key}}})

    assert names(result) == @gbfs_names ++ @view_names ++ @address_names ++ @cleanup_names
  end

  for region_name <- Region.names() do
    test "the #{region_name} region schedules no cleanup where the content is in a bucket" do
      region = Region.definition(unquote(region_name))
      result = plan(%{region: region, storage: @bucket})

      refute Gobusgo.CleanupScheduler in names(result)
    end
  end
end
