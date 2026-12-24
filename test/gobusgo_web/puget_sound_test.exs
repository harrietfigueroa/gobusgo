defmodule GobusgoWeb.PugetSoundTest do
  # Pins what Puget Sound shows: fixed stored responses go through the
  # processors into the global views, and each surface a rider or a client
  # reads is compared exactly with a file under
  # test/fixtures/puget_sound/expected/. The views are global state, hence the
  # non-async case.
  #
  # `mix test --only write_expected` writes the files from what the surfaces
  # show now, for a change that means to alter them; read their diff before
  # committing it. The tag is excluded from every other run.
  use ExUnit.Case, async: false

  import Phoenix.ConnTest
  import Phoenix.LiveViewTest

  alias Gobusgo.Test.AppEnv
  alias Gobusgo.Test.PugetSound
  alias GobusgoWeb.TransitQuery

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @endpoint GobusgoWeb.Endpoint
  @expected_directory Path.join(PugetSound.directory(), "expected")
  @bounds %{"south" => 47.0, "west" => -123.0, "north" => 48.0, "east" => -122.0}
  @manifest %{
    "snapshot" => "20261004",
    "archives" => [%{"name" => "basemap-20261004-01.pmtiles", "bounds" => @bounds}],
    "agencies" => [
      %{"agencyId" => "1", "archive" => "basemap-20261004-01.pmtiles", "bounds" => @bounds}
    ]
  }

  setup %{tmp_dir: tmp_dir} do
    AppEnv.put(:basemap, dir: tmp_dir)
    File.write!(Path.join(tmp_dir, "manifest.json"), JSON.encode!(@manifest))
    PugetSound.fill_views()
  end

  test "GET /api/agencies answers the same bytes" do
    assert agencies_body() == read("agencies_body.json")
  end

  test "the vehicle page pushes the same markers of each agency" do
    assert_same(vehicle_markers(), "vehicle_markers.json")
  end

  test "the vehicle page's Alerts tab lists the same alerts" do
    assert_same(alerts_tab(), "alerts_tab.json")
  end

  test "a stop's arrivals are the same" do
    assert_same(arrivals(), "arrivals.json")
  end

  test "the alerts of routes and a stop are the same" do
    assert_same(alerts(), "alerts.json")
  end

  @tag :write_expected
  test "writes the expected files" do
    File.mkdir_p!(@expected_directory)
    write("agencies_body.json", agencies_body())
    write("vehicle_markers.json", format(vehicle_markers()))
    write("alerts_tab.json", format(alerts_tab()))
    write("arrivals.json", format(arrivals()))
    write("alerts.json", format(alerts()))
  end

  defp agencies_body, do: response(get(build_conn(), "/api/agencies"), 200)

  # The payload of the event the page answers the map with, for each agency
  # that has a fetch.
  defp vehicle_markers do
    {:ok, view, _html} = live(build_conn(), "/vehicles")
    view |> element("#vehicle-markers") |> render_hook("vehicle-markers:ready")

    for agency_id <- ["1", "40"] do
      assert_push_event(view, "vehicle-markers:agency", %{agency_id: ^agency_id} = payload)
      payload
    end
  end

  # The page reads the real clock, and every window of the fixture's alerts
  # that has an end is over by 2026-10-24, so the lists are the same whenever
  # the test runs after that.
  defp alerts_tab do
    {:ok, view, _html} = live(build_conn(), "/vehicles")
    document = view |> render() |> LazyHTML.from_fragment()

    [routes] =
      document |> LazyHTML.query("#service-alert-routes") |> LazyHTML.attribute("data-routes")

    %{
      "current" => entries(document, "#service-alerts-current article"),
      "upcoming" => entries(document, "#service-alerts-upcoming article"),
      "routes" => JSON.decode!(routes)
    }
  end

  defp entries(document, selector) do
    for entry <- LazyHTML.query(document, selector) do
      [id] = LazyHTML.attribute(entry, "data-alert-id")

      %{
        "id" => id,
        "paragraphs" => for(text <- LazyHTML.query(entry, "p"), do: LazyHTML.text(text)),
        "links" => entry |> LazyHTML.query("a") |> LazyHTML.attribute("href")
      }
    end
  end

  defp arrivals, do: TransitQuery.stop_answer("1_1471", clock: &PugetSound.now/0)

  # Each alert with what a client is shown of it: the routes and stops it
  # affects are identifiers, without the pairs that hold them.
  defp alerts do
    {:ok, %{fetch: fetch, alerts: alerts}} =
      TransitQuery.alerts(
        %{route_ids: ["1_100210", "40_100511", "40_100479"], stop_ids: ["1_1471"]},
        clock: &PugetSound.now/0
      )

    shown =
      for %{situation: situation, status: status, starts_at: starts_at} <- alerts do
        situation
        |> Map.take([:id, :summary, :description, :url, :active_windows])
        |> Map.merge(%{
          status: status,
          starts_at: starts_at,
          route_ids: affected_ids(situation, :route_id),
          stop_ids: affected_ids(situation, :stop_id)
        })
      end

    %{fetch: fetch, alerts: shown}
  end

  defp affected_ids(%{affects: affects}, field) do
    ids = for affect <- affects, id = Map.fetch!(affect, field), id != nil, do: id
    ids |> Enum.uniq() |> Enum.sort()
  end

  # Compares the decoded JSON strictly, so a whole number and a float differ
  # and a failure shows the difference by field.
  defp assert_same(value, name) do
    assert value |> JSON.encode!() |> JSON.decode!() === JSON.decode!(read(name))
  end

  defp read(name), do: File.read!(Path.join(@expected_directory, name))
  defp write(name, content), do: File.write!(Path.join(@expected_directory, name), content)

  # Indented JSON, whose diff reads line by line.
  defp format(value) do
    value
    |> JSON.encode!()
    |> JSON.decode!()
    |> :json.format(&format_value/3)
    |> IO.iodata_to_binary()
  end

  defp format_value(nil, _encode, _state), do: "null"
  defp format_value(value, encode, state), do: :json.format_value(value, encode, state)
end
