defmodule Gobusgo.Gtfs.FeedFilesTest do
  # Verifies how long a feed's expanded files last, on a small archive
  # expanded under the test's own directory: through the function that reads
  # them, and past it only where the process that read them was killed.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Gtfs.Csv
  alias Gobusgo.Gtfs.FeedFiles
  alias Gobusgo.Test.ZipFixture

  @moduletag :tmp_dir

  @stops "stop_id,stop_name\n1,Oak St\n2,Elm St\n"

  setup %{tmp_dir: tmp_dir} do
    archive = ZipFixture.archive([{"stops.txt", @stops}, {"notes.txt", "x"}])
    %{request: %{feed_id: "art", archive: {:memory, archive}, parent_directory: tmp_dir}}
  end

  test "the function reads the files and its result is returned", %{request: request} do
    result =
      FeedFiles.with_files(request, fn %{"stops.txt" => path} ->
        table = %{
          name: "stops.txt",
          chunks: FeedFiles.chunks(path),
          required_columns: ["stop_id"],
          optional_columns: []
        }

        Csv.reduce_rows(table, [], fn %{"stop_id" => id}, ids -> {:ok, [id | ids]} end)
      end)

    assert result == {:ok, {:ok, ["2", "1"]}}
  end

  test "only the files that are read are expanded", %{request: request} do
    assert FeedFiles.with_files(request, &Map.keys/1) == {:ok, ["stops.txt"]}
  end

  test "nothing is left when the function returns", %{request: request, tmp_dir: tmp_dir} do
    assert {:ok, true} = FeedFiles.with_files(request, &File.exists?(&1["stops.txt"]))
    assert File.ls!(tmp_dir) == []
  end

  test "nothing is left when the function raises", %{request: request, tmp_dir: tmp_dir} do
    assert_raise RuntimeError, fn ->
      FeedFiles.with_files(request, fn _files -> raise "a row broke a rule" end)
    end

    assert File.ls!(tmp_dir) == []
  end

  test "nothing is left of an archive that is refused part way", %{
    request: request,
    tmp_dir: tmp_dir
  } do
    archive =
      ZipFixture.archive([
        {"stops.txt", @stops},
        %{name: "trips.txt", content: "trip_id\n", crc32: 7}
      ])

    refused = FeedFiles.with_files(%{request | archive: {:memory, archive}}, & &1)

    assert refused == {:error, {:corrupt_member, "trips.txt"}}
    assert File.ls!(tmp_dir) == []
  end

  test "what a killed run leaves is removed by the feed's next one", %{
    request: request,
    tmp_dir: tmp_dir
  } do
    test_process = self()

    {pid, monitor} =
      spawn_monitor(fn ->
        FeedFiles.with_files(request, fn %{"stops.txt" => path} ->
          File.write!(Path.join(Path.dirname(path), "trips.txt"), "left behind")
          send(test_process, :reading)
          Process.sleep(:infinity)
        end)
      end)

    assert_receive :reading, 5_000
    Process.exit(pid, :kill)
    assert_receive {:DOWN, ^monitor, :process, ^pid, :killed}, 5_000
    assert [left] = File.ls!(tmp_dir)

    next =
      FeedFiles.with_files(request, fn %{"stops.txt" => path} -> File.ls!(Path.dirname(path)) end)

    assert next == {:ok, ["stops.txt"]}
    refute File.exists?(Path.join(tmp_dir, left))
  end

  test "a run of one feed leaves another's files alone", %{request: request} do
    result =
      FeedFiles.with_files(request, fn %{"stops.txt" => path} ->
        {:ok, _names} = FeedFiles.with_files(%{request | feed_id: "vre"}, &Map.keys/1)
        File.read!(path)
      end)

    assert result == {:ok, @stops}
  end

  test "a parent directory that is not there is a failure", %{request: request, tmp_dir: tmp_dir} do
    request = %{request | parent_directory: Path.join(tmp_dir, "absent")}

    assert FeedFiles.with_files(request, & &1) == {:error, {:directory_unavailable, :enoent}}
  end

  for feed_id <- ["", "../art", "art/x", "ART"] do
    test "the feed identifier #{inspect(feed_id)} raises", %{request: request} do
      assert_raise AssertionError, fn ->
        FeedFiles.with_files(%{request | feed_id: unquote(feed_id)}, & &1)
      end
    end
  end
end
