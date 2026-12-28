defmodule Gobusgo.Transit.StopDeparturesTest do
  # Verifies a stop's next departures as a pure function of the schedules
  # held, the date, and the time. Each schedule is written out trip by trip
  # and packed as a view holds it. The service days start where they do in
  # Washington DC, whose clocks change on 2027-03-14 and 2027-11-07, and the
  # instants expected are worked out by hand.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Transit.CompactSchedule
  alias Gobusgo.Transit.StopDepartures

  @stop_id "stop"
  @route_id "route"
  @today ~D[2027-01-06]

  # Midnight in winter is 05:00 UTC and in summer 04:00 UTC. The day the
  # clocks go forward starts an hour before midnight, and the day they go
  # back an hour after it.
  @summer_dates Date.range(~D[2027-03-14], ~D[2027-11-06])

  defp start_at(date) do
    start_time = if date in @summer_dates, do: ~T[04:00:00.000], else: ~T[05:00:00.000]
    DateTime.new!(date, start_time)
  end

  defp seconds(clock) do
    [hours, minutes] = clock |> String.split(":") |> Enum.map(&String.to_integer/1)
    (hours * 60 + minutes) * 60
  end

  # A stop time at `clock` of the service day, such as "24:15", where riders
  # may leave and board.
  defp stop_time(stop_id, clock, overrides \\ %{}) do
    Map.merge(
      %{
        stop_id: stop_id,
        arrival_s: seconds(clock),
        departure_s: seconds(clock),
        arrival_enabled: true,
        departure_enabled: true
      },
      overrides
    )
  end

  defp trip(id, stop_times) do
    %{id: id, route_id: @route_id, headsign: "to #{id}", stop_times: stop_times}
  end

  # A trip that calls at the stop at `clock` and ends elsewhere at "40:00".
  defp calling(id, clock), do: trip(id, [stop_time(@stop_id, clock), stop_time("end", "40:00")])

  defp held(date, trips, route_id \\ @route_id) do
    fetched = %{
      route_id: route_id,
      service_day_start_ms: date |> start_at() |> DateTime.to_unix(:millisecond),
      trips: trips
    }

    {:ok, schedule} = fetched |> CompactSchedule.list() |> CompactSchedule.pack()

    %{
      id: route_id,
      service_date: date,
      request_id: "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10",
      fetched_at: ~U[2027-01-06 12:00:00Z],
      schedule: schedule
    }
  end

  # The route's schedules of the day before `today`, of `today`, and of the
  # day after it, in that order.
  defp held_days(today, trips_by_day) do
    for {trips, day_offset} <- Enum.zip(trips_by_day, -1..1) do
      held(Date.add(today, day_offset), trips)
    end
  end

  defp next(schedules, now, overrides \\ %{}) do
    StopDepartures.next(
      Map.merge(
        %{
          stop_id: @stop_id,
          route_ids: [@route_id],
          schedules: schedules,
          today: @today,
          now: now,
          departure_count_max: 8
        },
        overrides
      )
    )
  end

  defp trip_ids(%{kind: :departures, departures: departures}),
    do: Enum.map(departures, & &1.trip_id)

  defp instants(%{kind: :departures, departures: departures}) do
    Enum.map(departures, &DateTime.from_unix!(&1.time_ms, :millisecond))
  end

  describe "the departures left" do
    test "carry the trip, its route and headsign, the instant, and the service date" do
      schedules = held_days(@today, [[], [calling("a", "9:00")], []])

      assert next(schedules, ~U[2027-01-06 13:00:00Z]) == %{
               kind: :departures,
               departures: [
                 %{
                   trip_id: "a",
                   route_id: @route_id,
                   headsign: "to a",
                   time_ms: DateTime.to_unix(~U[2027-01-06 14:00:00Z], :millisecond),
                   service_date: @today
                 }
               ]
             }
    end

    test "come soonest first, whatever route and trip each is of" do
      schedules =
        held_days(@today, [[], [calling("c", "11:00"), calling("a", "9:00")], []]) ++
          for {day_offset, trips} <- [{-1, []}, {0, [calling("b", "10:00")]}, {1, []}] do
            held(Date.add(@today, day_offset), trips, "other")
          end

      answer = next(schedules, ~U[2027-01-06 13:00:00Z], %{route_ids: [@route_id, "other"]})

      assert trip_ids(answer) == ["a", "b", "c"]
    end

    test "do not depend on the order of the schedules where times are equal" do
      trips = [calling("b", "9:00"), calling("a", "9:00"), calling("c", "9:00")]
      schedules = held_days(@today, [[], trips, []])
      now = ~U[2027-01-06 13:00:00Z]

      assert trip_ids(next(schedules, now, %{departure_count_max: 2})) == ["a", "b"]
      assert next(Enum.reverse(schedules), now) == next(schedules, now)
    end

    test "are the soonest of the count asked for" do
      trips = for hour <- [15, 9, 13, 10, 14, 11, 12], do: calling("#{hour}", "#{hour}:00")
      schedules = held_days(@today, [[], trips, []])

      answer = next(schedules, ~U[2027-01-06 13:00:00Z], %{departure_count_max: 3})

      assert trip_ids(answer) == ["9", "10", "11"]
    end

    test "hold one that leaves this instant and none that has left" do
      schedules = held_days(@today, [[], [calling("a", "9:00"), calling("b", "9:01")], []])

      assert trip_ids(next(schedules, ~U[2027-01-06 14:00:00.000Z])) == ["a", "b"]
      assert trip_ids(next(schedules, ~U[2027-01-06 14:00:00.001Z])) == ["b"]
    end

    test "are of today's service date before midnight, though the trip calls after it" do
      schedules = held_days(@today, [[], [calling("night", "24:15")], [calling("next", "0:05")]])

      answer = next(schedules, ~U[2027-01-07 04:50:00Z])

      assert [%{trip_id: "night", service_date: @today}] = answer.departures
      assert instants(answer) == [~U[2027-01-07 05:15:00.000Z]]
    end

    test "hold the trips of yesterday's service date that still run after midnight" do
      yesterday = Date.add(@today, -1)
      schedules = held_days(@today, [[calling("night", "24:15")], [calling("day", "9:00")], []])

      answer = next(schedules, ~U[2027-01-06 05:10:00Z])

      assert [%{trip_id: "night", service_date: ^yesterday}, %{trip_id: "day"}] =
               answer.departures
    end
  end

  describe "the visits of a trip" do
    test "are each listed where the trip serves the stop twice" do
      loop =
        trip("loop", [
          stop_time(@stop_id, "9:00"),
          stop_time("far", "9:20"),
          stop_time(@stop_id, "9:40"),
          stop_time("end", "9:50")
        ])

      answer = [[], [loop], []] |> then(&held_days(@today, &1)) |> next(~U[2027-01-06 13:00:00Z])

      assert trip_ids(answer) == ["loop", "loop"]
      assert instants(answer) == [~U[2027-01-06 14:00:00.000Z], ~U[2027-01-06 14:40:00.000Z]]
    end

    test "leave out the last of a loop that ends where it starts" do
      loop =
        trip("loop", [
          stop_time(@stop_id, "9:00"),
          stop_time("far", "9:20"),
          stop_time(@stop_id, "9:40")
        ])

      answer = [[], [loop], []] |> then(&held_days(@today, &1)) |> next(~U[2027-01-06 13:00:00Z])

      assert instants(answer) == [~U[2027-01-06 14:00:00.000Z]]
    end

    test "leave out a trip's final stop, though its flags let riders board there" do
      ending = trip("ending", [stop_time("start", "9:00"), stop_time(@stop_id, "9:30")])
      schedules = held_days(@today, [[], [ending], []])

      assert next(schedules, ~U[2027-01-06 13:00:00Z]) == %{kind: :none_left}
    end

    test "leave out a stop where riders cannot board" do
      leaving_only =
        trip("leaving_only", [
          stop_time(@stop_id, "9:00", %{departure_enabled: false}),
          stop_time("end", "9:30")
        ])

      schedules = held_days(@today, [[], [leaving_only, calling("a", "10:00")], []])

      assert trip_ids(next(schedules, ~U[2027-01-06 13:00:00Z])) == ["a"]
    end

    for {name, arrival_enabled, instant} <- [
          {"the arrival where riders can arrive", true, ~U[2027-01-06 14:00:00.000Z]},
          {"the departure where they cannot", false, ~U[2027-01-06 14:05:00.000Z]}
        ] do
      test "are timed by #{name}" do
        waiting =
          trip("waiting", [
            stop_time(@stop_id, "9:00", %{
              departure_s: seconds("9:05"),
              arrival_enabled: unquote(arrival_enabled)
            }),
            stop_time("end", "9:30")
          ])

        answer =
          [[], [waiting], []] |> then(&held_days(@today, &1)) |> next(~U[2027-01-06 13:00:00Z])

        assert instants(answer) == [unquote(Macro.escape(instant))]
      end
    end
  end

  describe "when the clocks change" do
    test "the day they go forward keeps its clock times" do
      today = ~D[2027-03-14]
      # 26:30 of the day before counts from its midnight, 05:00 UTC, so it is
      # 3:30 on the changed clock. 10:00 is 14:00 UTC in summer time.
      schedules = held_days(today, [[calling("night", "26:30")], [calling("day", "10:00")], []])

      answer = next(schedules, ~U[2027-03-14 06:00:00Z], %{today: today})

      assert instants(answer) == [~U[2027-03-14 07:30:00.000Z], ~U[2027-03-14 14:00:00.000Z]]
    end

    test "the first hour of the day they go forward falls on the evening before" do
      today = ~D[2027-03-13]
      schedules = held_days(today, [[], [], [calling("a", "0:10"), calling("b", "1:10")]])

      # 0:10 of the 14th is 11:10 pm on the 13th.
      assert %{kind: :first_tomorrow, departure: %{trip_id: "a"}} =
               next(schedules, ~U[2027-03-14 04:05:00Z], %{today: today})

      assert %{kind: :first_tomorrow, departure: %{trip_id: "b"}} =
               next(schedules, ~U[2027-03-14 04:15:00Z], %{today: today})
    end

    test "the hour that repeats when they go back keeps both of its departures apart" do
      today = ~D[2027-11-07]
      # The clocks show 1:30 twice: 25:30 of the 6th in summer time, and an
      # hour later 1:30 of the 7th.
      schedules = held_days(today, [[calling("first", "25:30")], [calling("second", "1:30")], []])

      answer = next(schedules, ~U[2027-11-07 05:00:00Z], %{today: today})

      assert trip_ids(answer) == ["first", "second"]
      assert instants(answer) == [~U[2027-11-07 05:30:00.000Z], ~U[2027-11-07 06:30:00.000Z]]
    end
  end

  describe "when none is left today" do
    for {name, today_trips} <- [{"none runs", []}, {"the last has left", [{"early", "6:00"}]}] do
      test "tomorrow's first is given where #{name} today" do
        today_trips = for {id, clock} <- unquote(today_trips), do: calling(id, clock)
        tomorrow = Date.add(@today, 1)
        tomorrow_trips = [calling("later", "6:12"), calling("first", "5:12")]
        schedules = held_days(@today, [[], today_trips, tomorrow_trips])

        assert next(schedules, ~U[2027-01-06 13:00:00Z]) == %{
                 kind: :first_tomorrow,
                 departure: %{
                   trip_id: "first",
                   route_id: @route_id,
                   headsign: "to first",
                   time_ms: DateTime.to_unix(~U[2027-01-07 10:12:00Z], :millisecond),
                   service_date: tomorrow
                 }
               }
      end
    end

    test "nothing is given where none runs tomorrow either" do
      schedules = held_days(@today, [[], [calling("early", "6:00")], []])

      assert next(schedules, ~U[2027-01-06 13:00:00Z]) == %{kind: :none_left}
    end

    test "a schedule that lacks the stop gives nothing" do
      elsewhere = trip("elsewhere", [stop_time("start", "9:00"), stop_time("end", "9:30")])
      schedules = held_days(@today, [[elsewhere], [elsewhere], [elsewhere]])

      assert next(schedules, ~U[2027-01-06 13:00:00Z]) == %{kind: :none_left}
    end
  end

  describe "when a schedule is not held" do
    # Two routes serve the stop. The first has departures on every date and
    # every schedule held; `held` names the days the second is held for, on
    # none of which it runs.
    defp partly_held(now, held_day_offsets) do
      departing = [calling("a", "9:00")]

      others =
        for day_offset <- held_day_offsets, do: held(Date.add(@today, day_offset), [], "other")

      next(held_days(@today, [[], departing, departing]) ++ others, now, %{
        route_ids: [@route_id, "other"]
      })
    end

    for {name, day_offsets} <- [
          {"today's", [-1, 1]},
          {"yesterday's", [0, 1]},
          {"every one", []}
        ] do
      test "no departure is given where a route lacks #{name}" do
        assert partly_held(~U[2027-01-06 13:00:00Z], unquote(day_offsets)) == %{kind: :not_held}
      end
    end

    test "today's departures are given where a route lacks tomorrow's" do
      assert trip_ids(partly_held(~U[2027-01-06 13:00:00Z], [-1, 0])) == ["a"]
    end

    test "tomorrow is not spoken of where a route lacks tomorrow's" do
      assert partly_held(~U[2027-01-06 15:00:00Z], [-1, 0]) == %{kind: :not_held}
    end

    test "tomorrow's first is given where every route has every schedule" do
      assert %{kind: :first_tomorrow} = partly_held(~U[2027-01-06 15:00:00Z], [-1, 0, 1])
    end
  end

  test "a stop no route serves has an answer of its own" do
    assert next([], ~U[2027-01-06 13:00:00Z], %{route_ids: []}) == %{kind: :no_route}
  end

  describe "a request that breaks its contract" do
    for count <- [0, StopDepartures.departure_count_limit() + 1] do
      test "raises for a count of #{count}" do
        assert_raise AssertionError, fn ->
          next([], ~U[2027-01-06 13:00:00Z], %{departure_count_max: unquote(count)})
        end
      end
    end

    test "raises for a route named twice" do
      assert_raise AssertionError, fn ->
        next([], ~U[2027-01-06 13:00:00Z], %{route_ids: [@route_id, @route_id]})
      end
    end
  end
end
