defmodule GobusgoWeb.RouteStopTilesTest do
  # Calls the pure functions that read an archive's build time from its
  # destination and judge its freshness against the renewal age, and starts
  # a process over an archive stored in a temporary directory to show which
  # stored archive it adopts, by the providers the archive's metadata names,
  # and that an adopted one is judged by the time its name holds.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits.FileProvider
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Test.TileArchive
  alias Gobusgo.Writer
  alias GobusgoWeb.RouteStopTiles
  alias GobusgoWeb.RouteStopTiles.ArchiveProviders
  alias GobusgoWeb.RouteStopTiles.Build

  @moduletag :tmp_dir

  @built_at ~U[2026-10-05 01:00:00.123456Z]
  @age_seconds 3_600
  @content_sha256 :crypto.hash(:sha256, "features")
  @old_destination "tiles/route-stops/dt=2026-10-05/route-stops-20261005T010000123456Z.pmtiles"

  defp destination(built_at) do
    RouteStopTiles.destination(%{built_at: built_at, content_sha256: @content_sha256})
  end

  describe "built_at/1" do
    for {name, built_at} <- [
          {"microseconds", ~U[2026-10-05 01:00:00.123456Z]},
          {"whole seconds", ~U[2026-10-05 01:00:00Z]},
          {"milliseconds", ~U[2026-10-05 01:00:00.123Z]}
        ] do
      test "reads the build time of a destination built at #{name}" do
        built_at = unquote(Macro.escape(built_at))
        destination = destination(built_at)

        assert {:ok, read} = RouteStopTiles.built_at(destination)
        assert DateTime.compare(read, built_at) == :eq
      end
    end

    for destination <- [
          "tiles/route-stops/dt=2026-10-05/other.pmtiles",
          "tiles/route-stops/dt=2026-10-05/route-stops-20261305T010000000000Z.pmtiles",
          "tiles/route-stops/dt=2026-10-05/route-stops-20261005T010000Z.pmtiles"
        ] do
      test "refuses #{destination}" do
        assert RouteStopTiles.built_at(unquote(destination)) == :unrecognized
      end
    end

    test "reads the build time of a destination stored before names held a SHA-256" do
      assert RouteStopTiles.built_at(@old_destination) == {:ok, @built_at}
    end
  end

  describe "content_sha256/1" do
    test "reads the SHA-256 of the features a destination was built from" do
      assert RouteStopTiles.content_sha256(destination(@built_at)) == {:ok, @content_sha256}
    end

    test "is :unrecognized for a destination stored before names held it" do
      assert RouteStopTiles.content_sha256(@old_destination) == :unrecognized
    end
  end

  describe "freshness/1" do
    test "is :none with no destination" do
      assert RouteStopTiles.freshness(%{destination: nil, now: @built_at}) == :none
    end

    test "is current with its age while younger than the renewal age" do
      now = DateTime.add(@built_at, @age_seconds, :second)
      destination = destination(@built_at)

      assert RouteStopTiles.freshness(%{destination: destination, now: now}) ==
               {:current, @age_seconds}
    end

    test "is stale with its age at the renewal age" do
      now = DateTime.add(@built_at, Build.renewal_age_seconds(), :second)
      destination = destination(@built_at)

      assert RouteStopTiles.freshness(%{destination: destination, now: now}) ==
               {:stale, Build.renewal_age_seconds()}
    end

    test "is :unrecognized for a destination whose name holds no build time" do
      destination = "tiles/route-stops/dt=2026-10-05/other.pmtiles"

      assert RouteStopTiles.freshness(%{destination: destination, now: @built_at}) ==
               :unrecognized
    end
  end

  defp store(tmp_dir, %{destination: destination, content: content}) do
    :ok =
      Writer.write(%{destination: destination, content: content},
        backend: Gobusgo.Writer.LocalFile,
        base_dir: tmp_dir
      )
  end

  defp start(tmp_dir, provider_ids) do
    start_supervised!(
      {RouteStopTiles,
       name: :discovered,
       provider_ids: provider_ids,
       read_options: [backend: Gobusgo.Reader.LocalFile, base_dir: tmp_dir]}
    )
  end

  defp discover(tmp_dir, destination) do
    store(tmp_dir, %{destination: destination, content: archive(["onebusaway"])})
    start(tmp_dir, ["onebusaway"])
  end

  defp archive(provider_ids) do
    providers = FileProvider.list(Enum.map(provider_ids, &TransitProviders.entry/1))
    TileArchive.bytes(%{"description" => ArchiveProviders.description(providers)})
  end

  test "judges a discovered archive by the build time its name holds", %{tmp_dir: tmp_dir} do
    server = discover(tmp_dir, destination(@built_at))
    discovered = RouteStopTiles.current_destination(server)
    now = DateTime.add(@built_at, @age_seconds, :second)

    assert RouteStopTiles.freshness(%{destination: discovered, now: now}) ==
             {:current, @age_seconds}
  end

  for {name, provider_ids} <- [
        {"with no provider served", []},
        {"that names a provider no longer served", ["fairfax", "art"]}
      ] do
    @tag capture_log: true
    test "adopts no stored archive #{name}", %{tmp_dir: tmp_dir} do
      content = archive(["fairfax", "art", "vre"])
      store(tmp_dir, %{destination: destination(@built_at), content: content})

      server = start(tmp_dir, unquote(provider_ids))

      assert {RouteStopTiles.current_destination(server), RouteStopTiles.built(server)} ==
               {nil, nil}
    end
  end

  test "adopts a stored archive whose providers are all served", %{tmp_dir: tmp_dir} do
    content = archive(["fairfax", "art"])
    store(tmp_dir, %{destination: destination(@built_at), content: content})

    server = start(tmp_dir, ["fairfax", "art", "vre"])

    assert RouteStopTiles.current_destination(server) == destination(@built_at)
  end

  for {provider_ids, expected} <- [{["onebusaway"], :adopted}, {["fairfax"], :not_adopted}] do
    @tag capture_log: true
    test "judges an archive that names no provider as OneBusAway's: #{expected} by an instance that serves #{provider_ids}",
         %{tmp_dir: tmp_dir} do
      content = TileArchive.bytes(%{"description" => "/tmp/archive.pmtiles"})
      store(tmp_dir, %{destination: destination(@built_at), content: content})

      server = start(tmp_dir, unquote(provider_ids))

      adopted = RouteStopTiles.current_destination(server) == destination(@built_at)
      assert adopted == (unquote(expected) == :adopted)
    end
  end

  test "adopts no stored file that is no archive, and logs it", %{tmp_dir: tmp_dir} do
    store(tmp_dir, %{destination: destination(@built_at), content: "no archive"})

    log =
      ExUnit.CaptureLog.capture_log(fn ->
        server = start(tmp_dir, ["onebusaway"])
        assert RouteStopTiles.current_destination(server) == nil
      end)

    assert log =~ "Route stop tiles discovery failed"
  end

  test "holds what a discovered archive was built from, read from its name", %{tmp_dir: tmp_dir} do
    server = discover(tmp_dir, destination(@built_at))

    assert RouteStopTiles.built(server) == %{content_sha256: @content_sha256, built_at: @built_at}
  end

  test "holds nothing of what an archive whose name holds no SHA-256 was built from",
       %{tmp_dir: tmp_dir} do
    server = discover(tmp_dir, @old_destination)

    assert RouteStopTiles.current_destination(server) == @old_destination
    assert RouteStopTiles.built(server) == nil
  end
end
