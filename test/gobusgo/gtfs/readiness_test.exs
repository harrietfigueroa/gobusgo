defmodule Gobusgo.Gtfs.ReadinessTest do
  # Reads the readiness of a region's feeds from a progress process started
  # for each test, with the time since its start chosen by the clock given.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits.Permission
  alias Gobusgo.Gtfs.FeedProgress
  alias Gobusgo.Gtfs.Readiness
  alias Gobusgo.Region
  alias Gobusgo.Test.Regions

  setup context do
    progress = Module.concat(__MODULE__, "Progress#{context.line}")
    start_supervised!({FeedProgress, name: progress})
    %{progress: progress, region: Regions.washington_dc_serving(["fairfax", "art"])}
  end

  defp read(%{progress: progress}, region, elapsed_ms \\ 0) do
    now_ms = FeedProgress.started_ms(progress) + elapsed_ms
    Readiness.read(region, progress: progress, now_ms: now_ms)
  end

  test "is filling while no feed has been attempted", %{region: region} = context do
    assert read(context, region) == {:filling, {:feeds_unattempted, 2}}
  end

  test "counts the feeds that are left", %{region: region} = context do
    :ok = FeedProgress.note_attempted(context.progress, "art")
    assert read(context, region) == {:filling, {:feeds_unattempted, 1}}
  end

  test "is ready once every served feed has been attempted", %{region: region} = context do
    for feed_id <- ["fairfax", "art"],
        do: :ok = FeedProgress.note_attempted(context.progress, feed_id)

    assert read(context, region) == :ready
  end

  test "is filling while a feed has been asked for and not answered", context do
    region = Regions.washington_dc_serving(["art"])
    :ok = FeedProgress.note_asked(context.progress, "art", ~U[2026-12-28 17:00:00Z])
    assert read(context, region) == {:filling, {:feeds_unattempted, 1}}
  end

  test "waits for no provider that is not permitted", %{region: region} = context do
    refused = Permission.every_use({:refused, ~D[2026-12-25]})
    region = Regions.with_permissions(%{region: region, id: "fairfax", permissions: refused})
    :ok = FeedProgress.note_attempted(context.progress, "art")

    assert read(context, region) == :ready
  end

  test "is ready in a region that serves no feed", context do
    assert read(context, Region.definition(:puget_sound)) == :ready
  end

  for {elapsed, from_bound_ms, expected} <- [
        {"just before", -1, {:filling, {:feeds_unattempted, 2}}},
        {"at", 0, :ready}
      ] do
    test "is #{inspect(expected)} #{elapsed} the bound with no feed attempted",
         %{region: region} = context do
      elapsed_ms = Readiness.wait_ms_max() + unquote(from_bound_ms)
      assert read(context, region, elapsed_ms) == unquote(Macro.escape(expected))
    end
  end
end
