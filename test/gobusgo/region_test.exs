defmodule Gobusgo.RegionTest do
  # Verifies each region's definition as data: its name, search center,
  # time zone, magnetic declination, providers, and the segments of its
  # store, and that a name no region holds has no definition.
  use ExUnit.Case, async: true

  alias Gobusgo.Credits
  alias Gobusgo.Region

  describe "local_date/2" do
    # The United States change their clocks on 2027-03-14 at 07:00 UTC in the
    # east.
    for {name, now, time_zone, date} <- [
          {"the last second of a day", ~U[2026-12-29 04:59:59Z], "America/New_York",
           ~D[2026-12-28]},
          {"midnight", ~U[2026-12-29 05:00:00Z], "America/New_York", ~D[2026-12-29]},
          {"that midnight further west", ~U[2026-12-29 05:00:00Z], "America/Los_Angeles",
           ~D[2026-12-28]},
          {"midnight in summer", ~U[2027-07-05 04:00:00Z], "America/New_York", ~D[2027-07-05]}
        ] do
      test "is the date on the zone's calendar at #{name}" do
        now = unquote(Macro.escape(now))

        assert Region.local_date(now, unquote(time_zone)) == unquote(Macro.escape(date))
      end
    end

    test "raises for a zone the database lacks" do
      assert_raise Gobusgo.Assert.AssertionError, ~r/Nowhere/, fn ->
        Region.local_date(~U[2026-12-29 05:00:00Z], "America/Nowhere")
      end
    end
  end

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
