defmodule Gobusgo.ScheduledSourcesTest do
  # Verifies which scheduler specs and rebuilds an instance runs for each
  # region, whether its sources are scheduled, and its settings, by the
  # names of the specs the plan returns, the rebuild modules it names, and
  # what it says of the OneBusAway sources. Building a spec starts nothing,
  # so the plan is checked without the application.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Config.OneBusAway
  alias Gobusgo.Credits
  alias Gobusgo.Credits.Permission
  alias Gobusgo.Region
  alias Gobusgo.ScheduledSources
  alias Gobusgo.Test.Regions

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
  @gtfs_names [Gobusgo.Gtfs.FeedScheduler]
  @retention_names [Gobusgo.Gbfs.VehicleStatusRetentionScheduler]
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
          @one_bus_away_names ++
            @retention_names ++ @view_names ++ @address_names ++ @cleanup_names,
        washington_dc: @gtfs_names ++ @view_names ++ @cleanup_names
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
        {:puget_sound, {:error, {:missing, :api_key}}, @one_bus_away_rebuilds}
      ] do
    test "the #{region_name} region with OneBusAway settings #{inspect(elem(one_bus_away, 0))} rebuilds #{inspect(expected)}" do
      region = Region.definition(unquote(region_name))
      one_bus_away = unquote(Macro.escape(one_bus_away))

      assert plan(%{region: region, one_bus_away: one_bus_away}).rebuilds == unquote(expected)
    end
  end

  for one_bus_away <- [{:ok, @settings}, {:error, {:missing, :base_url}}] do
    test "the washington_dc region with OneBusAway settings #{inspect(elem(one_bus_away, 0))} rebuilds its feeds" do
      region = Region.definition(:washington_dc)
      one_bus_away = unquote(Macro.escape(one_bus_away))

      assert plan(%{region: region, one_bus_away: one_bus_away}).rebuilds ==
               [{Gobusgo.Gtfs.FeedRebuild, region: region}]
    end
  end

  describe "the permissions of the agencies with feeds of their own" do
    test "run the feeds while one of them is permitted" do
      region = refusing(["fairfax", "vre"])
      result = plan(%{region: region})

      assert {names(result), result.rebuilds} ==
               {@gtfs_names ++ @view_names ++ @cleanup_names,
                [{Gobusgo.Gtfs.FeedRebuild, region: region}]}
    end

    test "stop the feeds and their rebuild once none is" do
      result = plan(%{region: refusing(["fairfax", "art", "vre"])})
      assert {names(result), result.rebuilds} == {@view_names ++ @cleanup_names, []}
    end
  end

  defp refusing(ids) do
    refused = Permission.every_use({:refused, ~D[2026-12-25]})

    Enum.reduce(ids, Region.definition(:washington_dc), fn id, region ->
      Regions.with_permissions(%{region: region, id: id, permissions: refused})
    end)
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

    assert names(result) == @retention_names ++ @view_names ++ @address_names ++ @cleanup_names
  end

  test "the Puget Sound region schedules the shared vehicle sources where Lime is permitted" do
    assert names(plan(%{region: Regions.puget_sound_with_lime()})) ==
             @one_bus_away_names ++ @gbfs_names ++ @view_names ++ @address_names ++ @cleanup_names
  end

  describe "the permissions of the OneBusAway entry" do
    for {state, served} <- [
          {{:allowed_by_terms, "The terms allow it."}, true},
          {{:published_openly, "On the portal."}, true},
          {{:granted, ~D[2026-12-25]}, true},
          {{:used_while_requested, ~D[2026-12-25]}, true},
          {{:requested, ~D[2026-12-25]}, false},
          {:not_requested, false},
          {{:refused, ~D[2026-12-25]}, false}
        ] do
      test "#{if served, do: "run", else: "stop"} its sources and rebuilds with #{inspect(state)} for the interfaces" do
        granted = Permission.every_use({:granted, ~D[2026-12-25]})

        region =
          Regions.with_permissions(%{
            region: Region.definition(:puget_sound),
            id: "onebusaway",
            permissions: %{granted | interfaces: unquote(Macro.escape(state))}
          })

        result = plan(%{region: region})

        assert {result.one_bus_away, result.rebuilds, names(result) -- @retention_names} ==
                 unquote(
                   Macro.escape(
                     if served do
                       {:scheduled, @one_bus_away_rebuilds,
                        @one_bus_away_names ++ @view_names ++ @address_names ++ @cleanup_names}
                     else
                       {:not_scheduled, [], @view_names ++ @address_names ++ @cleanup_names}
                     end
                   )
                 )
      end
    end

    test "raise where a use has none" do
      granted = Permission.every_use({:granted, ~D[2026-12-25]})

      region =
        Regions.with_permissions(%{
          region: Region.definition(:puget_sound),
          id: "onebusaway",
          permissions: Map.delete(granted, :interfaces)
        })

      assert_raise AssertionError, fn -> plan(%{region: region}) end
    end
  end

  test "schedules no address build where no county is permitted" do
    refused = Permission.every_use({:refused, ~D[2026-12-25]})

    region =
      Enum.reduce(["king", "pierce", "snohomish"], Region.definition(:puget_sound), fn id, held ->
        Regions.with_permissions(%{region: held, id: id, permissions: refused})
      end)

    refute Gobusgo.AddressScheduler in names(plan(%{region: region}))
  end

  for scheduled <- [true, false] do
    test "raises for a served provider no source reads, with the sources scheduled #{scheduled}" do
      region = Regions.washington_dc_reading_metrorail()

      assert_raise AssertionError, fn ->
        plan(%{region: region, scheduled: unquote(scheduled)})
      end
    end
  end

  for {family, ids} <- ScheduledSources.provider_ids(), id <- ids do
    test "the #{family} sources read the listed provider #{id}" do
      assert Credits.assert_listed(unquote(family), [unquote(id)]) == :ok
    end
  end

  for region_name <- Region.names() do
    test "the #{region_name} region schedules no cleanup where the content is in a bucket" do
      region = Region.definition(unquote(region_name))
      result = plan(%{region: region, storage: @bucket})

      refute Gobusgo.CleanupScheduler in names(result)
    end
  end
end
