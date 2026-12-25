defmodule GobusgoWeb.VehicleLiveRegionTest do
  # Mounts the vehicle page with Phoenix.LiveViewTest under each region, over
  # a basemap manifest the test writes to its temporary directory, and reads
  # the region's values off the elements the browser's hooks read them from:
  # the search center on the trip planner's and the magnetic declination on
  # the location button's. The region and the basemap directory are
  # application settings, hence the non-async case.
  use ExUnit.Case, async: false

  import Phoenix.ConnTest
  import Phoenix.LiveViewTest

  alias Gobusgo.Region

  @moduletag :tmp_dir
  @moduletag capture_log: true

  @endpoint GobusgoWeb.Endpoint
  @bounds %{"south" => 47.0, "west" => -123.0, "north" => 48.0, "east" => -122.0}
  @manifest %{
    "snapshot" => "20261004",
    "archives" => [%{"name" => "basemap-20261004-01.pmtiles", "bounds" => @bounds}],
    "agencies" => []
  }

  setup %{tmp_dir: tmp_dir} do
    configured_basemap = Application.fetch_env!(:gobusgo, :basemap)
    configured_region = Application.fetch_env(:gobusgo, :region)
    Application.put_env(:gobusgo, :basemap, dir: tmp_dir)
    File.write!(Path.join(tmp_dir, "manifest.json"), JSON.encode!(@manifest))

    on_exit(fn ->
      Application.put_env(:gobusgo, :basemap, configured_basemap)

      case configured_region do
        {:ok, env} -> Application.put_env(:gobusgo, :region, env)
        :error -> Application.delete_env(:gobusgo, :region)
      end
    end)
  end

  defp attribute(view, selector, name) do
    [value] =
      view
      |> element(selector)
      |> render()
      |> LazyHTML.from_fragment()
      |> LazyHTML.attribute(name)

    value
  end

  defp mount_under(region_name) do
    Application.put_env(:gobusgo, :region, name: Atom.to_string(region_name))
    {:ok, view, _html} = live(build_conn(), "/vehicles")
    view
  end

  for region_name <- Region.names() do
    test "the #{region_name} page hands the trip planner the region's search center" do
      %Region{search_center: %{lat: lat, lon: lon}} = Region.definition(unquote(region_name))
      view = mount_under(unquote(region_name))

      text = attribute(view, "#trip-planner", "data-search-center")

      assert JSON.decode!(text) == %{"lat" => lat, "lon" => lon}
    end

    test "the #{region_name} page hands the location button the region's magnetic declination" do
      %Region{magnetic_declination_degrees: declination_degrees} =
        Region.definition(unquote(region_name))

      view = mount_under(unquote(region_name))

      text = attribute(view, "#follow-location", "data-magnetic-declination-degrees")

      assert JSON.decode!(text) == declination_degrees
    end
  end
end
