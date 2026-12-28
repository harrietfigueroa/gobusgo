defmodule Gobusgo.Routing.PugetSoundSnapshotsTest do
  # Pins the routing snapshots of two service dates: fixed stored responses go
  # through the processors into the global views, one build with a fixed clock
  # and straight walks writes its files to the test's directory, and what they
  # hold is compared with files under test/fixtures/puget_sound/expected/. The
  # views are global state, hence the non-async case.
  #
  # A gzip stream's bytes depend on the zlib that wrote it, so each file is
  # compared expanded, by its decoded records and the SHA-256 of its expanded
  # bytes, and the manifest and the trip path indexes without the `path`,
  # `byteSize`, and `sha256` of the files they name. The providers an entry
  # names are checked by their identifiers, apart from the expected manifest.
  # A file is found through the entry that names it and compared under its
  # service date, kind, and route.
  #
  # `mix test --only write_expected` writes the files from what the build
  # makes now; read their diff before committing it.
  use ExUnit.Case, async: false

  import Gobusgo.Test.PugetSound, only: [assert_same: 2, write_expected_json: 2]

  alias Gobusgo.Compression
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Routing.Names
  alias Gobusgo.Routing.SnapshotFormat
  alias Gobusgo.Routing.Snapshots
  alias Gobusgo.Routing.Snapshots.Build
  alias Gobusgo.Routing.TripPathIndex
  alias Gobusgo.Routing.TripPathShard
  alias Gobusgo.Test.PugetSound

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @service_dates ["2026-10-02", "2026-10-03"]
  @packed_kinds ["stops", "trips", "transfers", "positions"]
  @stream_fields ["path", "byteSize", "sha256"]

  setup %{tmp_dir: tmp_dir} do
    PugetSound.fill_timetable_views()
    server = start_supervised!({Snapshots, name: __MODULE__.Snapshots})

    {:ok, _counts} =
      Build.run(
        server: server,
        providers: [TransitProviders.entry("onebusaway")],
        clock: &PugetSound.now/0,
        walk_basis: :straight,
        write_options: [backend: Gobusgo.Writer.LocalFile, base_dir: tmp_dir]
      )

    %{manifest: Snapshots.manifest(server)}
  end

  test "the manifest is the same", %{manifest: manifest} do
    assert_same(comparable(manifest), "snapshot_manifest.json")
  end

  test "each snapshot names OneBusAway as its provider", %{manifest: %{"snapshots" => entries}} do
    named = for %{"providers" => providers} <- entries, do: Enum.map(providers, & &1["id"])
    assert named == [["onebusaway"], ["onebusaway"]]
  end

  for service_date <- @service_dates do
    test "the snapshot files of #{service_date} hold the same", context do
      assert_same(snapshot(context, unquote(service_date)), snapshot_name(unquote(service_date)))
    end

    test "the trip path files of #{service_date} hold the same", context do
      assert_same(
        trip_paths(context, unquote(service_date)),
        trip_paths_name(unquote(service_date))
      )
    end
  end

  test "every file written is named by the manifest or an index", context do
    named =
      for service_date <- @service_dates,
          path <- named_paths(context, service_date),
          uniq: true do
        path
      end

    written =
      for path <- Path.wildcard(Path.join(context.tmp_dir, "**/*")), File.regular?(path) do
        "/" <> Path.relative_to(path, context.tmp_dir)
      end

    assert Enum.sort(written) == Enum.sort(named)
  end

  @tag :write_expected
  test "writes the expected files", context do
    write_expected_json("snapshot_manifest.json", comparable(context.manifest))

    for service_date <- @service_dates do
      write_expected_json(snapshot_name(service_date), snapshot(context, service_date))
      write_expected_json(trip_paths_name(service_date), trip_paths(context, service_date))
    end
  end

  defp snapshot_name(service_date), do: "snapshot_#{service_date}.json"
  defp trip_paths_name(service_date), do: "snapshot_trip_paths_#{service_date}.json"

  defp entry(%{manifest: %{"snapshots" => entries}}, service_date) do
    [entry] = Enum.filter(entries, &(&1["serviceDate"] == service_date))
    entry
  end

  defp snapshot(context, service_date) do
    %{"files" => files, "connectionChunks" => chunks} = entry(context, service_date)

    packed =
      for kind <- @packed_kinds, into: %{} do
        {kind, packed_file(context, %{kind: kind, path: files[kind]["path"]})}
      end

    names_content = content(context, files["names"]["path"])
    {:ok, names} = Names.decode(names_content)

    Map.merge(packed, %{
      "connectionChunks" =>
        for(
          chunk <- chunks,
          do: packed_file(context, %{kind: "connections", path: chunk["path"]})
        ),
      "names" => %{"contentSha256" => sha256(names_content), "content" => names}
    })
  end

  defp packed_file(context, %{kind: kind, path: path}) do
    content = content(context, path)
    {:ok, %{kind: decoded_kind, records: records}} = SnapshotFormat.decode(content)
    assert Atom.to_string(decoded_kind) == kind
    %{"contentSha256" => sha256(content), "records" => records}
  end

  # The shards by route. The index's expanded bytes hold the sizes and hashes
  # of the shards' streams, so it is compared by its routes alone.
  defp trip_paths(context, service_date) do
    for %{route_id: route_id, path: path} <- index_records(context, service_date), into: %{} do
      content = content(context, path)
      {:ok, trips} = TripPathShard.decode(content)

      {route_id,
       %{"contentSha256" => sha256(content), "trips" => Enum.map(trips, &trip_with_lists/1)}}
    end
  end

  defp trip_with_lists(%{points: points} = trip) do
    %{trip | points: Enum.map(points, &Tuple.to_list/1)}
  end

  defp index_records(context, service_date) do
    path = entry(context, service_date)["files"]["tripPaths"]["path"]
    {:ok, records} = TripPathIndex.decode(content(context, path))
    records
  end

  defp named_paths(context, service_date) do
    %{"files" => files, "connectionChunks" => chunks} = entry(context, service_date)
    file_paths = for {_kind, file} <- files, do: file["path"]
    chunk_paths = for chunk <- chunks, do: chunk["path"]
    shard_paths = for record <- index_records(context, service_date), do: record.path
    file_paths ++ chunk_paths ++ shard_paths
  end

  # The bytes of the file at `path`, expanded where they are a gzip stream.
  defp content(%{tmp_dir: tmp_dir}, path) do
    stored = File.read!(Path.join(tmp_dir, path))

    if Compression.compressed?(path) do
      {:ok, content} = Compression.decompress(stored, Compression.content_bytes_max())
      content
    else
      stored
    end
  end

  defp sha256(content), do: Base.encode16(:crypto.hash(:sha256, content), case: :lower)

  defp comparable(manifest) do
    without_providers = fn entries -> Enum.map(entries, &Map.delete(&1, "providers")) end
    manifest |> Map.update!("snapshots", without_providers) |> without_streams()
  end

  defp without_streams(value) when is_map(value) do
    for {key, held} <- value, key not in @stream_fields, into: %{} do
      {key, without_streams(held)}
    end
  end

  defp without_streams(value) when is_list(value), do: Enum.map(value, &without_streams/1)
  defp without_streams(value), do: value
end
