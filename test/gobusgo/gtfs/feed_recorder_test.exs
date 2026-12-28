defmodule Gobusgo.Gtfs.FeedRecorderTest do
  # Records a feed over days of answers a plug scripts, into the local files
  # of a temporary directory and into a bucket held in memory, and observes
  # what is stored, what the next request asks, and what is found again. A
  # writer that stops after the archive stands in for a crash between the two
  # writes. No agency is asked for anything.
  use ExUnit.Case, async: true

  alias Gobusgo.Cleanup
  alias Gobusgo.Deleter
  alias Gobusgo.Gtfs.FeedRecorder
  alias Gobusgo.Gtfs.StoredFeeds
  alias Gobusgo.Reader
  alias Gobusgo.RetentionPolicy
  alias Gobusgo.Test.FakeS3
  alias Gobusgo.Test.ZipFixture
  alias Gobusgo.Writer

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @stub_name FeedRecorder
  @feed %{
    id: "vre",
    url: "https://feeds.example/vre.zip",
    redirect_hosts: ["feeds.example"],
    format: :schedule_zip
  }
  @first_id "0199c4a2-7e1b-7a3f-9d20-000000000001"
  @second_id "0199c4a2-7e1c-7a3f-9d20-000000000002"
  @first ZipFixture.archive([{"agency.txt", "first"}])
  @second ZipFixture.archive([{"agency.txt", "second"}])
  @etag "0x8DF6244A3B3C398"

  defmodule InterruptedWriter do
    @moduledoc false
    @behaviour Gobusgo.Writer

    @impl Gobusgo.Writer
    def write(%{destination: destination} = request, options) do
      {backend, options} = Keyword.pop!(options, :stores_with)
      {refused, options} = Keyword.pop!(options, :refuses)

      if String.ends_with?(destination, refused) do
        {:error, :io_failure}
      else
        backend.write(request, options)
      end
    end
  end

  defp storage(:local_file, base_dir) do
    options = [base_dir: base_dir]

    %{
      read: [backend: Reader.LocalFile] ++ options,
      write: [backend: Writer.LocalFile] ++ options,
      delete: [backend: Deleter.LocalFile] ++ options
    }
  end

  defp storage(:s3, _base_dir) do
    options = FakeS3.options(FakeS3.start(), "washington_dc/")

    %{
      read: [backend: Reader.S3] ++ options,
      write: [backend: Writer.S3] ++ options,
      delete: [backend: Deleter.S3] ++ options
    }
  end

  defp refusing(%{write: [{:backend, backend} | options]} = storage, suffix) do
    interrupted = [backend: InterruptedWriter, stores_with: backend, refuses: suffix]
    %{storage | write: interrupted ++ options}
  end

  defp answer(status, body \\ "", headers \\ [{"etag", @etag}]) do
    test_pid = self()

    Req.Test.stub(@stub_name, fn conn ->
      send(test_pid, {:asked, Plug.Conn.get_req_header(conn, "if-none-match")})

      conn =
        Enum.reduce(headers, conn, fn {k, v}, conn -> Plug.Conn.put_resp_header(conn, k, v) end)

      Plug.Conn.send_resp(conn, status, body)
    end)
  end

  defp record(storage, date, options \\ []) do
    defaults = [
      request_id: @first_id,
      now: DateTime.new!(date, ~T[09:30:00]),
      read_options: storage.read,
      write_options: storage.write,
      fetch_options: [
        plug: {Req.Test, @stub_name},
        retry_delay_ms_base: 1,
        clock: fn -> DateTime.new!(date, ~T[09:30:00]) end
      ]
    ]

    {feed, options} = Keyword.pop(options, :feed, @feed)
    FeedRecorder.record(feed, Keyword.merge(defaults, options))
  end

  defp newest(storage, date) do
    StoredFeeds.newest("vre", today: date, read_options: storage.read)
  end

  defp stored(storage) do
    request = %{prefix: "raw/gtfs/", limit: 100, order: :ascending, cursor: nil}
    {:ok, %{destinations: destinations}} = Reader.discover(request, storage.read)
    Enum.map(destinations, &String.replace_prefix(&1, "raw/gtfs/", ""))
  end

  defp write(storage, name, content) do
    request = %{destination: "raw/gtfs/" <> name, content: content}
    :ok = Writer.write(request, storage.write)
  end

  for backend <- [:local_file, :s3] do
    describe "with #{backend}" do
      setup %{tmp_dir: tmp_dir} do
        %{storage: storage(unquote(backend), tmp_dir)}
      end

      test "a new feed is stored with its sidecar and found again", %{storage: storage} do
        answer(200, @first)

        assert {:ok, %{kind: :fetched, copy: copy, content: @first, faults: []}} =
                 record(storage, ~D[2026-12-27])

        assert_received {:asked, []}

        assert stored(storage) == [
                 "dt=2026-12-27/vre/#{@first_id}.asked",
                 "dt=2026-12-27/vre/#{@first_id}.json",
                 "dt=2026-12-27/vre/#{@first_id}.zip"
               ]

        assert newest(storage, ~D[2026-12-27]) ==
                 %{held: %{copy: copy, content: @first}, faults: []}
      end

      test "a feed that has not changed is stored once a day", %{storage: storage} do
        answer(200, @first)
        {:ok, _fetched} = record(storage, ~D[2026-12-27])
        answer(304)

        assert {:ok, %{kind: :unchanged, carry: :not_needed, content: @first}} =
                 record(storage, ~D[2026-12-27])

        assert {:ok, %{carry: :stored}} = record(storage, ~D[2026-12-28])
        assert {:ok, %{carry: :not_needed}} = record(storage, ~D[2026-12-28])

        assert stored(storage) == [
                 "dt=2026-12-27/vre/#{@first_id}.asked",
                 "dt=2026-12-27/vre/#{@first_id}.json",
                 "dt=2026-12-27/vre/#{@first_id}.zip",
                 "dt=2026-12-28/vre/#{@first_id}.json",
                 "dt=2026-12-28/vre/#{@first_id}.zip"
               ]
      end

      test "a copy stored again keeps its fetch and its validators", %{storage: storage} do
        answer(200, @first)
        {:ok, %{copy: fetched}} = record(storage, ~D[2026-12-27])
        answer(304)
        {:ok, %{copy: carried}} = record(storage, ~D[2026-12-29], request_id: @second_id)

        assert carried == %{fetched | stored_on: ~D[2026-12-29]}
        assert newest(storage, ~D[2026-12-29]).held.copy == carried
      end

      test "a changed feed is stored beside the one before it", %{storage: storage} do
        answer(200, @first)
        {:ok, _fetched} = record(storage, ~D[2026-12-27])
        answer(200, @second, [{"etag", "second"}])
        {:ok, _fetched} = record(storage, ~D[2026-12-27], request_id: @second_id)

        assert_received {:asked, []}
        assert_received {:asked, [@etag]}

        assert %{content: @second, copy: %{etag: "second"}} =
                 newest(storage, ~D[2026-12-27]).held
      end

      test "a crash between the writes leaves no copy", %{storage: storage} do
        answer(200, @first)

        assert {:error, %{cause: {:write, :io_failure}}} =
                 storage |> refusing(".json") |> record(~D[2026-12-27])

        assert stored(storage) == [
                 "dt=2026-12-27/vre/#{@first_id}.asked",
                 "dt=2026-12-27/vre/#{@first_id}.zip"
               ]

        assert newest(storage, ~D[2026-12-27]) == %{held: nil, faults: []}
      end

      test "a crash while a copy is stored again is finished by the next run", %{
        storage: storage
      } do
        answer(200, @first)
        {:ok, %{copy: fetched}} = record(storage, ~D[2026-12-27])
        answer(304)

        assert {:ok, %{kind: :unchanged, carry: {:failed, :io_failure}, copy: ^fetched}} =
                 storage |> refusing(".json") |> record(~D[2026-12-28])

        assert newest(storage, ~D[2026-12-28]).held.copy == fetched
        assert {:ok, %{carry: :stored}} = record(storage, ~D[2026-12-28])
        assert newest(storage, ~D[2026-12-28]).held.copy.stored_on == ~D[2026-12-28]
      end

      test "a sidecar without its archive is passed over", %{storage: storage} do
        answer(200, @first)
        {:ok, _fetched} = record(storage, ~D[2026-12-27])
        write(storage, "dt=2026-12-28/vre/#{@second_id}.json", "{}")

        assert %{held: %{content: @first}, faults: []} = newest(storage, ~D[2026-12-28])
      end

      test "an archive its sidecar does not state is passed over and named", %{storage: storage} do
        answer(200, @first)
        {:ok, _fetched} = record(storage, ~D[2026-12-27])
        {:ok, sidecar} = Reader.read("raw/gtfs/dt=2026-12-27/vre/#{@first_id}.json", storage.read)
        write(storage, "dt=2026-12-28/vre/#{@first_id}.zip", @second)
        write(storage, "dt=2026-12-28/vre/#{@first_id}.json", sidecar)

        assert %{held: %{content: @first}, faults: faults} = newest(storage, ~D[2026-12-28])

        assert faults == [
                 %{
                   destination: "raw/gtfs/dt=2026-12-28/vre/#{@first_id}.zip",
                   reason: :content_mismatch
                 }
               ]
      end

      test "a feed that answers 304 each day outlives the retention", %{storage: storage} do
        answer(200, @first)
        {:ok, _fetched} = record(storage, ~D[2026-12-01])
        answer(304)

        for day_count <- 1..20 do
          date = Date.add(~D[2026-12-01], day_count)
          assert {:ok, %{carry: :stored}} = record(storage, date)

          assert {:ok, %{failed_count: 0}} =
                   Cleanup.run(RetentionPolicy.rules(),
                     today: date,
                     read_options: storage.read,
                     delete_options: storage.delete
                   )
        end

        dates = for "dt=" <> <<date::binary-size(10)>> <> _rest <- stored(storage), do: date
        assert Enum.min_max(dates) == {"2026-12-07", "2026-12-21"}
        assert %{held: %{content: @first}, faults: []} = newest(storage, ~D[2026-12-21])
      end
    end
  end

  describe "the newest copy" do
    setup %{tmp_dir: tmp_dir} do
      storage = storage(:local_file, tmp_dir)
      answer(200, @first)
      {:ok, _fetched} = record(storage, ~D[2026-12-01])
      %{storage: storage}
    end

    test "is found on the oldest day the retention keeps", %{storage: storage} do
      assert %{held: %{content: @first}} = newest(storage, ~D[2026-12-15])
      assert newest(storage, ~D[2026-12-16]) == %{held: nil, faults: []}
    end

    test "is another feed's alone", %{storage: storage} do
      options = [today: ~D[2026-12-01], read_options: storage.read]
      assert StoredFeeds.newest("art", options) == %{held: nil, faults: []}
    end

    test "of a storage that cannot be listed is none, with each day named", %{storage: storage} do
      options = [today: ~D[2026-12-01], read_options: storage.read ++ [entries_max: 1]]
      assert %{held: nil, faults: [fault]} = StoredFeeds.newest("vre", options)

      assert fault == %{
               destination: "raw/gtfs/dt=2026-12-01/vre/",
               reason: :discovery_too_large
             }
    end
  end

  describe "a request" do
    setup %{tmp_dir: tmp_dir}, do: %{storage: storage(:local_file, tmp_dir)}

    test "gives no condition from a copy of another address", %{storage: storage} do
      answer(200, @first)
      {:ok, _fetched} = record(storage, ~D[2026-12-27])
      assert_received {:asked, []}
      moved = %{@feed | url: "https://feeds.example/moved.zip"}
      {:ok, _fetched} = record(storage, ~D[2026-12-27], feed: moved, request_id: @second_id)

      assert_received {:asked, []}
    end

    test "that fails stores the note of it alone", %{storage: storage} do
      for {status, body, failure} <- [
            {404, "", {:http_status, 404}},
            {304, "", :unexpected_not_modified},
            {200, "<html></html>", {:not_an_archive, :not_an_archive}}
          ] do
        answer(status, body)

        assert record(storage, ~D[2026-12-27]) ==
                 {:error, %{cause: {:fetch, failure}, faults: []}}
      end

      assert stored(storage) == ["dt=2026-12-27/vre/#{@first_id}.asked"]
    end

    test "is not made where its note cannot be stored", %{storage: storage} do
      answer(200, @first)

      assert storage |> refusing(".asked") |> record(~D[2026-12-27]) ==
               {:error, %{cause: {:write, :io_failure}, faults: []}}

      refute_received {:asked, _validators}
    end

    test "made while a copy is held leaves no note", %{storage: storage} do
      answer(200, @first)
      {:ok, _fetched} = record(storage, ~D[2026-12-27])
      answer(503)
      {:error, _failure} = record(storage, ~D[2026-12-28], request_id: @second_id)

      refute Enum.any?(stored(storage), &(&1 =~ @second_id))
    end

    test "that fails leaves the copy held", %{storage: storage} do
      answer(200, @first)
      {:ok, _fetched} = record(storage, ~D[2026-12-27])
      answer(503)
      assert {:error, _failure} = record(storage, ~D[2026-12-28])

      assert %{held: %{content: @first}} = newest(storage, ~D[2026-12-28])
    end
  end
end
