defmodule Gobusgo.Gtfs.ZipReaderTest do
  # Verifies the zip reader on archives built by hand, from a file and from
  # memory alike, and on one Erlang's own zip module builds, which checks the
  # hand-built form. A refused archive is a valid one with the one field
  # named by the case changed.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs.ZipReader
  alias Gobusgo.Test.ZipFixture

  @moduletag :tmp_dir

  @bounds %{member_count_max: 4, member_bytes_max: 1_000, archive_bytes_max: 1_500}
  @stops "stop_id,stop_name\n1,Oak St\n"
  @trips "trip_id,route_id\n9,101\n"

  # Expands an archive from memory and from a file, into a directory each,
  # and returns the contents by name, having checked that both ways agree.
  defp expand(archive, tmp_dir, names \\ ["stops.txt", "trips.txt"]) do
    archive_path = Path.join(tmp_dir, "feed.zip")
    File.write!(archive_path, archive)

    [from_memory, from_file] =
      for {source, index} <- Enum.with_index([{:memory, archive}, {:file, archive_path}]) do
        directory = Path.join(tmp_dir, "expanded-#{index}")
        File.mkdir!(directory)
        request = %{archive: source, names: names, bounds: @bounds, directory: directory}

        with {:ok, paths} <- ZipReader.expand(request) do
          assert Enum.sort(Map.keys(paths)) == Enum.sort(File.ls!(directory))
          {:ok, Map.new(paths, fn {name, path} -> {name, File.read!(path)} end)}
        end
      end

    assert from_memory == from_file
    from_memory
  end

  describe "a sound archive" do
    test "gives the members asked for and leaves the others", %{tmp_dir: tmp_dir} do
      archive =
        ZipFixture.archive([
          {"trips.txt", @trips},
          {"fares/stops.txt", "nested"},
          {"notes.txt", "x"},
          {"stops.txt", @stops}
        ])

      assert expand(archive, tmp_dir) == {:ok, %{"stops.txt" => @stops, "trips.txt" => @trips}}
    end

    test "gives no path for a member it lacks", %{tmp_dir: tmp_dir} do
      archive = ZipFixture.archive([{"stops.txt", @stops}])

      assert expand(archive, tmp_dir) == {:ok, %{"stops.txt" => @stops}}
    end

    test "can hold a stored member", %{tmp_dir: tmp_dir} do
      archive = ZipFixture.archive([%{name: "stops.txt", content: @stops, method: 0}])

      assert expand(archive, tmp_dir) == {:ok, %{"stops.txt" => @stops}}
    end

    for method <- [0, 8] do
      test "can hold an empty member, by method #{method}", %{tmp_dir: tmp_dir} do
        archive =
          ZipFixture.archive([%{name: "stops.txt", content: "", method: unquote(method)}])

        assert expand(archive, tmp_dir) == {:ok, %{"stops.txt" => ""}}
      end
    end

    test "can end in a comment that holds an end record's signature", %{tmp_dir: tmp_dir} do
      comment = "PK\x05\x06" <> String.duplicate("a feed ", 10)
      archive = ZipFixture.archive([{"stops.txt", @stops}], %{comment: comment})

      assert expand(archive, tmp_dir) == {:ok, %{"stops.txt" => @stops}}
    end

    test "can be one Erlang writes", %{tmp_dir: tmp_dir} do
      {:ok, {_name, archive}} =
        :zip.create(~c"feed.zip", [{~c"stops.txt", @stops}, {~c"trips.txt", @trips}], [:memory])

      assert expand(archive, tmp_dir) == {:ok, %{"stops.txt" => @stops, "trips.txt" => @trips}}
    end

    test "can expand to more than is read at once", %{tmp_dir: tmp_dir} do
      content = Base.encode64(:crypto.strong_rand_bytes(300_000))
      archive = ZipFixture.archive([{"stops.txt", content}])

      request = %{
        archive: {:memory, archive},
        names: ["stops.txt"],
        bounds: %{member_count_max: 1, member_bytes_max: 400_000, archive_bytes_max: 400_000},
        directory: tmp_dir
      }

      assert {:ok, %{"stops.txt" => path}} = ZipReader.expand(request)
      assert File.read!(path) == content
    end

    test "can fill the bounds", %{tmp_dir: tmp_dir} do
      stops = String.duplicate("s", 1_000)
      trips = String.duplicate("t", 500)
      archive = ZipFixture.archive([{"stops.txt", stops}, {"trips.txt", trips}])

      assert expand(archive, tmp_dir) == {:ok, %{"stops.txt" => stops, "trips.txt" => trips}}
    end
  end

  # A stored block of no bytes that is not the stream's last. One is five
  # bytes, so 20,000 of them fill more than one read of the archive.
  # https://www.rfc-editor.org/rfc/rfc1951#section-3.2.4 — checked 2026-12-28
  @empty_block <<0, 0::16-little, 0xFFFF::16-little>>

  describe "a deflated member with empty blocks" do
    for count <- [1, 2_000, 20_000] do
      test "before its content is read, #{count} of them", %{tmp_dir: tmp_dir} do
        data = :binary.copy(@empty_block, unquote(count)) <> ZipFixture.deflate(@stops)
        archive = ZipFixture.archive([%{name: "stops.txt", content: @stops, data: data}])

        assert expand(archive, tmp_dir) == {:ok, %{"stops.txt" => @stops}}
      end
    end

    test "and no last one is refused", %{tmp_dir: tmp_dir} do
      data = :binary.copy(@empty_block, 20_000)
      archive = ZipFixture.archive([%{name: "stops.txt", content: "", data: data}])

      assert expand(archive, tmp_dir) == {:error, {:corrupt_member, "stops.txt"}}
    end
  end

  describe "a bound" do
    test "refuses more members than it allows", %{tmp_dir: tmp_dir} do
      archive = ZipFixture.archive(for index <- 1..5, do: {"#{index}.txt", ""})

      assert expand(archive, tmp_dir) == {:error, {:too_many_members, 5}}
    end

    test "refuses a member that states a size past it", %{tmp_dir: tmp_dir} do
      archive = ZipFixture.archive([{"stops.txt", String.duplicate("s", 1_001)}])

      assert expand(archive, tmp_dir) == {:error, {:member_too_large, "stops.txt"}}
    end

    test "refuses members that state a size past it together", %{tmp_dir: tmp_dir} do
      archive =
        ZipFixture.archive([
          {"stops.txt", String.duplicate("s", 1_000)},
          {"trips.txt", String.duplicate("t", 501)}
        ])

      assert expand(archive, tmp_dir) == {:error, :archive_too_large}
    end

    test "leaves out the size of a member nobody asked for", %{tmp_dir: tmp_dir} do
      archive =
        ZipFixture.archive([{"shapes.txt", String.duplicate("s", 5_000)}, {"stops.txt", @stops}])

      assert expand(archive, tmp_dir) == {:ok, %{"stops.txt" => @stops}}
    end

    for {name, method} <- [{"deflated", 8}, {"stored", 0}] do
      test "holds against a #{name} member that states a false size", %{tmp_dir: tmp_dir} do
        bomb = String.duplicate("0", 50_000_000)

        archive =
          ZipFixture.archive([
            %{name: "stops.txt", content: bomb, method: unquote(method), byte_count: 100}
          ])

        assert expand(archive, tmp_dir) == {:error, {:understated_member, "stops.txt"}}

        for index <- [0, 1] do
          written = Path.join(tmp_dir, "expanded-#{index}/stops.txt")
          assert File.stat!(written).size <= 100
        end
      end
    end
  end

  describe "a name" do
    for name <- [
          "../stops.txt",
          "feed/../../stops.txt",
          "..",
          "/etc/stops.txt",
          "..\\stops.txt",
          "C:stops.txt",
          "stops.txt\0.png",
          ""
        ] do
      test "#{inspect(name)} is refused, though nobody asked for it", %{tmp_dir: tmp_dir} do
        archive = ZipFixture.archive([{"stops.txt", @stops}, {unquote(name), "x"}])

        assert expand(archive, tmp_dir) == {:error, :unsafe_member_name}
      end
    end

    for name <- ["stops.txt", "notes.txt"] do
      test "#{name} is refused where two members have it", %{tmp_dir: tmp_dir} do
        archive =
          ZipFixture.archive([{unquote(name), "a"}, {"trips.txt", @trips}, {unquote(name), "b"}])

        assert expand(archive, tmp_dir) == {:error, :repeated_member_name}
      end
    end
  end

  describe "a member" do
    for {name, change, reason} <- [
          {"that is encrypted", %{flags: 1}, :encrypted_member},
          {"with strong encryption", %{flags: 0x40}, :encrypted_member},
          {"of patch data", %{flags: 0x20}, :unsupported_member},
          {"with a masked header", %{flags: 0x2000}, :unsupported_member},
          {"compressed another way", %{method: 9}, :unsupported_member},
          {"with its size in a ZIP64 field", %{byte_count: 0xFFFFFFFF}, :unsupported_member},
          {"with another checksum", %{crc32: 7}, :corrupt_member},
          {"with another name before its data", %{local_name: "trips.txt"}, :corrupt_member},
          {"that states more bytes than it has", %{byte_count: 900}, :corrupt_member},
          {"whose data does not inflate", %{data: String.duplicate(<<0xFF>>, 40)},
           :corrupt_member},
          {"without data", %{data: ""}, :corrupt_member}
        ] do
      test "#{name} is refused", %{tmp_dir: tmp_dir} do
        member =
          Map.merge(%{name: "stops.txt", content: @stops}, unquote(Macro.escape(change)))

        assert expand(ZipFixture.archive([member]), tmp_dir) ==
                 {:error, {unquote(reason), "stops.txt"}}
      end
    end

    test "whose deflate data is cut short is refused", %{tmp_dir: tmp_dir} do
      deflated = ZipFixture.deflate(@stops)
      data = binary_part(deflated, 0, byte_size(deflated) - 3)
      archive = ZipFixture.archive([%{name: "stops.txt", content: @stops, data: data}])

      assert expand(archive, tmp_dir) == {:error, {:corrupt_member, "stops.txt"}}
    end

    test "with data after the end of its stream is refused", %{tmp_dir: tmp_dir} do
      data = ZipFixture.deflate(@stops) <> "more"
      archive = ZipFixture.archive([%{name: "stops.txt", content: @stops, data: data}])

      assert expand(archive, tmp_dir) == {:error, {:corrupt_member, "stops.txt"}}
    end

    test "nobody asked for may be unreadable", %{tmp_dir: tmp_dir} do
      archive =
        ZipFixture.archive([
          %{name: "notes.txt", content: "x", flags: 1},
          {"stops.txt", @stops}
        ])

      assert expand(archive, tmp_dir) == {:ok, %{"stops.txt" => @stops}}
    end
  end

  describe "an archive" do
    for {name, content} <- [
          {"of no bytes", ""},
          {"that is a web page", "<!DOCTYPE html><title>Not found</title>"}
        ] do
      test "#{name} is none", %{tmp_dir: tmp_dir} do
        assert expand(unquote(content), tmp_dir) == {:error, :not_an_archive}
      end
    end

    test "cut short at any byte is refused", %{tmp_dir: tmp_dir} do
      archive = ZipFixture.archive([{"stops.txt", @stops}, {"trips.txt", @trips}])

      for length <- 0..(byte_size(archive) - 1) do
        request = %{
          archive: {:memory, binary_part(archive, 0, length)},
          names: ["stops.txt"],
          bounds: @bounds,
          directory: tmp_dir
        }

        assert ZipReader.expand(request) == {:error, :not_an_archive}
      end
    end

    for {name, overrides, reason} <- [
          {"with more members than its directory holds", %{member_count: 2}, :corrupt_directory},
          {"with fewer members than its directory holds", %{member_count: 0}, :corrupt_directory},
          {"whose directory runs past it", %{directory_byte_count: 5_000}, :corrupt_directory},
          {"whose directory is placed elsewhere", %{directory_offset: 1}, :corrupt_directory},
          {"that spans disks", %{disk: 1}, :unsupported_archive},
          {"with ZIP64 records", %{directory_offset: 0xFFFFFFFF}, :unsupported_archive}
        ] do
      test "#{name} is refused", %{tmp_dir: tmp_dir} do
        archive =
          ZipFixture.archive([{"stops.txt", @stops}], unquote(Macro.escape(overrides)))

        assert expand(archive, tmp_dir) == {:error, unquote(reason)}
      end
    end

    test "that is not there is unreadable", %{tmp_dir: tmp_dir} do
      request = %{
        archive: {:file, Path.join(tmp_dir, "absent.zip")},
        names: ["stops.txt"],
        bounds: @bounds,
        directory: tmp_dir
      }

      assert ZipReader.expand(request) == {:error, {:unreadable_archive, :enoent}}
    end
  end

  test "a file that is already there is not written over", %{tmp_dir: tmp_dir} do
    path = Path.join(tmp_dir, "stops.txt")
    File.write!(path, "kept")

    request = %{
      archive: {:memory, ZipFixture.archive([{"stops.txt", @stops}])},
      names: ["stops.txt"],
      bounds: @bounds,
      directory: tmp_dir
    }

    assert ZipReader.expand(request) == {:error, {:unwritable_file, :eexist}}
    assert File.read!(path) == "kept"
  end
end
