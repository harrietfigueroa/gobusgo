defmodule Gobusgo.RegionTest do
  # Verifies each region's definition as data: its name, search center,
  # time zone, magnetic declination, providers, and the segments of its
  # store, and that a name no region holds has no definition.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits
  alias Gobusgo.Region

  test "names the two regions" do
    assert Region.names() == [:puget_sound, :washington_dc]
  end

  for {name, display_name, time_zone, search_center, declination_degrees} <- [
        {:puget_sound, "Puget Sound", "America/Los_Angeles", %{lat: 47.6062, lon: -122.3321},
         14.86},
        {:washington_dc, "Washington DC", "America/New_York", %{lat: 38.9072, lon: -77.0369},
         -10.70}
      ] do
    describe "definition(#{inspect(name)})" do
      test "carries its name" do
        assert Region.definition(unquote(name)).name == unquote(name)
      end

      test "carries its display name" do
        assert Region.definition(unquote(name)).display_name == unquote(display_name)
      end

      test "carries its time zone" do
        assert Region.definition(unquote(name)).time_zone == unquote(time_zone)
      end

      test "carries its search center" do
        assert Region.definition(unquote(name)).search_center ==
                 unquote(Macro.escape(search_center))
      end

      test "carries its magnetic declination, east positive" do
        assert Region.definition(unquote(name)).magnetic_declination_degrees ==
                 unquote(declination_degrees)
      end

      test "holds the providers listed for it, served or not" do
        assert Region.definition(unquote(name)).providers == Credits.listed(unquote(name))
      end

      test "centers its search on a position on the Earth" do
        %{lat: lat, lon: lon} = Region.definition(unquote(name)).search_center
        assert lat >= -90.0
        assert lat <= 90.0
        assert lon >= -180.0
        assert lon <= 180.0
      end
    end
  end

  test "puts no two regions' stores in one place" do
    store_segments = Enum.map(Region.names(), &Region.definition(&1).store_segments)

    assert Enum.uniq(store_segments) == store_segments
  end

  for name <- [:seattle, "puget_sound", nil] do
    test "has no definition for #{inspect(name)}" do
      assert_raise FunctionClauseError, fn -> Region.definition(unquote(name)) end
    end
  end
end
