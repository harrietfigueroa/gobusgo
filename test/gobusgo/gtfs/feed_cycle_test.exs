defmodule Gobusgo.Gtfs.FeedCycleTest do
  # Runs checks of small feeds, written by hand, over a stubbed network, and
  # observes the views the records reach, the files stored and read, the
  # requests made, and the log. Route 1 of every feed runs from A to B every
  # day, and each other route from B to C. The first check is at noon on
  # Monday the 28th of December 2026 in Washington. The log cases count the
  # lines of a whole capture, which holds the lines of every test running at
  # the time, hence the non-async case.
  use ExUnit.Case, async: false

  import ExUnit.CaptureLog

  alias Gobusgo.Cleanup
  alias Gobusgo.Credits.Permission
  alias Gobusgo.Deleter
  alias Gobusgo.Gtfs.FeedCycle
  alias Gobusgo.Gtfs.FeedProgress
  alias Gobusgo.Gtfs.FeedRebuild
  alias Gobusgo.Gtfs.Feeds
  alias Gobusgo.Publisher
  alias Gobusgo.Reader
  alias Gobusgo.RetentionPolicy
  alias Gobusgo.Scheduler
  alias Gobusgo.Test.Regions
  alias Gobusgo.Test.ZipFixture
  alias Gobusgo.Transit.AgencyRecords
  alias Gobusgo.Transit.AgencyView
  alias Gobusgo.Transit.FetchView
  alias Gobusgo.Transit.RoutePathRecords
  alias Gobusgo.Transit.RouteRecords
  alias Gobusgo.Transit.RouteScheduleRecords
  alias Gobusgo.Transit.RouteScheduleView
  alias Gobusgo.Transit.StopRecords
  alias Gobusgo.Transit.StopView
  alias Gobusgo.Writer

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @stub_name FeedCycle
  @tasks __MODULE__.Tasks
  @progress __MODULE__.Progress
  @agencies __MODULE__.Agencies
  @routes __MODULE__.Routes
  @paths __MODULE__.Paths
  @stops __MODULE__.Stops
  @schedules __MODULE__.Schedules
  @views [@agencies, @routes, @paths, @stops, @schedules]

  @noon ~U[2026-12-28 17:00:00Z]
  @dates [~D[2026-12-27], ~D[2026-12-28], ~D[2026-12-29]]
  @route_count_max 32

  defmodule ReportingReader do
    @moduledoc false
    @behaviour Gobusgo.Reader

    @impl Gobusgo.Reader
    def read(destination, options) do
      {test_process, options} = Keyword.pop!(options, :reports_to)
      send(test_process, {:read, destination})
      Gobusgo.Reader.LocalFile.read(destination, options)
    end

    @impl Gobusgo.Reader
    def discover(request, options) do
      Gobusgo.Reader.LocalFile.discover(request, Keyword.delete(options, :reports_to))
    end
  end

  defmodule CrashingReader do
    @moduledoc false
    @behaviour Gobusgo.Reader

    @impl Gobusgo.Reader
    def read(_destination, _options), do: raise("the reader crashed")

    @impl Gobusgo.Reader
    def discover(_request, _options), do: raise("the reader crashed")
  end

  setup %{tmp_dir: tmp_dir} do
    start_supervised!({Task.Supervisor, name: @tasks})
    start_supervised!({FeedProgress, name: @progress})
    start_supervised!({AgencyView, name: @agencies, pubsub: Gobusgo.PubSub})
    start_supervised!(fetch_view(@routes, RouteRecords), id: @routes)
    start_supervised!(fetch_view(@paths, RoutePathRecords), id: @paths)

    start_supervised!(
      {StopView,
       name: @stops,
       pubsub: Gobusgo.PubSub,
       route_count_max: @route_count_max,
       stop_count_max: 100}
    )

    start_supervised!(schedule_view(), id: @schedules)
    %{region: Regions.washington_dc_serving(["art"]), storage: [base_dir: tmp_dir]}
  end

  defp fetch_view(name, records) do
    {FetchView,
     name: name, pubsub: Gobusgo.PubSub, records: records, id_count_max: @route_count_max}
  end

  defp schedule_view, do: {RouteScheduleView, name: @schedules, route_count_max: @route_count_max}

  defp subscribers do
    %{
      AgencyRecords.topic() => {AgencyView, :apply_records, [@agencies]},
      RouteRecords.topic() => {FetchView, :apply_records, [@routes]},
      RoutePathRecords.topic() => {FetchView, :apply_records, [@paths]},
      StopRecords.topic() => {StopView, :apply_records, [@stops]},
      RouteScheduleRecords.topic() => {RouteScheduleView, :apply_records, [@schedules]}
    }
  end

  # An archive with the routes `route_ids`, whose calendar runs every day.
  defp feed(route_ids, changes \\ %{}) do
    files = %{
      "agency.txt" =>
        "agency_id,agency_name,agency_url,agency_timezone\n1,ART,http://a.example,America/New_York\n",
      "calendar.txt" =>
        "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n" <>
          "Daily,1,1,1,1,1,1,1,20261005,20271231\n",
      "routes.txt" =>
        "route_id,agency_id,route_short_name\n" <>
          Enum.map_join(route_ids, &"#{&1},1,#{&1}\n"),
      "stops.txt" =>
        "stop_id,stop_name,stop_lat,stop_lon\n" <>
          "A,ALPHA,38.8,-77.1\nB,BRAVO,38.81,-77.1\nC,COCA,38.82,-77.1\n",
      "trips.txt" =>
        "trip_id,route_id,service_id\n" <> Enum.map_join(route_ids, &"T#{&1},#{&1},Daily\n"),
      "stop_times.txt" =>
        "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n" <>
          Enum.map_join(route_ids, fn id ->
            {from, to} = if id == 1, do: {"A", "B"}, else: {"B", "C"}
            "T#{id},12:00:00,12:00:00,#{from},1\nT#{id},12:10:00,12:10:00,#{to},2\n"
          end)
    }

    files |> Map.merge(changes) |> Enum.to_list() |> ZipFixture.archive()
  end

  # A feed that is refused at the second line of its trips.txt, another one
  # for each `number`.
  defp refused_feed(number \\ 1) do
    feed([1], %{"trips.txt" => "trip_id,route_id,service_id\nT#{number},SECRET,Daily\n"})
  end

  # A feed that is refused at the second line of its stops.txt, which has a
  # comma no quotation marks enclose.
  defp misshapen_feed do
    feed([1], %{
      "stops.txt" => "stop_id,stop_name,stop_lat,stop_lon\nA,SECRET, NORTH,38.8,-77.1\n"
    })
  end

  defp etag(archive), do: Integer.to_string(:erlang.phash2(archive))

  # Answers a request for each feed with its answer: an archive, which is a
  # 304 to a request that names it, or a status.
  defp answer(answers) do
    test_process = self()

    Req.Test.stub(@stub_name, fn conn ->
      %{id: feed_id} = Enum.find(Feeds.all(), &(URI.parse(&1.url).host == conn.host))
      validators = Plug.Conn.get_req_header(conn, "if-none-match")
      send(test_process, {:asked, feed_id})
      send(test_process, {:condition, validators})

      case Map.fetch!(answers, feed_id) do
        status when is_integer(status) ->
          Plug.Conn.send_resp(conn, status, "")

        archive ->
          etag = etag(archive)

          if etag in validators do
            Plug.Conn.send_resp(conn, 304, "")
          else
            conn |> Plug.Conn.put_resp_header("etag", etag) |> Plug.Conn.send_resp(200, archive)
          end
      end
    end)
  end

  defp asked do
    receive do
      {:asked, feed_id} -> [feed_id | asked()]
    after
      0 -> []
    end
  end

  # The entity tags each request named.
  defp conditions do
    receive do
      {:condition, validators} -> [validators | conditions()]
    after
      0 -> []
    end
  end

  defp archives_read do
    receive do
      {:read, destination} ->
        if Path.extname(destination) == ".zip",
          do: [destination | archives_read()],
          else: archives_read()
    after
      0 -> []
    end
  end

  defp check(%{region: region, storage: storage} = context, now, changes \\ []) do
    {subscribers, changes} = Keyword.pop_lazy(changes, :subscribers, &subscribers/0)
    {limits, changes} = Keyword.pop(changes, :limits, [])
    {reader, changes} = Keyword.pop(changes, :read_options, backend: Reader.LocalFile)

    options = [
      task_supervisor: @tasks,
      progress: @progress,
      views: @views,
      clock: fn -> now end,
      record_options: [
        read_options: reader ++ storage,
        write_options: [backend: Writer.LocalFile] ++ storage,
        fetch_options: [
          plug: {Req.Test, @stub_name},
          retry_delay_ms_base: 1,
          clock: fn -> now end
        ]
      ],
      process_options: process_options(context, subscribers) ++ limits
    ]

    {:ok, counts} = FeedCycle.run(region, Keyword.merge(options, changes))
    counts
  end

  # What an instance does with the copies stored before its first check.
  defp rebuild(%{region: region} = context, now, changes \\ []) do
    FeedRebuild.run(region, Keyword.merge(rebuild_options(context, now), changes))
  end

  defp rebuild_options(context, now) do
    [
      task_supervisor: @tasks,
      progress: @progress,
      views: @views,
      clock: fn -> now end,
      read_options: [backend: Reader.LocalFile] ++ context.storage,
      process_options: process_options(context, subscribers())
    ]
  end

  defp process_options(%{tmp_dir: tmp_dir}, subscribers) do
    [
      working_directory: Path.join(tmp_dir, "work"),
      publish_options: [backend: Publisher.InProcess, subscribers: subscribers]
    ]
  end

  defp logged(context, now, changes \\ []) do
    logged_by(fn -> check(context, now, changes) end)
  end

  defp logged_by(fun) do
    lines =
      [metadata: :all, format: "$level $message $metadata\n", colors: [enabled: false]]
      |> capture_log(fun)
      |> String.split("\n", trim: true)

    Enum.filter(lines, &(&1 =~ "GTFS"))
  end

  defp clean_up(%{storage: storage}, today) do
    {:ok, %{failed_count: 0}} =
      Cleanup.run(RetentionPolicy.rules(),
        today: today,
        read_options: [backend: Reader.LocalFile] ++ storage,
        delete_options: [backend: Deleter.LocalFile] ++ storage
      )
  end

  # The day each copy of the feed is stored on, and its request identifier.
  defp stored(context, feed_id), do: for({date, _id} <- copies(context, feed_id), do: date)
  defp stored_ids(context, feed_id), do: for({_date, id} <- copies(context, feed_id), do: id)

  defp copies(%{storage: storage}, feed_id) do
    request = %{prefix: "raw/gtfs/", limit: 100, order: :ascending, cursor: nil}

    {:ok, %{destinations: destinations}} =
      Reader.discover(request, [backend: Reader.LocalFile] ++ storage)

    for destination <- destinations,
        ["raw", "gtfs", "dt=" <> date, ^feed_id, name] <- [String.split(destination, "/")],
        Path.extname(name) == ".zip",
        do: {date, Path.rootname(name)}
  end

  defp route_ids(feed_id) do
    case FetchView.current_fetch(@routes, feed_id) do
      nil -> nil
      %{route_ids: route_ids} -> route_ids
    end
  end

  defp trip_counts(route_id) do
    for date <- RouteScheduleView.service_dates(@schedules, route_id) do
      %{schedule: %{trips: trips}} = RouteScheduleView.schedule(@schedules, route_id, date)
      {date, length(trips)}
    end
  end

  defp minutes_after(time, count), do: DateTime.add(time, count, :minute)

  test "a first feed is stored and fills the views", context do
    answer(%{"art" => feed([1, 2])})
    assert %{feed_count: 1, due_count: 1, failed_count: 0} = check(context, @noon)

    assert stored(context, "art") == ["2026-12-28"]
    assert AgencyView.current_fetch(@agencies, "art").agency_ids == ["art"]
    assert route_ids("art") == ["art_1", "art_2"]
    assert StopView.stop_ids(@stops) == ["art_A", "art_B", "art_C"]
    assert %{directions: [_direction]} = FetchView.current_fetch(@paths, "art_1")
    assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
  end

  test "a feed that has not changed is asked for once an hour and not processed again", context do
    answer(%{"art" => feed([1])})
    check(context, @noon)
    request_id = FetchView.request_id(@routes, "art")

    assert %{due_count: 0} = check(context, minutes_after(@noon, 5))
    assert %{due_count: 1, failed_count: 0} = check(context, minutes_after(@noon, 60))

    assert asked() == ["art", "art"]
    assert FetchView.request_id(@routes, "art") == request_id
  end

  test "a changed feed takes the place of the one before it", context do
    answer(%{"art" => feed([1, 2])})
    check(context, @noon)
    answer(%{"art" => feed([1])})
    check(context, minutes_after(@noon, 60))

    assert stored(context, "art") == ["2026-12-28", "2026-12-28"]
    assert route_ids("art") == ["art_1"]
    assert StopView.stop_ids(@stops) == ["art_A", "art_B"]
    assert trip_counts("art_2") == Enum.map(@dates, &{&1, 0})
  end

  describe "a refused feed" do
    setup context do
      answer(%{"art" => feed([1])})
      check(context, @noon)
      answer(%{"art" => refused_feed()})
      asked()
      :ok
    end

    test "is stored and leaves the views as they were", context do
      assert %{failed_count: 1} = check(context, minutes_after(@noon, 60))

      assert stored(context, "art") == ["2026-12-28", "2026-12-28"]
      assert route_ids("art") == ["art_1"]
      assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
    end

    test "is refused once, and again only when the dates move", context do
      assert [older, refusal] = logged(context, minutes_after(@noon, 60))
      assert refusal =~ "outcome=refused"
      assert older =~ "GTFS older copy in use"
      assert logged(context, minutes_after(@noon, 65)) == []
      assert [unchanged] = logged(context, minutes_after(@noon, 120))
      assert unchanged =~ "outcome=unchanged"
      assert unchanged =~ "processing=already_refused"
      assert [moved] = logged(context, ~U[2026-12-29 05:01:00Z])
      assert moved =~ "outcome=refused"
    end
  end

  describe "when the service dates move at local midnight" do
    setup context do
      answer(%{"art" => feed([1])})
      check(context, ~U[2026-12-29 04:58:00Z])
      asked()
      %{moved_dates: Enum.map(@dates, &Date.add(&1, 1))}
    end

    test "the stored copy is processed for them with no request", context do
      assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
      check(context, ~U[2026-12-29 05:03:00Z])

      assert asked() == []
      assert trip_counts("art_1") == Enum.map(context.moved_dates, &{&1, 1})
    end

    test "the records name a new request and the same fetch time", context do
      before = FetchView.current_fetch(@routes, "art")
      check(context, ~U[2026-12-29 05:03:00Z])
      moved = FetchView.current_fetch(@routes, "art")

      assert moved.request_id != before.request_id
      assert moved.fetched_at == before.fetched_at
    end

    test "the feed is asked for at the next check", context do
      check(context, ~U[2026-12-29 05:03:00Z])
      request_id = FetchView.request_id(@routes, "art")
      check(context, ~U[2026-12-29 05:08:00Z])

      assert asked() == ["art"]
      assert FetchView.request_id(@routes, "art") == request_id
    end

    test "an agency that does not answer changes nothing", context do
      answer(%{"art" => 503})
      check(context, ~U[2026-12-29 05:03:00Z])
      assert trip_counts("art_1") == Enum.map(context.moved_dates, &{&1, 1})
    end

    test "a copy that is gone is a failure, and the feed is asked for again", context do
      File.rm_rf!(Path.join(context.tmp_dir, "raw"))
      assert %{failed_count: 1} = check(context, ~U[2026-12-29 05:03:00Z])
      assert %{failed_count: 0} = check(context, ~U[2026-12-29 05:08:00Z])
      assert trip_counts("art_1") == Enum.map(context.moved_dates, &{&1, 1})
    end
  end

  describe "a publication that fails midway" do
    # The path records follow those of the routes and the stops.
    defp failing_subscribers, do: Map.delete(subscribers(), RoutePathRecords.topic())

    test "stops there and is finished by the next check, with no request", context do
      answer(%{"art" => feed([1])})
      assert %{failed_count: 1} = check(context, @noon, subscribers: failing_subscribers())
      assert route_ids("art") == ["art_1"]
      assert trip_counts("art_1") == []

      assert %{failed_count: 0} = check(context, minutes_after(@noon, 5))
      assert asked() == ["art"]
      assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
      assert %{due_count: 0} = check(context, minutes_after(@noon, 10))
    end

    test "leaves no route behind that a later feed lacks", context do
      answer(%{"art" => feed([1, 2])})
      check(context, @noon)
      answer(%{"art" => feed([1, 3])})
      check(context, minutes_after(@noon, 60), subscribers: failing_subscribers())
      assert "art_3" in route_ids("art")
      answer(%{"art" => feed([1])})
      check(context, minutes_after(@noon, 120))

      assert StopView.stop_ids(@stops) == ["art_A", "art_B"]
      assert trip_counts("art_2") == Enum.map(@dates, &{&1, 0})
      assert trip_counts("art_3") == Enum.map(@dates, &{&1, 0})
    end
  end

  describe "a process that passes a bound" do
    setup context do
      answer(%{"art" => feed([1])})
      check(context, @noon)
      answer(%{"art" => feed(Enum.to_list(1..30))})
      :ok
    end

    # The two bounds are passed while the feed is read and while it is
    # published.
    for {bound, limit, cause} <- [
          {"heap cap", [heap_bytes_max: 200_000], "killed"},
          {"deadline", [deadline_ms: 100], "deadline_exceeded"}
        ] do
      test "its #{bound} is killed, and the views and the disk are as before", context do
        subscribers = Map.put(subscribers(), AgencyRecords.topic(), {__MODULE__, :stall, []})
        changes = [limits: unquote(limit), subscribers: subscribers]
        lines = logged(context, minutes_after(@noon, 60), changes)
        assert [line] = Enum.reject(lines, &(&1 =~ "GTFS older copy in use"))

        assert line =~ "error GTFS feed asked for"
        assert line =~ "outcome=failed"
        assert line =~ "process_cause=#{unquote(cause)}"
        assert route_ids("art") == ["art_1"]
        refute File.exists?(Path.join(context.tmp_dir, "work"))
      end
    end

    test "is started again with the next request", context do
      check(context, minutes_after(@noon, 60), limits: [heap_bytes_max: 200_000])
      assert %{due_count: 0} = check(context, minutes_after(@noon, 65))
      assert %{failed_count: 0} = check(context, minutes_after(@noon, 120))
      assert length(route_ids("art")) == 30
    end
  end

  def stall(_values), do: Process.sleep(:infinity)

  test "a process that crashes is logged without what it was working on", context do
    answer(%{"art" => feed([1])})
    subscribers = Map.put(subscribers(), StopRecords.topic(), {__MODULE__, :crash, []})
    log = capture_log([metadata: :all], fn -> check(context, @noon, subscribers: subscribers) end)

    assert log =~ "process_cause=crashed"
    refute log =~ "ALPHA"
  end

  def crash(values), do: raise(Enum.join(values))

  test "a provider that is not permitted has its feed neither asked for nor processed", context do
    region = Regions.washington_dc_serving(["art", "vre"])
    answer(%{"art" => feed([1]), "vre" => feed([1])})
    check(%{context | region: region}, @noon)
    assert Enum.sort(asked()) == ["art", "vre"]

    refused = Permission.every_use({:refused, ~D[2026-12-28]})
    region = Regions.with_permissions(%{region: region, id: "vre", permissions: refused})
    context = %{context | region: region}
    assert %{feed_count: 1} = check(context, ~U[2026-12-29 05:03:00Z])
    check(context, ~U[2026-12-29 05:08:00Z])

    assert asked() == ["art"]
    assert stored(context, "vre") == ["2026-12-28"]
    assert trip_counts("vre_1") == Enum.map(@dates, &{&1, 1})
  end

  test "a feed that fails holds back no other", context do
    region = Regions.washington_dc_serving(["fairfax", "art", "vre"])
    answer(%{"fairfax" => 503, "art" => feed([1]), "vre" => feed([1, 2])})
    lines = logged(%{context | region: region}, @noon)

    assert [failed, art, vre] = lines
    assert failed =~ "error GTFS feed asked for"
    assert failed =~ "agency_id=fairfax"
    assert failed =~ "ask_cause=fetch:http_status:503"
    assert art =~ "agency_id=art"
    assert vre =~ "agency_id=vre"
    assert route_ids("fairfax") == nil
    assert route_ids("art") == ["art_1"]
    assert route_ids("vre") == ["vre_1", "vre_2"]
  end

  describe "a feed with a row of another field count" do
    setup context do
      %{context: %{context | region: Regions.washington_dc_serving(["art", "vre"])}}
    end

    defp assert_misshapen(line) do
      assert line =~ "agency_id=art"
      assert line =~ "outcome=refused"
      assert line =~ "process_cause=field_count:5:4"
      assert line =~ "file_name=stops.txt"
      assert line =~ "line_number=2"
      refute line =~ "SECRET"
    end

    test "is logged as refused, and the feed after it is published", %{context: context} do
      answer(%{"art" => misshapen_feed(), "vre" => feed([1])})
      assert [refused, published] = logged(context, @noon)

      assert_misshapen(refused)
      assert published =~ "agency_id=vre"
      assert asked() == ["art", "vre"]
      assert {route_ids("art"), route_ids("vre")} == {nil, ["vre_1"]}
    end

    test "is so at a start, where every feed is rebuilt", %{context: context} do
      answer(%{"art" => feed([1]), "vre" => feed([1])})
      check(context, @noon)
      answer(%{"art" => misshapen_feed(), "vre" => feed([1])})
      check(context, minutes_after(@noon, 60))
      restart_all()
      now = minutes_after(@noon, 65)
      options = [region: context.region] ++ rebuild_options(context, now)
      lines = logged_by(fn -> start_supervised!({FeedRebuild, options}) end)

      assert [_older_in_use, refused, _published, whole] = lines
      assert_misshapen(refused)
      assert whole =~ "GTFS feeds rebuilt"
      assert {route_ids("art"), route_ids("vre")} == {["art_1"], ["vre_1"]}
    end
  end

  test "a feed that cannot be had is read from the copy stored", context do
    answer(%{"art" => feed([1])})
    check(context, @noon)
    restart(@progress, {FeedProgress, name: @progress}, FeedProgress)
    restart(@schedules, schedule_view(), @schedules)
    answer(%{"art" => 503})

    assert [line] = logged(context, minutes_after(@noon, 5))
    assert line =~ "outcome=failed"
    assert line =~ "processing=published"
    assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
  end

  test "a view that was started anew is filled again, with no request", context do
    answer(%{"art" => feed([1])})
    check(context, @noon)
    restart(@schedules, schedule_view(), @schedules)
    assert trip_counts("art_1") == []
    check(context, minutes_after(@noon, 5))

    assert asked() == ["art"]
    assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
  end

  defp restart(_name, child, id) do
    :ok = stop_supervised(id)
    start_supervised!(child, id: id)
  end

  # What a restart of the node leaves of the cycle and the views read here.
  defp restart_all do
    restart(@progress, {FeedProgress, name: @progress}, FeedProgress)
    restart(@routes, fetch_view(@routes, RouteRecords), @routes)
    restart(@paths, fetch_view(@paths, RoutePathRecords), @paths)
    restart(@schedules, schedule_view(), @schedules)
  end

  describe "while the newest copy is refused" do
    setup context do
      answer(%{"art" => feed([1])})
      check(context, @noon)
      answer(%{"art" => refused_feed()})
      check(context, minutes_after(@noon, 60))
      asked()
      :ok
    end

    test "the copy before it follows the dates across two midnights", context do
      for day_count <- 1..2 do
        midnight = DateTime.add(~U[2026-12-28 05:03:00Z], day_count, :day)
        check(context, midnight)
        assert trip_counts("art_1") == Enum.map(@dates, &{Date.add(&1, day_count), 1})
        check(context, minutes_after(midnight, 60))
      end
    end

    test "a good copy after it is used at once", context do
      check(context, ~U[2026-12-29 05:03:00Z])
      answer(%{"art" => feed([1, 3])})
      assert %{failed_count: 0} = check(context, ~U[2026-12-29 05:08:00Z])

      assert route_ids("art") == ["art_1", "art_3"]
      assert trip_counts("art_3") == Enum.map(@dates, &{Date.add(&1, 1), 1})
    end

    test "the request names the refused copy still", context do
      check(context, ~U[2026-12-29 05:03:00Z])
      conditions()
      check(context, ~U[2026-12-29 05:08:00Z])
      check(context, ~U[2026-12-29 06:03:00Z])

      assert conditions() == [[etag(refused_feed())], [etag(refused_feed())]]
      assert length(Enum.uniq(stored_ids(context, "art"))) == 2
    end

    test "a restart fills the views from the copy before it", context do
      restart_all()
      check(context, minutes_after(@noon, 65))
      assert route_ids("art") == ["art_1"]
      assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
    end

    test "the rebuild at a start fills them, and leaves the first check to ask", context do
      restart_all()
      assert %{published_count: 1, failed_count: 0} = rebuild(context, minutes_after(@noon, 65))
      assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
      request_id = FetchView.request_id(@routes, "art")
      check(context, minutes_after(@noon, 65))
      assert asked() == ["art"]
      assert FetchView.request_id(@routes, "art") == request_id
    end

    test "a restart after a midnight does so while the agency is down", context do
      check(context, ~U[2026-12-29 05:03:00Z])
      restart_all()
      answer(%{"art" => 503})
      check(context, ~U[2026-12-30 05:03:00Z])
      assert trip_counts("art_1") == Enum.map(@dates, &{Date.add(&1, 2), 1})
    end

    test "a view that was started anew is filled from the copy before it", context do
      restart(@schedules, schedule_view(), @schedules)
      check(context, minutes_after(@noon, 65))
      assert asked() == []
      assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
    end

    test "it is read from the store once for the same dates", context do
      midnight = ~U[2026-12-29 05:03:00Z]
      changes = [read_options: [backend: ReportingReader, reports_to: self()]]
      check(context, midnight, changes)
      assert length(archives_read()) == 2

      check(context, minutes_after(midnight, 5))
      restart(@schedules, schedule_view(), @schedules)
      check(context, minutes_after(midnight, 10), changes)
      assert [archive] = archives_read()
      assert archive =~ hd(stored_ids(context, "art"))
    end

    test "both copies outlive the retention for as long as the agency answers", context do
      for day_count <- 1..20 do
        now = DateTime.add(@noon, day_count, :day)
        check(context, now)
        check(context, minutes_after(now, 60))
        clean_up(context, DateTime.to_date(now))
      end

      restart_all()
      now = DateTime.add(@noon, 20 * 24 + 2, :hour)
      check(context, now)

      assert length(Enum.uniq(stored_ids(context, "art"))) == 2
      assert Enum.min(stored(context, "art")) == "2027-01-03"
      assert trip_counts("art_1") == Enum.map(@dates, &{Date.add(&1, 20), 1})
    end

    test "both copies are gone 14 days after the agency's last answer", context do
      answer(%{"art" => 503})

      for day_count <- 1..15 do
        now = DateTime.add(@noon, day_count, :day)
        check(context, now)
        clean_up(context, DateTime.to_date(now))
      end

      assert stored(context, "art") == []
    end
  end

  describe "where no stored copy can be used" do
    test "the views stay empty and the copies are left alone until the dates move", context do
      for {count, minute_count} <- [{1, 0}, {2, 60}] do
        answer(%{"art" => refused_feed(count)})
        assert %{failed_count: 1} = check(context, minutes_after(@noon, minute_count))
      end

      assert route_ids("art") == nil
      assert %{due_count: 0} = check(context, minutes_after(@noon, 65))
      assert [line] = logged(context, minutes_after(@noon, 120))
      assert line =~ "processing=already_refused"
      assert [moved] = logged(context, ~U[2026-12-29 05:03:00Z])
      assert moved =~ "outcome=refused"
      assert moved =~ "older_processing=refused"
      assert moved =~ "tried_count=2"
    end

    test "a copy that is accepted after them is used at once", context do
      answer(%{"art" => refused_feed()})
      check(context, @noon)
      answer(%{"art" => feed([1])})
      assert %{failed_count: 0} = check(context, minutes_after(@noon, 60))
      assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
    end
  end

  test "a check tries three copies, and the next goes on from there", context do
    answer(%{"art" => feed([1])})
    check(context, @noon)

    for count <- 1..5 do
      answer(%{"art" => refused_feed(count)})
      check(context, minutes_after(@noon, count * 60))
    end

    restart_all()
    now = minutes_after(@noon, 305)
    check(context, now)
    assert trip_counts("art_1") == []
    asked()
    check(context, minutes_after(now, 5))
    assert asked() == []
    assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
    assert %{due_count: 0} = check(context, minutes_after(now, 10))
  end

  test "a newer copy that fails midway leaves the one before it whole", context do
    answer(%{"art" => feed([1])})
    check(context, @noon)
    answer(%{"art" => feed([1, 3])})
    crashing = {__MODULE__, :crash_on_route_3, []}
    subscribers = Map.put(subscribers(), RoutePathRecords.topic(), crashing)

    for minute_count <- [60, 120] do
      now = minutes_after(@noon, minute_count)
      assert %{failed_count: 1} = check(context, now, subscribers: subscribers)
      assert route_ids("art") == ["art_1"]
      assert StopView.stop_ids(@stops) == ["art_A", "art_B"]
      assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
    end

    assert %{failed_count: 0} = check(context, minutes_after(@noon, 180))
    assert route_ids("art") == ["art_1", "art_3"]
  end

  # Only the feed with route 3 has a path that stops at C.
  def crash_on_route_3(values) do
    if Enum.any?(values, &(&1 =~ "art_C")), do: raise("route 3")
    FetchView.apply_records(@paths, values)
  end

  describe "the rebuild at a start" do
    setup context do
      region = Regions.washington_dc_serving(["fairfax", "art"])
      answer(%{"art" => feed([1]), "fairfax" => feed([1, 2])})
      check(%{context | region: region}, @noon)
      restart_all()
      asked()
      %{region: region}
    end

    test "fills the views from every feed's stored copy with no request", context do
      result = rebuild(context, minutes_after(@noon, 5))

      assert result == %{
               feed_count: 2,
               published_count: 2,
               failed_count: 0,
               absent_count: 0,
               skipped_count: 0
             }

      assert {route_ids("art"), route_ids("fairfax")} == {["art_1"], ["fairfax_1", "fairfax_2"]}
      assert trip_counts("fairfax_2") == Enum.map(@dates, &{&1, 1})
      assert asked() == []
    end

    test "leaves the first check a request that names the stored copy", context do
      rebuild(context, minutes_after(@noon, 5))
      conditions()
      assert %{failed_count: 0} = check(context, minutes_after(@noon, 5))

      assert conditions() == [[etag(feed([1, 2]))], [etag(feed([1]))]]
    end

    test "reads no copy of a provider that is not permitted", context do
      region =
        Regions.with_permissions(%{
          region: context.region,
          id: "fairfax",
          permissions: Permission.every_use({:refused, ~D[2026-12-25]})
        })

      reader = [backend: ReportingReader, reports_to: self()] ++ context.storage
      result = rebuild(%{context | region: region}, minutes_after(@noon, 5), read_options: reader)

      assert %{feed_count: 1, published_count: 1} = result
      assert [archive] = archives_read()
      assert archive =~ "/art/"
      assert route_ids("fairfax") == nil
    end

    test "begins no feed there is no time left for", context do
      result = rebuild(context, minutes_after(@noon, 5), budget_ms: 1_000)
      assert %{published_count: 0, skipped_count: 2} = result
      assert route_ids("art") == nil
    end

    test "leaves a feed with no copy to the first check", context do
      region = Regions.washington_dc_serving(["art", "vre"])
      context = %{context | region: region}
      result = rebuild(context, minutes_after(@noon, 5))

      assert %{published_count: 1, absent_count: 1, failed_count: 0} = result
      answer(%{"art" => feed([1]), "vre" => feed([1])})
      check(context, minutes_after(@noon, 5))
      assert route_ids("vre") == ["vre_1"]
    end

    test "has attempted the feeds it published and no other", context do
      region = Regions.washington_dc_serving(["art", "vre"])
      rebuild(%{context | region: region}, minutes_after(@noon, 5))

      assert {attempted?("art"), attempted?("vre")} == {true, false}
    end

    test "logs a line for each feed it read and one for the whole", context do
      region = Regions.washington_dc_serving(["art", "vre"])
      now = minutes_after(@noon, 5)
      lines = logged_by(fn -> rebuild(%{context | region: region}, now) end)

      assert [feed_line, whole] = lines
      assert feed_line =~ "info GTFS stored feed processed"
      assert feed_line =~ "agency_id=art"
      assert whole =~ "info GTFS feeds rebuilt"
      assert whole =~ "published_count=1"
    end

    test "runs as a child that ends before the next one starts", context do
      options = [region: context.region] ++ rebuild_options(context, minutes_after(@noon, 5))
      assert start_supervised({FeedRebuild, options}) == {:ok, :undefined}
      assert route_ids("art") == ["art_1"]
    end

    test "a rebuild that crashes lets the start go on", context do
      options = [region: context.region] ++ rebuild_options(context, minutes_after(@noon, 5))
      options = Keyword.put(options, :progress, __MODULE__.NoProgress)

      lines =
        logged_by(fn -> assert start_supervised({FeedRebuild, options}) == {:ok, :undefined} end)

      assert [line] = lines
      assert line =~ "error GTFS feed rebuild stopped"
    end
  end

  describe "a check has attempted a feed" do
    for {answer, answered} <- [{"that answers", quote(do: feed([1]))}, {"that fails", 503}] do
      test answer, context do
        answer(%{"art" => unquote(answered)})
        refute attempted?("art")
        check(context, @noon)
        assert attempted?("art")
      end
    end

    test "that it holds back for the requests before the restart", context do
      answer(%{"art" => 503})
      check(context, @noon)
      restart_all()
      asked()
      check(context, minutes_after(@noon, 1))

      assert asked() == []
      assert attempted?("art")
    end

    test "but not where it had no time for it", context do
      answer(%{"art" => feed([1])})
      check(context, @noon, budget_ms: 1_000)
      refute attempted?("art")
    end
  end

  defp attempted?(feed_id), do: FeedProgress.state(@progress, feed_id).attempted?

  # The minutes after noon, of those a check is run at, at which it asks.
  defp minutes_asked(context, minute_counts, before_check \\ fn -> :ok end) do
    Enum.filter(minute_counts, fn minute_count ->
      before_check.()
      check(context, minutes_after(@noon, minute_count))
      asked() != []
    end)
  end

  test "a feed with a copy is asked for once an hour while its store cannot be listed", context do
    answer(%{"art" => feed([1])})
    check(context, @noon)
    asked()
    answer(%{"art" => 503})
    unlistable = %{context | storage: context.storage ++ [entries_max: 1]}

    assert minutes_asked(unlistable, 5..240//5) == [60, 120, 180, 240]
  end

  test "a feed with a copy is asked for once an hour after a read of the store crashed",
       context do
    answer(%{"art" => feed([1])})
    check(context, @noon)
    crashing = [read_options: [backend: CrashingReader]]
    assert %{failed_count: 1} = check(context, minutes_after(@noon, 60), crashing)
    asked()

    assert minutes_asked(context, 65..120//5) == [120]
  end

  describe "a feed with no copy that cannot be had" do
    setup do
      answer(%{"art" => 503})
      :ok
    end

    test "is asked for after delays that grow to an hour", context do
      assert minutes_asked(context, 0..260//5) == [0, 5, 15, 35, 75, 135, 195, 255]
    end

    test "keeps its delays when the node restarts before every check", context do
      restart = fn -> restart(@progress, {FeedProgress, name: @progress}, FeedProgress) end
      assert minutes_asked(context, 0..140, restart) == [0, 5, 15, 35, 75, 135]
    end

    test "keeps them across midnight in UTC", context do
      restart = fn -> restart(@progress, {FeedProgress, name: @progress}, FeedProgress) end
      # Noon is 17:00 in UTC.
      assert minutes_asked(context, 415..460//5, restart) == [415, 420, 430, 450]
    end

    test "is asked for once an hour again once it is stored", context do
      assert minutes_asked(context, [0, 5]) == [0, 5]
      answer(%{"art" => feed([1])})
      assert minutes_asked(context, 10..130//5) == [15, 60, 120]
      assert trip_counts("art_1") == Enum.map(@dates, &{&1, 1})
    end

    test "waits where the store does not say when it was asked for", context do
      assert %{due_count: 0} = check(unlistable(context), @noon)
      assert minutes_asked(context, [2, 5]) == [5]
    end

    test "keeps its growing delays while the store cannot be listed", context do
      assert minutes_asked(context, 0..15//5) == [0, 5, 15]
      assert minutes_asked(unlistable(context), 20..140//5) == [35, 75, 135]
    end

    # The store with more files of the feed than its reader lists.
    defp unlistable(context) do
      day = Path.join(context.tmp_dir, "raw/gtfs/dt=2026-12-28/art")
      File.mkdir_p!(day)
      for name <- ["a", "b"], do: File.write!(Path.join(day, name), "")
      %{context | storage: context.storage ++ [entries_max: 1]}
    end
  end

  test "a feed there is no time left for waits for the next check", context do
    answer(%{"art" => feed([1])})
    assert %{due_count: 1, skipped_count: 1} = check(context, @noon, budget_ms: 1_000)
    assert asked() == []
    assert %{skipped_count: 0} = check(context, minutes_after(@noon, 5))
    assert route_ids("art") == ["art_1"]
  end

  describe "the log" do
    test "has one line for a feed fetched, with its counts", context do
      answer(%{"art" => feed([1, 2])})
      assert [line] = logged(context, @noon)
      assert line =~ "info GTFS feed asked for"

      # The records are an agency, its manifest, its routes, and two stops,
      # two paths, and six schedules.
      for property <- [
            "agency_id=art",
            "outcome=fetched",
            "processing=published",
            "route_count=2",
            "record_count=13",
            "byte_count=#{byte_size(feed([1, 2]))}"
          ] do
        assert line =~ property
      end

      assert line =~ ~r/elapsed_ms=\d+/
    end

    test "says where a feed was refused and holds none of its text", context do
      answer(%{"art" => refused_feed()})
      assert [line] = logged(context, @noon)
      assert line =~ "error GTFS feed asked for"
      assert line =~ "process_cause=unknown_route"
      assert line =~ "file_name=trips.txt"
      assert line =~ "line_number=2"
      refute line =~ "SECRET"
    end

    test "warns where a stored copy cannot be read", context do
      answer(%{"art" => feed([1])})
      check(context, @noon)
      [sidecar] = Path.wildcard(Path.join(context.tmp_dir, "raw/gtfs/*/art/*.json"))
      File.write!(sidecar, "{}")
      assert [line] = logged(context, minutes_after(@noon, 60))
      assert line =~ "warning GTFS feed asked for"
      assert line =~ "fault_count=1"
    end

    test "warns that an older copy is in use, once for each change", context do
      older = fn now ->
        for line <- logged(context, now), line =~ "GTFS older copy in use", do: line
      end

      answer(%{"art" => feed([1])})
      assert older.(@noon) == []
      answer(%{"art" => refused_feed(1)})
      assert [first] = older.(minutes_after(@noon, 60))
      assert first =~ "warning GTFS older copy in use"
      assert first =~ "agency_id=art"
      assert first =~ " fetched_at=2026-12-28T17:00:00Z"
      assert first =~ "newest_fetched_at=2026-12-28T18:00:00Z"

      assert older.(minutes_after(@noon, 65)) == []
      assert older.(minutes_after(@noon, 120)) == []
      assert older.(~U[2026-12-29 05:03:00Z]) == []

      answer(%{"art" => feed([1, 2])})
      assert older.(~U[2026-12-29 06:03:00Z]) == []
      answer(%{"art" => refused_feed(2)})
      assert [second] = older.(~U[2026-12-29 07:03:00Z])
      assert second =~ " fetched_at=2026-12-29T06:03:00Z"
    end
  end

  test "the source is one a scheduler can run", %{region: region} do
    spec = FeedCycle.spec(region: region, task_supervisor: @tasks)
    assert Scheduler.assert_spec(spec) == :ok
  end
end
