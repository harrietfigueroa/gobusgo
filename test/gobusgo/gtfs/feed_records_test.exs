defmodule Gobusgo.Gtfs.FeedRecordsTest do
  # Verifies what a whole feed publishes, and that one fault anywhere in it
  # publishes nothing, on a small feed written out by hand in the shapes feeds
  # have. The feed is `art`. Its route 41 runs on weekdays from A to B, its
  # route 42 on Sundays from B to C, and no trip runs on its route 43. The
  # dates are Sunday the 27th to Tuesday the 29th of December 2026. The effect
  # of a route that leaves the feed is read from views the records are
  # published to.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Gtfs.FeedRecords
  alias Gobusgo.Gtfs.ServiceDays
  alias Gobusgo.Publisher
  alias Gobusgo.Transit.AgencyRecords
  alias Gobusgo.Transit.FetchView
  alias Gobusgo.Transit.RoutePathRecords
  alias Gobusgo.Transit.RouteRecords
  alias Gobusgo.Transit.RouteScheduleRecords
  alias Gobusgo.Transit.RouteScheduleView
  alias Gobusgo.Transit.StopRecords
  alias Gobusgo.Transit.StopView

  @monday ~U[2026-12-28 17:00:00Z]
  @dates [~D[2026-12-27], ~D[2026-12-28], ~D[2026-12-29]]
  @request_id "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10"
  @later_request_id "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a11"

  @headers %{
    "agency.txt" => "agency_id,agency_name,agency_url,agency_timezone\n",
    "calendar.txt" =>
      "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n",
    "calendar_dates.txt" => "service_id,date,exception_type\n",
    "routes.txt" => "route_id,agency_id,route_short_name,route_long_name,route_color\n",
    "shapes.txt" => "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n",
    "stops.txt" => "stop_id,stop_code,stop_name,stop_lat,stop_lon\n",
    "stop_times.txt" => "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n",
    "trips.txt" => "trip_id,route_id,service_id,trip_headsign,direction_id,shape_id\n"
  }

  @rows %{
    "agency.txt" => ["30080,Arlington Transit ART,http://a.example,America/New_York\n"],
    "calendar.txt" => [
      "Weekday,1,1,1,1,1,0,0,20261005,20271231\n",
      "Sunday,0,0,0,0,0,0,1,20261005,20271231\n"
    ],
    "calendar_dates.txt" => ["Weekday,20261225,2\n", "Sunday,20261225,1\n"],
    "routes.txt" => ["41,30080,41,,e89b01\n", "42,30080,42,,\n", "43,30080,43,,\n"],
    "shapes.txt" => [
      "S1,38.8,-77.1,1\n",
      "S1,38.81,-77.1,2\n",
      "S2,38.81,-77.1,1\n",
      "S2,38.82,-77.1,2\n"
    ],
    "stops.txt" => ["A,1,ALPHA,38.8,-77.1\n", "B,2,BRAVO,38.81,-77.1\n", "C,3,COCA,38.82,-77.1\n"],
    "trips.txt" => [
      "300,41,Weekday,Ballston,0,S1\n",
      "301,41,Weekday,Rosslyn,1,S1\n",
      "302,42,Sunday,Pentagon,0,S2\n",
      "303,42,Sunday,Clarendon,0,S2\n"
    ],
    "stop_times.txt" => [
      "300,12:00:00,12:00:00,A,1\n",
      "300,12:10:00,12:10:00,B,2\n",
      "301,12:00:00,12:00:00,B,1\n",
      "301,12:10:00,12:10:00,A,2\n",
      "302,12:00:00,12:00:00,B,1\n",
      "302,12:10:00,12:10:00,C,2\n",
      "303,12:00:00,12:00:00,B,1\n",
      "303,12:10:00,12:10:00,C,2\n"
    ]
  }

  defp chunks(rows), do: Map.new(rows, fn {name, rows} -> {name, [@headers[name] | rows]} end)

  defp read(rows, overrides \\ %{}) do
    request = %{
      feed_id: "art",
      chunks: chunks(rows),
      service_days: ServiceDays.wanted(@monday, "America/New_York"),
      request_id: @request_id,
      fetched_at: ~U[2026-12-28 16:59:00Z],
      published_route_ids: []
    }

    FeedRecords.read(Map.merge(request, overrides))
  end

  defp records(rows, overrides \\ %{}) do
    {:ok, %{batches: batches}} = read(rows, overrides)
    Enum.concat(batches)
  end

  # What the records of one dataset hold, in the order they are published.
  defp decoded(records, module) do
    for record <- records, record.topic == module.topic() do
      {:ok, decoded} = module.decode(record.value)
      decoded
    end
  end

  # The feed without route 41 and what only it uses.
  defp without_route_41 do
    @rows
    |> Map.put("routes.txt", ["42,30080,42,,\n", "43,30080,43,,\n"])
    |> Map.update!("trips.txt", &Enum.drop(&1, 2))
    |> Map.update!("stop_times.txt", &Enum.drop(&1, 4))
  end

  describe "the batches" do
    test "publish the agency, then its manifest alone, then each dataset, the schedules last" do
      {:ok, %{batches: batches}} = read(@rows)

      assert [["agency/art/art"], ["manifest/art"], ["routes/art"], stops, paths | schedules] =
               Enum.map(batches, fn batch -> Enum.map(batch, & &1.key) end)

      assert stops == for(id <- 41..43, do: "route-stops/art_#{id}")
      assert paths == for(id <- 41..43, do: "route-paths/art_#{id}")
      assert schedules == for(id <- 41..43, date <- @dates, do: ["schedules/art_#{id}/#{date}"])
    end

    test "hold no more records than one call publishes" do
      count = Publisher.record_count_max() + 1
      gone = for number <- 1..count, do: "art_gone#{number}"
      {:ok, %{batches: batches}} = read(@rows, %{published_route_ids: gone})
      assert Enum.all?(batches, &(length(&1) in 1..Publisher.record_count_max()))
    end

    test "are read again from memory, without the feed's files" do
      test_process = self()

      chunks =
        Map.new(chunks(@rows), fn {name, chunks} ->
          {name, Stream.each(chunks, fn _chunk -> send(test_process, :file_read) end)}
        end)

      {:ok, %{batches: batches}} = read(%{}, %{chunks: chunks})
      assert_received :file_read
      flush()
      assert Enum.to_list(batches) == Enum.to_list(batches)
      refute_received :file_read
    end
  end

  defp flush do
    receive do
      :file_read -> flush()
    after
      0 -> :ok
    end
  end

  describe "the records" do
    test "name one fetch, its time, and the processor" do
      for %{value: value} <- records(@rows) do
        assert {:ok, %{data: data}} = Gobusgo.CloudEvent.decode(value)
        assert %{"requestId" => @request_id, "fetchedAt" => "2026-12-28T16:59:00Z"} = data
        assert %{"source" => "/gobusgo/processor/gtfs/schedule"} = JSON.decode!(value)
      end
    end

    test "hold the agency with the box around its stops" do
      assert [{:agency, %{agency: agency}}, {:manifest, %{agency_ids: ["art"]}}] =
               decoded(records(@rows), AgencyRecords)

      assert %{"id" => "art", "name" => "Arlington Transit"} = agency
      assert_in_delta agency["coverage"]["latSpan"], 0.02, 1.0e-9
    end

    test "name the routes, the stops, and the trips one way in every dataset" do
      records = records(@rows)
      [%{route_ids: route_ids}] = decoded(records, RouteRecords)
      stops = decoded(records, StopRecords)
      paths = decoded(records, RoutePathRecords)
      schedules = decoded(records, RouteScheduleRecords)

      assert route_ids == ["art_41", "art_42", "art_43"]
      assert Enum.map(stops, & &1.id) == route_ids
      assert Enum.map(paths, & &1.id) == route_ids
      assert schedules |> Enum.map(& &1.id) |> Enum.uniq() == route_ids

      for %{id: route_id, schedule: schedule} <- schedules, trip <- schedule.trips do
        assert trip.route_id == route_id
        served = for %{id: ^route_id, stops: stops} <- stops, stop <- stops, do: stop["id"]
        assert Tuple.to_list(schedule.stop_ids) -- served == []
      end
    end

    test "hold no trips for a route on a date none run" do
      trip_counts =
        for schedule <- decoded(records(@rows), RouteScheduleRecords) do
          {schedule.id, schedule.service_date, length(schedule.schedule.trips)}
        end

      [sunday, monday, tuesday] = @dates

      assert trip_counts == [
               {"art_41", sunday, 0},
               {"art_41", monday, 2},
               {"art_41", tuesday, 2},
               {"art_42", sunday, 2},
               {"art_42", monday, 0},
               {"art_42", tuesday, 0},
               {"art_43", sunday, 0},
               {"art_43", monday, 0},
               {"art_43", tuesday, 0}
             ]
    end

    test "are the same whatever the order of the rows" do
      expected = records(@rows)

      for seed <- 1..20 do
        :rand.seed(:exsss, {seed, seed, seed})
        shuffled = Map.new(@rows, fn {name, rows} -> {name, Enum.shuffle(rows)} end)
        assert records(shuffled) == expected
      end
    end
  end

  describe "a route gone from the feed" do
    test "is in no route record, and its stops, path, and schedules are empty" do
      records = records(without_route_41(), %{published_route_ids: ["art_41", "art_42"]})

      assert [%{route_ids: ["art_42", "art_43"]}] = decoded(records, RouteRecords)

      assert [%{stops: [], parent_stops: []}] =
               for(%{id: "art_41"} = stops <- decoded(records, StopRecords), do: stops)

      assert [%{polylines: [], directions: []}] =
               for(%{id: "art_41"} = path <- decoded(records, RoutePathRecords), do: path)

      assert Enum.map(@dates, &{&1, []}) ==
               for(
                 %{id: "art_41"} = fetch <- decoded(records, RouteScheduleRecords),
                 do: {fetch.service_date, fetch.schedule.trips}
               )
    end

    test "is among the routes to give to the next read" do
      assert {:ok, %{route_ids: ["art_41", "art_42", "art_43"]}} =
               read(without_route_41(), %{published_route_ids: ["art_41"]})
    end

    test "leaves the views, with the stops no other route serves" do
      publish = views()

      {:ok, first} = read(@rows)
      publish.(first)
      assert StopView.stop_ids(__MODULE__.Stops) == ["art_A", "art_B", "art_C"]

      {:ok, second} =
        read(without_route_41(), %{
          request_id: @later_request_id,
          fetched_at: ~U[2026-12-28 17:59:00Z],
          published_route_ids: first.route_ids
        })

      publish.(second)

      assert %{route_ids: ["art_42", "art_43"]} =
               FetchView.current_fetch(__MODULE__.Routes, "art")

      assert StopView.stop_ids(__MODULE__.Stops) == ["art_B", "art_C"]
      assert %{stop: %{"routeIds" => ["art_42"]}} = StopView.stop(__MODULE__.Stops, "art_B")
      assert %{polylines: []} = FetchView.current_fetch(__MODULE__.Paths, "art_41")

      for date <- @dates do
        assert %{schedule: %{trips: []}} =
                 RouteScheduleView.schedule(__MODULE__.Schedules, "art_41", date)
      end
    end

    test "is one of this feed" do
      assert_raise AssertionError, ~r/fairfax_101/, fn ->
        read(@rows, %{published_route_ids: ["art_41", "fairfax_101"]})
      end
    end
  end

  # Starts a view of each dataset a route is in, and returns a function that
  # publishes a feed to them.
  defp views do
    fetch_view = fn name, records ->
      {FetchView, name: name, pubsub: Gobusgo.PubSub, records: records, id_count_max: 8}
    end

    stop_view =
      {StopView,
       name: __MODULE__.Stops, pubsub: Gobusgo.PubSub, route_count_max: 8, stop_count_max: 8}

    start_supervised!(fetch_view.(__MODULE__.Routes, RouteRecords), id: :routes)
    start_supervised!(fetch_view.(__MODULE__.Paths, RoutePathRecords), id: :paths)
    start_supervised!(stop_view)
    start_supervised!({RouteScheduleView, name: __MODULE__.Schedules, route_count_max: 8})

    subscribers = %{
      AgencyRecords.topic() => {__MODULE__, :ignore_records, []},
      RouteRecords.topic() => {FetchView, :apply_records, [__MODULE__.Routes]},
      RoutePathRecords.topic() => {FetchView, :apply_records, [__MODULE__.Paths]},
      StopRecords.topic() => {StopView, :apply_records, [__MODULE__.Stops]},
      RouteScheduleRecords.topic() => {RouteScheduleView, :apply_records, [__MODULE__.Schedules]}
    }

    fn %{batches: batches} ->
      for batch <- batches do
        :ok = Publisher.publish(batch, backend: Publisher.InProcess, subscribers: subscribers)
      end
    end
  end

  def ignore_records(_values), do: :ok

  describe "a feed is refused whole" do
    for {name, file, row, reason} <- [
          {"for a second agency", "agency.txt", "2,Other,http://b.example,America/New_York\n",
           :several_agencies},
          {"for a malformed calendar", "calendar_dates.txt", "Weekday,20261301,1\n",
           {:invalid_date, "date"}},
          {"for a trip whose service no calendar has", "trips.txt", "304,41,Holiday,,0,\n",
           :unknown_service},
          {"for a trip whose route it lacks", "trips.txt", "304,44,Weekday,,0,\n",
           :unknown_route},
          {"for a trip without stop times", "trips.txt", "304,43,Weekday,,0,\n", :too_few_stops},
          {"for a route listed twice", "routes.txt", "41,30080,41,,\n", :repeated_route},
          {"for a malformed time", "stop_times.txt", "303,noon,12:20:00,C,3\n",
           {:invalid_time, "arrival_time"}},
          {"for a stop listed twice", "stops.txt", "A,1,ALPHA,38.8,-77.1\n", :repeated_stop},
          {"for a point of a shape without a position", "shapes.txt", "S1,0,0,3\n", :no_position}
        ] do
      test name do
        file = unquote(file)
        rows = Map.update!(@rows, file, &(&1 ++ [unquote(row)]))
        line = length(rows[file]) + 1

        assert read(rows) ==
                 {:error, %{file: file, line: line, reason: unquote(Macro.escape(reason))}}
      end
    end

    test "for a trip whose shape it lacks" do
      assert @rows |> Map.update!("shapes.txt", &Enum.take(&1, 2)) |> read() ==
               {:error, %{file: "trips.txt", line: 4, reason: :unknown_shape}}
    end

    test "for a file it cannot do without" do
      for file <- ["agency.txt", "routes.txt", "stops.txt", "stop_times.txt", "trips.txt"] do
        assert read(Map.delete(@rows, file)) == {:error, {:missing_file, file}}
      end
    end

    test "for the lack of a calendar" do
      assert read(Map.drop(@rows, ["calendar.txt", "calendar_dates.txt"])) ==
               {:error, :no_calendar}
    end
  end
end
