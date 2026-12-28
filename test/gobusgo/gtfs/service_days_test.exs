defmodule Gobusgo.Gtfs.ServiceDaysTest do
  # Verifies where a service day starts, which dates are wanted at a moment,
  # and which time zones a feed may state, against instants worked out by
  # hand. The United States change their clocks on 2027-03-14 and 2027-11-07.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Gtfs.ServiceDays
  alias Gobusgo.Region

  @washington_dc "America/New_York"
  @puget_sound "America/Los_Angeles"

  defp start_at(date, time_zone) do
    date |> ServiceDays.start_ms(time_zone) |> DateTime.from_unix!(:millisecond)
  end

  defp local_start(date, time_zone) do
    date
    |> start_at(time_zone)
    |> DateTime.shift_zone!(time_zone, Tz.TimeZoneDatabase)
    |> DateTime.to_naive()
  end

  defp wanted_dates(now, time_zone) do
    for %{date: date} <- ServiceDays.wanted(now, time_zone), do: date
  end

  describe "start_ms/2" do
    for {name, date, time_zone, start_at} <- [
          {"in winter", ~D[2026-12-28], @washington_dc, ~U[2026-12-28 05:00:00.000Z]},
          {"in summer", ~D[2027-07-04], @washington_dc, ~U[2027-07-04 04:00:00.000Z]},
          {"when the clocks go forward", ~D[2027-03-14], @washington_dc,
           ~U[2027-03-14 04:00:00.000Z]},
          {"when the clocks go back", ~D[2027-11-07], @washington_dc,
           ~U[2027-11-07 05:00:00.000Z]},
          {"in winter", ~D[2026-12-28], @puget_sound, ~U[2026-12-28 08:00:00.000Z]},
          {"when the clocks go forward", ~D[2027-03-14], @puget_sound,
           ~U[2027-03-14 07:00:00.000Z]},
          {"when the clocks go back", ~D[2027-11-07], @puget_sound, ~U[2027-11-07 08:00:00.000Z]}
        ] do
      test "is noon minus 12 hours #{name} in #{time_zone}" do
        assert start_at(unquote(Macro.escape(date)), unquote(time_zone)) ==
                 unquote(Macro.escape(start_at))
      end
    end

    test "is midnight where the clocks do not change" do
      assert local_start(~D[2026-12-28], @washington_dc) == ~N[2026-12-28 00:00:00.000]
    end

    test "is an hour before midnight on the day the clocks go forward" do
      assert local_start(~D[2027-03-14], @washington_dc) == ~N[2027-03-13 23:00:00.000]
    end

    test "is an hour after midnight on the day the clocks go back" do
      assert local_start(~D[2027-11-07], @washington_dc) == ~N[2027-11-07 01:00:00.000]
    end

    test "raises for a zone the database lacks" do
      assert_raise AssertionError, fn ->
        ServiceDays.start_ms(~D[2026-12-28], "America/Fairfax")
      end
    end

    test "raises for a zone where a day starts on the UTC date before it" do
      assert_raise AssertionError, fn -> ServiceDays.start_ms(~D[2026-12-28], "Asia/Tokyo") end
    end
  end

  describe "wanted/2" do
    for {name, now, dates} <- [
          {"in the last second of a local date", ~U[2026-12-29 04:59:59Z],
           [~D[2026-12-27], ~D[2026-12-28], ~D[2026-12-29]]},
          {"from local midnight on", ~U[2026-12-29 05:00:00Z],
           [~D[2026-12-28], ~D[2026-12-29], ~D[2026-12-30]]},
          {"in the last second of a summer date", ~U[2027-07-05 03:59:59Z],
           [~D[2027-07-03], ~D[2027-07-04], ~D[2027-07-05]]},
          {"across a year's end", ~U[2027-01-01 12:00:00Z],
           [~D[2026-12-31], ~D[2027-01-01], ~D[2027-01-02]]}
        ] do
      test "is the day before the local date, the date, and the day after #{name}" do
        assert wanted_dates(unquote(Macro.escape(now)), @washington_dc) ==
                 unquote(Macro.escape(dates))
      end
    end

    test "holds the date of a trip that runs until 27:26 for as long as it runs" do
      [%{date: date, start_ms: start_ms} | _later] =
        ServiceDays.wanted(~U[2026-12-29 08:26:00Z], @washington_dc)

      assert date == ~D[2026-12-28]

      assert start_ms + (27 * 60 + 26) * 60_000 ==
               DateTime.to_unix(~U[2026-12-29 08:26:00Z], :millisecond)
    end

    test "gives each date its own start across a change of the clocks" do
      starts =
        for %{start_ms: start_ms} <- ServiceDays.wanted(~U[2027-03-14 12:00:00Z], @washington_dc),
            do: DateTime.from_unix!(start_ms, :millisecond)

      assert starts == [
               ~U[2027-03-13 05:00:00.000Z],
               ~U[2027-03-14 04:00:00.000Z],
               ~U[2027-03-15 04:00:00.000Z]
             ]
    end

    for region_name <- Region.names() do
      test "reads the zone of #{region_name}" do
        %Region{time_zone: time_zone} = Region.definition(unquote(region_name))

        assert wanted_dates(~U[2026-12-28 20:00:00Z], time_zone) ==
                 [~D[2026-12-27], ~D[2026-12-28], ~D[2026-12-29]]
      end
    end

    test "raises for a zone the database lacks" do
      assert_raise AssertionError, fn ->
        ServiceDays.wanted(~U[2026-12-28 20:00:00Z], "America/Fairfax")
      end
    end
  end

  describe "check_time_zone/2" do
    setup do
      %{service_days: ServiceDays.wanted(~U[2027-03-13 20:00:00Z], @washington_dc)}
    end

    for time_zone <- [@washington_dc, "US/Eastern", "America/Detroit"] do
      test "accepts #{time_zone}, whose clocks are the region's", %{service_days: service_days} do
        assert ServiceDays.check_time_zone(unquote(time_zone), service_days) == :ok
      end
    end

    test "refuses a zone with another offset", %{service_days: service_days} do
      assert ServiceDays.check_time_zone("America/Chicago", service_days) ==
               {:error, {:other_service_day_start, ~D[2027-03-12]}}
    end

    test "refuses a zone whose offset differs on the last wanted date alone", %{
      service_days: service_days
    } do
      # Panama keeps Eastern Standard Time all year.
      assert ServiceDays.check_time_zone("America/Panama", service_days) ==
               {:error, {:other_service_day_start, ~D[2027-03-14]}}
    end

    test "refuses a zone that skipped a wanted date" do
      # Samoa had no 2011-12-30, so that date had no noon there.
      service_days = [%{date: ~D[2011-12-30], start_ms: 0}]

      assert ServiceDays.check_time_zone("Pacific/Apia", service_days) ==
               {:error, {:other_service_day_start, ~D[2011-12-30]}}
    end

    for time_zone <- ["America/Fairfax", "EST5EDT ", "", nil] do
      test "refuses #{inspect(time_zone)}, which names no zone", %{service_days: service_days} do
        assert ServiceDays.check_time_zone(unquote(time_zone), service_days) ==
                 {:error, :unknown_time_zone}
      end
    end
  end
end
