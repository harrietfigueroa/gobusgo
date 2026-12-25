defmodule Gobusgo.OneBusAway.ArrivalBatchTest do
  # Drives process/2 through reader and publisher doubles defined here, so
  # every outcome is observed through the reader and publisher contracts with
  # no storage and no broker. The stored response is produced by
  # RawArrivalResponse.build/1 from the live fixture, the form the recorder
  # writes. The log cases count the lines of a whole capture, which holds
  # the lines of every test running at the time, hence the non-async case.
  use ExUnit.Case, async: false

  import ExUnit.CaptureLog

  alias Gobusgo.OneBusAway.ArrivalBatch
  alias Gobusgo.Transit.ArrivalRecords
  alias Gobusgo.OneBusAway.ArrivalBatch.SituationRecords
  alias Gobusgo.OneBusAway.RawArrivalResponse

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

  @fixture_path Path.expand(
                  "../../fixtures/one_bus_away/arrivals_and_departures_for_stop.json",
                  __DIR__
                )
  @request_id "0199c4a2-7e1b-7a3f-9d20-000000000001"
  @fetched_at ~U[2026-10-05 01:17:31Z]
  @situations_path Path.expand("../../fixtures/one_bus_away/situations.json", __DIR__)

  defp source_situations do
    @situations_path |> File.read!() |> JSON.decode!() |> get_in(["references", "situations"])
  end

  # The live fixture references no situation; `situations` puts some in its
  # references.
  defp stored(situations \\ []) do
    envelope =
      @fixture_path
      |> File.read!()
      |> JSON.decode!()
      |> put_in(["data", "references", "situations"], situations)

    RawArrivalResponse.build(%{
      request_id: @request_id,
      response: %{
        stop_id: "95_7",
        arrivals: nil,
        envelope: envelope,
        fetched_at: @fetched_at,
        host: "oba.example.test",
        http_status: 200,
        method: "GET"
      }
    })
  end

  # The backend holds a gzip stream under a compressed destination.
  defp held({:error, reason}), do: {:error, reason}
  defp held(content) when is_binary(content), do: :zlib.gzip(content)

  defp process(destination, content, result \\ :ok) do
    ArrivalBatch.process(destination,
      read_options: [backend: StoredContent, stored: %{destination => held(content)}],
      publish_options: [backend: RecordingPublisher, recipient: self(), result: result]
    )
  end

  describe "process/2 success" do
    test "publishes the arrivals, then the situations, in one call under the stop's key" do
      %{destination: destination, content: content} = stored()

      assert {:ok, _result} = process(destination, content)

      assert_received {:published,
                       [
                         %{topic: "transit.arrivals.state", key: "arrivals/95_7"},
                         %{topic: "oba.situations.state", key: "arrivals/95_7"}
                       ]}
    end

    test "publishes the arrivals of the stored response, in the source's order" do
      %{destination: destination, content: content} = stored()

      {:ok, _result} = process(destination, content)

      assert_received {:published, [%{value: value}, _situations]}

      assert {:ok, %{id: "95_7", request_id: @request_id, arrivals: arrivals}} =
               ArrivalRecords.decode(value)

      assert Enum.map(arrivals, & &1["tripId"]) ==
               ["95_74310062611", "95_37510062616", "95_73510062616", "95_47310062611"]
    end

    test "returns the fetch and what it holds" do
      %{destination: destination, content: content} = stored()

      assert process(destination, content) ==
               {:ok,
                %{
                  destination: destination,
                  stop_id: "95_7",
                  request_id: @request_id,
                  fetched_at: @fetched_at,
                  arrival_count: 4,
                  situation_count: 0,
                  situation_rejected_count: 0
                }}
    end

    test "publishes the situations the response references" do
      %{destination: destination, content: content} = stored(source_situations())

      assert {:ok, %{situation_count: 4}} = process(destination, content)
      assert_received {:published, [_arrivals, %{value: value}]}

      assert {:ok, %{id: "95_7", situations: situations}} = SituationRecords.decode(value)
      assert Enum.map(situations, & &1.id) == Enum.map(source_situations(), & &1["id"])
    end

    test "logs once at warning when a situation is rejected" do
      [first | rest] = source_situations()
      %{destination: destination, content: content} = stored([Map.put(first, "id", "") | rest])

      log =
        capture_log(fn ->
          assert {:ok, %{situation_count: 3, situation_rejected_count: 1}} =
                   process(destination, content)
        end)

      assert length(String.split(log, "Situations rejected")) == 2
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

      assert length(String.split(log, "Arrival batch published")) == 2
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
                    stage: :publish_arrivals,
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
