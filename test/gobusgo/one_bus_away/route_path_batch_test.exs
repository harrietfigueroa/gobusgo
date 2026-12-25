defmodule Gobusgo.OneBusAway.RoutePathBatchTest do
  # Drives process/2 through reader and publisher doubles defined here, so
  # every outcome is observed through the reader and publisher contracts with
  # no storage and no broker. The stored response is produced by
  # RawRoutePathResponse.build/1 from the live fixture, the form the recorder
  # writes. The log cases count the lines of a whole capture, which holds
  # the lines of every test running at the time, hence the non-async case.
  use ExUnit.Case, async: false

  import ExUnit.CaptureLog

  alias Gobusgo.OneBusAway.RoutePathBatch
  alias Gobusgo.OneBusAway.RawRoutePathResponse
  alias Gobusgo.Transit.RoutePathRecords
  alias Gobusgo.Transit.StopRecords

  @moduletag capture_log: true

  defmodule StoredContent do
    @behaviour Gobusgo.Reader

    @impl Gobusgo.Reader
    def read(destination, options) do
      case Keyword.fetch!(options, :stored) do
        %{^destination => {:error, reason}} -> {:error, reason}
        %{^destination => content} -> {:ok, content}
        _other -> {:error, :not_found}
      end
    end

    @impl Gobusgo.Reader
    def discover(_request, _options), do: {:ok, %{destinations: [], cursor: nil}}
  end

  defmodule RecordingPublisher do
    @behaviour Gobusgo.Publisher

    @impl Gobusgo.Publisher
    def publish(records, options) do
      send(Keyword.fetch!(options, :recipient), {:published, records})
      Keyword.fetch!(options, :result)
    end
  end

  @fixture_path Path.expand("../../fixtures/one_bus_away/stops_for_route.json", __DIR__)
  @request_id "0199c4a2-7e1b-7a3f-9d20-000000000001"
  @fetched_at ~U[2026-10-05 01:17:31Z]

  defp stored(change \\ &Function.identity/1) do
    RawRoutePathResponse.build(%{
      request_id: @request_id,
      response: %{
        route_id: "1_100336",
        route_path: nil,
        envelope: @fixture_path |> File.read!() |> JSON.decode!() |> change.(),
        fetched_at: @fetched_at,
        host: "oba.example.test",
        http_status: 200,
        method: "GET"
      }
    })
  end

  # The fixture's response with `groupings` in place of its own, each
  # `{type, group identifiers}`. The points of a group's line are the
  # group's identifier, a letter, twice in upper case, so a line decodes and
  # tells which group it is of.
  defp stored_groupings(groupings) do
    stop_groupings =
      for {type, group_ids} <- groupings do
        %{
          "type" => type,
          "ordered" => true,
          "stopGroups" => Enum.map(group_ids, &source_group/1)
        }
      end

    stored(&put_in(&1, ["data", "entry", "stopGroupings"], stop_groupings))
  end

  defp source_group(id) do
    %{
      "id" => id,
      "name" => %{"name" => "To " <> id, "names" => ["To " <> id], "type" => "destination"},
      "stopIds" => ["1_1889"],
      "polylines" => [%{"points" => group_points(id), "length" => 1, "levels" => ""}],
      "subGroups" => []
    }
  end

  defp group_points(id), do: String.upcase(id <> id)

  defp published_route_path(%{destination: destination, content: content}) do
    {:ok, _result} = process(destination, content)
    assert_received {:published, [%{value: value}, _stops]}
    {:ok, route_path} = RoutePathRecords.decode(value)
    route_path
  end

  # The fixture's response with its first stop inside a station, which the
  # response references and the route does not list.
  defp stored_station do
    stored(fn envelope ->
      [first, _second] = envelope["data"]["references"]["stops"]
      station = %{first | "id" => "1_station", "name" => "Colman Dock", "routeIds" => []}

      envelope
      |> put_in(["data", "references", "stops", Access.at(0), "parent"], "1_station")
      |> update_in(["data", "references", "stops"], &(&1 ++ [station]))
    end)
  end

  # The backend holds a gzip stream under a compressed destination.
  defp held({:error, reason}), do: {:error, reason}
  defp held(content) when is_binary(content), do: :zlib.gzip(content)

  defp process(destination, content, result \\ :ok) do
    RoutePathBatch.process(destination,
      read_options: [backend: StoredContent, stored: %{destination => held(content)}],
      publish_options: [backend: RecordingPublisher, recipient: self(), result: result]
    )
  end

  describe "process/2 success" do
    test "publishes the route path record, then the stops record, in one call" do
      %{destination: destination, content: content} = stored()

      assert {:ok, _result} = process(destination, content)

      assert_received {:published,
                       [
                         %{topic: "transit.route-paths.state", key: "route-paths/1_100336"},
                         %{topic: "transit.stops.state", key: "route-stops/1_100336"}
                       ]}
    end

    test "publishes the stops the stored response references" do
      %{destination: destination, content: content} = stored()

      {:ok, _result} = process(destination, content)

      assert_received {:published, [_route_path, %{value: value}]}

      assert {:ok, %{id: "1_100336", request_id: @request_id, stops: stops}} =
               StopRecords.decode(value)

      assert Enum.map(stops, & &1["id"]) == ["1_1889", "1_99997"]
    end

    test "publishes a stop and its parent stop with the fields a stop record holds" do
      %{destination: destination, content: content} = stored_station()

      {:ok, _result} = process(destination, content)

      assert_received {:published, [_route_path, %{value: value}]}

      assert {:ok, %{stops: [stop, _second], parent_stops: parent_stops}} =
               StopRecords.decode(value)

      assert stop == %{
               "id" => "1_1889",
               "name" => "Vashon Island Water Taxi & Colman Dock",
               "lat" => 47.601223,
               "lon" => -122.338928,
               "code" => "1889",
               "direction" => nil,
               "routeIds" => ["1_100336", "1_100337"]
             }

      assert parent_stops == [
               %{stop | "id" => "1_station", "name" => "Colman Dock", "routeIds" => []}
             ]
    end

    test "leaves a referenced stop that names routes out of the parent stops and the count" do
      %{destination: destination, content: content} =
        stored(fn envelope ->
          [first, _second] = envelope["data"]["references"]["stops"]
          other = %{first | "id" => "1_other", "routeIds" => ["1_100337"]}
          references = ["data", "references", "stops"]

          envelope
          |> put_in(references ++ [Access.at(0), "parent"], "1_other")
          |> update_in(references, &(&1 ++ [other]))
        end)

      assert {:ok, %{stop_count: 2}} = process(destination, content)
      assert_received {:published, [_route_path, %{value: value}]}
      assert {:ok, %{parent_stops: []}} = StopRecords.decode(value)
    end

    test "returns the fetch and what it holds" do
      %{destination: destination, content: content} = stored()

      assert process(destination, content) ==
               {:ok,
                %{
                  destination: destination,
                  route_id: "1_100336",
                  request_id: @request_id,
                  fetched_at: @fetched_at,
                  polyline_count: 1,
                  stop_count: 2
                }}
    end

    test "names the processor as the source of both records" do
      %{destination: destination, content: content} = stored()

      {:ok, _result} = process(destination, content)

      assert_received {:published, records}
      sources = Enum.map(records, &JSON.decode!(&1.value)["source"])
      assert sources == List.duplicate("/gobusgo/processor/oba/stops-for-route", 2)
    end

    test "gives the two records of one fetch different event identifiers" do
      %{destination: destination, content: content} = stored()

      {:ok, _result} = process(destination, content)

      assert_received {:published, [route_path, stops]}
      assert JSON.decode!(route_path.value)["id"] != JSON.decode!(stops.value)["id"]
    end

    test "leaves the stops the response references out of the route path record" do
      %{destination: destination, content: content} = stored()

      {:ok, _result} = process(destination, content)

      assert_received {:published, [%{value: value}, _stops]}
      refute value =~ "Colman Dock"
    end

    test "publishes the same record again for a repeated call" do
      %{destination: destination, content: content} = stored()

      {:ok, _first} = process(destination, content)
      {:ok, _second} = process(destination, content)

      assert_received {:published, records}
      assert_received {:published, ^records}
    end

    test "logs the publication once at debug" do
      %{destination: destination, content: content} = stored()

      log = capture_log([level: :debug], fn -> process(destination, content) end)

      assert length(String.split(log, "Route path batch published")) == 2
    end
  end

  describe "process/2 directions" do
    test "publishes the route's own lines and a direction for each stop group" do
      assert %{
               id: "1_100336",
               request_id: @request_id,
               fetched_at: @fetched_at,
               polylines: [%{"points" => "mbpaHphuiVJVbhAn|F"}],
               directions: directions
             } = published_route_path(stored())

      assert directions == [
               %{
                 "id" => "1",
                 "name" => "Downtown Seattle Water Taxi",
                 "stopIds" => ["1_99997", "1_1889"],
                 "polylines" => [%{"points" => "}xmaHxf}iVchAo|FKW"}]
               },
               %{
                 "id" => "0",
                 "name" => "West Seattle Water Taxi",
                 "stopIds" => ["1_1889", "1_99997"],
                 "polylines" => [%{"points" => "mbpaHphuiVJVbhAn|F"}]
               }
             ]
    end

    for {name, groupings, direction_ids} <- [
          {"the groups of every direction grouping, in the response's order",
           [{"direction", ["b", "a"]}, {"direction", ["d", "c"]}], ["b", "a", "d", "c"]},
          {"nothing for a grouping of another type",
           [{"direction", ["b"]}, {"variant", ["x", "y"]}, {"direction", ["a"]}], ["b", "a"]},
          {"nothing for a direction grouping without groups",
           [{"direction", []}, {"direction", ["a"]}], ["a"]},
          {"nothing for a response without groupings", [], []}
        ] do
      test "publishes #{name}" do
        %{directions: directions} = published_route_path(stored_groupings(unquote(groupings)))

        assert Enum.map(directions, & &1["id"]) == unquote(direction_ids)
      end
    end

    test "keeps the lines in the order trips are matched against them" do
      stored = stored_groupings([{"direction", ["b", "a"]}, {"direction", ["c"]}])

      assert RoutePathRecords.encoded_polylines(published_route_path(stored)) ==
               ["mbpaHphuiVJVbhAn|F" | Enum.map(["b", "a", "c"], &group_points/1)]
    end

    test "logs once how many groupings of another type it left out" do
      %{destination: destination, content: content} =
        stored_groupings([{"variant", ["x"]}, {"direction", ["a"]}, {"branch", []}])

      log =
        capture_log([level: :warning, metadata: [:left_out_count]], fn ->
          process(destination, content)
        end)

      assert length(String.split(log, "Route path batch left out stop groupings")) == 2
      assert log =~ "left_out_count=2"
    end

    test "logs no left out grouping for a response of direction groupings" do
      %{destination: destination, content: content} =
        stored_groupings([{"direction", ["a"]}, {"direction", []}])

      log = capture_log([level: :warning], fn -> process(destination, content) end)

      refute log =~ "left out"
    end
  end

  describe "process/2 failures" do
    for {name, reason, class} <- [
          {"a response that is not there", :not_found, :permanent},
          {"a read that fails", :io_failure, :transient}
        ] do
      test "returns a read failure for #{name}" do
        %{destination: destination} = stored()

        assert process(destination, {:error, unquote(reason)}) ==
                 {:error,
                  %{
                    stage: :read,
                    reason: unquote(reason),
                    error_code: "READ_FAILURE",
                    class: unquote(class)
                  }}

        refute_received {:published, _records}
      end
    end

    for {name, content, reason, error_code} <- [
          {"content that is not JSON", "{", :invalid_json, "INVALID_JSON"},
          {"content that is not a stored response", ~s({"meta": {}, "body": {}}),
           :schema_mismatch, "SCHEMA_MISMATCH"}
        ] do
      test "returns a permanent parse failure for #{name}" do
        %{destination: destination} = stored()

        assert process(destination, unquote(content)) ==
                 {:error,
                  %{
                    stage: :parse,
                    reason: unquote(reason),
                    error_code: unquote(error_code),
                    class: :permanent
                  }}

        refute_received {:published, _records}
      end
    end

    test "returns a permanent parse failure for content read from another destination" do
      %{destination: destination, content: content} = stored()
      other = String.replace(destination, "dt=2026-10-05", "dt=2026-10-06")

      assert {:error, %{stage: :parse, reason: :destination_mismatch, class: :permanent}} =
               process(other, content)
    end

    for {name, reason, class} <- [
          {"a publisher that is unavailable", :unavailable, :transient},
          {"a record too large", :record_too_large, :permanent}
        ] do
      test "returns a publish failure for #{name}" do
        %{destination: destination, content: content} = stored()

        assert process(destination, content, {:error, unquote(reason)}) ==
                 {:error,
                  %{
                    stage: :publish_route_path,
                    reason: unquote(reason),
                    error_code: "WRITE_FAILURE",
                    class: unquote(class)
                  }}
      end
    end

    test "logs nothing for a failure" do
      %{destination: destination} = stored()

      assert capture_log(fn -> process(destination, "{") end) == ""
    end
  end
end
