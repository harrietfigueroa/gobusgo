defmodule Gobusgo.Gtfs.ServiceCalendarTest do
  # Verifies which services run on a date, on small calendars written out by
  # hand in the shapes feeds have, and what a calendar is refused for, by the
  # file and the line at fault. 2026-12-28 is a Monday.
  use ExUnit.Case, async: true

  alias Gobusgo.Gtfs.ServiceCalendar
  alias Gobusgo.Gtfs.Trips

  @calendar_header "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
  @dates_header "service_id,date,exception_type\n"

  @weekdays "Weekday,1,1,1,1,1,0,0,20261214,20270108\n"
  @sundays "Sunday,0,0,0,0,0,0,1,20261213,20270110\n"

  defp read(files) do
    files |> Map.new(fn {name, content} -> {name, [content]} end) |> ServiceCalendar.read()
  end

  defp calendar(rows), do: {"calendar.txt", @calendar_header <> rows}
  defp calendar_dates(rows), do: {"calendar_dates.txt", @dates_header <> rows}

  defp active(files, date) do
    {:ok, calendar} = read(files)
    calendar |> ServiceCalendar.active_service_ids(date) |> Enum.sort()
  end

  describe "the weekly pattern" do
    for {name, date, service_ids} <- [
          {"runs on its first date", ~D[2026-12-14], ["Weekday"]},
          {"runs on its last date", ~D[2027-01-08], ["Weekday"]},
          {"does not run before its first date", ~D[2026-12-11], []},
          {"does not run after its last date", ~D[2027-01-11], []},
          {"runs on a day it names", ~D[2026-12-27], ["Sunday"]},
          {"does not run on a day it leaves out", ~D[2026-12-26], []}
        ] do
      test name do
        assert active([calendar(@weekdays <> @sundays)], unquote(Macro.escape(date))) ==
                 unquote(service_ids)
      end
    end

    for {column, date} <- [
          {"monday", ~D[2026-12-14]},
          {"tuesday", ~D[2026-12-15]},
          {"wednesday", ~D[2026-12-16]},
          {"thursday", ~D[2026-12-17]},
          {"friday", ~D[2026-12-18]},
          {"saturday", ~D[2026-12-19]},
          {"sunday", ~D[2026-12-20]}
        ] do
      test "reads #{column} as its own day alone" do
        days =
          Enum.map_join(
            ~w(monday tuesday wednesday thursday friday saturday sunday),
            ",",
            &if(&1 == unquote(column), do: "1", else: "0")
          )

        files = [calendar("Day,#{days},20261214,20261220\n")]

        dates =
          for date <- Date.range(~D[2026-12-14], ~D[2026-12-20]),
              active(files, date) == ["Day"],
              do: date

        assert dates == [unquote(Macro.escape(date))]
      end
    end
  end

  describe "an exception" do
    test "removes a service on its date" do
      files = [calendar(@weekdays), calendar_dates("Weekday,20261228,2\n")]
      assert active(files, ~D[2026-12-28]) == []
    end

    test "leaves a service as it is on the date after" do
      files = [calendar(@weekdays), calendar_dates("Weekday,20261228,2\n")]
      assert active(files, ~D[2026-12-29]) == ["Weekday"]
    end

    test "adds a service on a day its pattern leaves out" do
      files = [
        calendar(@weekdays <> @sundays),
        calendar_dates("Weekday,20261225,2\nSunday,20261225,1\n")
      ]

      assert active(files, ~D[2026-12-25]) == ["Sunday"]
    end

    test "adds a service outside the dates of its pattern" do
      files = [calendar(@weekdays), calendar_dates("Weekday,20270201,1\n")]
      assert active(files, ~D[2027-02-01]) == ["Weekday"]
    end

    test "adds a service that has no pattern" do
      files = [calendar(@weekdays), calendar_dates("S Schedule,20261228,1\n")]
      assert active(files, ~D[2026-12-28]) == ["S Schedule", "Weekday"]
    end

    test "that repeats another is read once" do
      files = [calendar_dates("Weekday,20261228,1\nWeekday,20261228,1\n")]
      assert active(files, ~D[2026-12-28]) == ["Weekday"]
    end
  end

  describe "a feed" do
    test "without calendar.txt runs on the dates calendar_dates.txt adds" do
      files = [calendar_dates("Weekday,20261228,1\n")]
      assert active(files, ~D[2026-12-28]) == ["Weekday"]
    end

    test "without calendar.txt has no service on any other date" do
      files = [calendar_dates("Weekday,20261228,1\n")]
      assert active(files, ~D[2026-12-29]) == []
    end

    test "without calendar_dates.txt runs on its weekly pattern" do
      assert active([calendar(@weekdays)], ~D[2026-12-28]) == ["Weekday"]
    end

    test "with neither file is refused" do
      assert read([{"agency.txt", "agency_id\n1\n"}]) == {:error, :no_calendar}
    end
  end

  describe "calendar.txt is refused for" do
    for {name, row, reason} <- [
          {"a date that is not on the calendar", "Weekday,1,1,1,1,1,0,0,20260230,20270108",
           {:invalid_date, "start_date"}},
          {"a date with separators", "Weekday,1,1,1,1,1,0,0,20261214,2027-01-08",
           {:invalid_date, "end_date"}},
          {"an empty date", "Weekday,1,1,1,1,1,0,0,,20270108", {:invalid_date, "start_date"}},
          {"dates in reverse", "Weekday,1,1,1,1,1,0,0,20270108,20261214", :end_before_start},
          {"a day that is neither 0 nor 1", "Weekday,1,1,2,1,1,0,0,20261214,20270108",
           {:invalid_day, "wednesday"}},
          {"an empty day", "Weekday,1,1,1,1,1,0,,20261214,20270108", {:invalid_day, "sunday"}},
          {"an empty service", ",1,1,1,1,1,0,0,20261214,20270108", :missing_service_id},
          {"a second pattern of a service", "Sunday,1,0,0,0,0,0,1,20261213,20270110",
           :conflicting_service}
        ] do
      test name do
        assert read([calendar(@sundays <> unquote(row) <> "\n")]) ==
                 {:error, %{file: "calendar.txt", line: 3, reason: unquote(Macro.escape(reason))}}
      end
    end

    test "a missing column" do
      assert read([{"calendar.txt", "service_id,monday\nWeekday,1\n"}, calendar_dates("")]) ==
               {:error,
                %{
                  file: "calendar.txt",
                  line: 1,
                  reason:
                    {:missing_columns,
                     ~w(tuesday wednesday thursday friday saturday sunday start_date end_date)}
                }}
    end
  end

  describe "calendar_dates.txt is refused for" do
    for {name, row, reason} <- [
          {"a malformed date", "Weekday,2026122,1", {:invalid_date, "date"}},
          {"an unknown exception type", "Weekday,20261229,3", :unknown_exception_type},
          {"an empty exception type", "Weekday,20261229,", :unknown_exception_type},
          {"an empty service", ",20261229,1", :missing_service_id},
          {"a service both added and removed on a date", "Weekday,20261228,1",
           :conflicting_exceptions}
        ] do
      test name do
        files = [
          calendar(@weekdays),
          calendar_dates("Weekday,20261228,2\n" <> unquote(row) <> "\n")
        ]

        assert read(files) ==
                 {:error,
                  %{file: "calendar_dates.txt", line: 3, reason: unquote(Macro.escape(reason))}}
      end
    end
  end

  describe "the services trips name" do
    # `Extra` is only added to a date, and `Dropped` only removed from one.
    defp check(service_ids) do
      rows =
        for {service_id, index} <- Enum.with_index(service_ids), do: "#{index},41,#{service_id}\n"

      chunks = %{"trips.txt" => ["trip_id,route_id,service_id\n" | rows]}
      {:ok, trips} = Trips.read(chunks)
      exceptions = "Extra,20261229,1\nDropped,20261229,2\n"
      {:ok, calendar} = read([calendar(@weekdays), calendar_dates(exceptions)])
      ServiceCalendar.check_trips(calendar, %{chunks: chunks, trips: trips})
    end

    test "can stand in either file" do
      assert check(["Weekday", "Extra", "Dropped"]) == :ok
    end

    test "refuse the feed at the first trip whose service stands in neither" do
      assert check(["Weekday", "Holiday", "Holiday"]) ==
               {:error, %{file: "trips.txt", line: 3, reason: :unknown_service}}
    end
  end
end
