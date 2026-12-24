defmodule Gobusgo.Transit.AgencyView.StateTest do
  # Verifies the view's rules as a pure function over decoded records written
  # out by hand: when a fetch is held, when it becomes its feed's current
  # one, when a record is ignored, and what the feeds merge into.
  use ExUnit.Case, async: true

  alias Gobusgo.Transit.AgencyView.State

  @first %{
    feed_id: "metro",
    request_id: "0199c4a2-7e1b-7a3f-9d20-000000000001",
    fetched_at: ~U[2026-10-02 03:15:00Z]
  }
  @second %{
    feed_id: "metro",
    request_id: "0199c4a2-7e1b-7a3f-9d20-000000000002",
    fetched_at: ~U[2026-10-02 03:16:00Z]
  }
  # A fetch of another feed, made before both fetches above.
  @other_feed %{
    feed_id: "harbor",
    request_id: "0199c4a2-7e1b-7a3f-9d20-000000000009",
    fetched_at: ~U[2026-10-02 03:14:00Z]
  }

  defp agency(id, fetch), do: {:agency, Map.put(fetch, :agency, %{"id" => id})}

  defp manifest(agency_ids, fetch), do: {:manifest, Map.put(fetch, :agency_ids, agency_ids)}

  defp put_all(state, records) do
    Enum.reduce(records, {state, []}, fn record, {state, outcomes} ->
      {state, outcome} = State.put(state, record)
      {state, outcomes ++ [outcome]}
    end)
  end

  defp current_ids(state) do
    case State.current(state) do
      nil -> nil
      %{agency_ids: agency_ids} -> agency_ids
    end
  end

  describe "current/1" do
    test "is nil before any fetch is complete" do
      assert State.current(State.new()) == nil
    end
  end

  describe "put/2 completing a fetch" do
    test "holds agency records until their manifest arrives" do
      {state, outcomes} = put_all(State.new(), [agency("1", @first), agency("40", @first)])

      assert outcomes == [:held, :held]
      assert State.current(state) == nil
    end

    test "switches to a fetch when its manifest arrives after its agencies" do
      {state, outcomes} =
        put_all(State.new(), [
          agency("40", @first),
          agency("1", @first),
          manifest(["1", "40"], @first)
        ])

      assert outcomes == [:held, :held, :switched]

      assert State.current(state) == %{
               request_id: @first.request_id,
               fetched_at: @first.fetched_at,
               agency_ids: ["1", "40"],
               agencies: %{"1" => %{"id" => "1"}, "40" => %{"id" => "40"}}
             }
    end

    test "holds a manifest that arrives first and switches on its last agency" do
      {state, outcomes} =
        put_all(State.new(), [
          manifest(["1", "40"], @first),
          agency("1", @first),
          agency("40", @first)
        ])

      assert outcomes == [:held, :held, :switched]
      assert current_ids(state) == ["1", "40"]
    end

    test "switches on the manifest alone for a fetch without agencies" do
      {state, outcome} = State.put(State.new(), manifest([], @first))

      assert outcome == :switched
      assert current_ids(state) == []
    end

    test "leaves an agency the manifest does not name out of the fetch" do
      {state, _outcomes} =
        put_all(State.new(), [agency("1", @first), agency("77", @first), manifest(["1"], @first)])

      assert Map.keys(State.current(state).agencies) == ["1"]
    end
  end

  describe "put/2 with a later fetch" do
    setup do
      {state, _outcomes} =
        put_all(State.new(), [
          agency("1", @first),
          agency("40", @first),
          manifest(["1", "40"], @first)
        ])

      %{state: state}
    end

    test "keeps the current fetch while the later one misses an agency", %{state: state} do
      {state, outcomes} = put_all(state, [agency("1", @second), manifest(["1", "40"], @second)])

      assert outcomes == [:held, :held]
      assert State.current(state).request_id == @first.request_id
    end

    test "drops an agency the later fetch no longer names", %{state: state} do
      {state, outcomes} = put_all(state, [agency("1", @second), manifest(["1"], @second)])

      assert outcomes == [:held, :switched]
      assert State.current(state).request_id == @second.request_id
      assert current_ids(state) == ["1"]
    end

    test "switches to a fetch with the same fetch time and another request", %{state: state} do
      same_time = %{@second | fetched_at: @first.fetched_at}

      {state, outcomes} = put_all(state, [agency("1", same_time), manifest(["1"], same_time)])

      assert outcomes == [:held, :switched]
      assert State.current(state).request_id == same_time.request_id
    end
  end

  describe "put/2 ignoring records" do
    setup do
      {state, _outcomes} = put_all(State.new(), [agency("1", @second), manifest(["1"], @second)])
      %{state: state}
    end

    test "ignores the records of a fetch older than the current one", %{state: state} do
      {after_state, outcomes} = put_all(state, [agency("40", @first), manifest(["40"], @first)])

      assert outcomes == [:ignored, :ignored]
      assert after_state == state
    end

    test "ignores the records of the current fetch published again", %{state: state} do
      {after_state, outcomes} = put_all(state, [agency("1", @second), manifest(["1"], @second)])

      assert outcomes == [:ignored, :ignored]
      assert after_state == state
    end

    test "ignores a record whose fetch time differs from the one its fetch is held under" do
      {state, :held} = State.put(State.new(), agency("1", @first))
      moved = %{@first | fetched_at: ~U[2026-10-02 03:15:30Z]}

      assert State.put(state, manifest(["1"], moved)) == {state, :ignored}
    end
  end

  describe "put/2 bounds" do
    test "forgets the oldest held fetch beyond the bound" do
      fetches =
        for index <- 0..State.held_fetch_count_max() do
          %{
            feed_id: "metro",
            request_id:
              "0199c4a2-7e1b-7a3f-9d20-0000000001#{String.pad_leading("#{index}", 2, "0")}",
            fetched_at: DateTime.add(~U[2026-10-02 04:00:00Z], index, :minute)
          }
        end

      {state, _outcomes} = put_all(State.new(), Enum.map(fetches, &agency("1", &1)))
      oldest = hd(fetches)

      {state, outcome} = State.put(state, manifest(["1"], oldest))

      assert outcome == :held
      assert State.current(state) == nil
    end

    test "forgets held fetches older than the one it switches to" do
      {state, _outcomes} =
        put_all(State.new(), [agency("1", @first), agency("1", @second), manifest(["1"], @second)])

      assert State.put(state, manifest(["1"], @first)) == {state, :ignored}
    end

    test "forgets no held fetch of a feed when another feed exceeds its bound" do
      fetches =
        for index <- 0..State.held_fetch_count_max() do
          %{
            feed_id: "metro",
            request_id:
              "0199c4a2-7e1b-7a3f-9d20-0000000001#{String.pad_leading("#{index}", 2, "0")}",
            fetched_at: DateTime.add(~U[2026-10-02 04:00:00Z], index, :minute)
          }
        end

      {state, _outcomes} =
        put_all(State.new(), [agency("9", @other_feed) | Enum.map(fetches, &agency("1", &1))])

      assert {_state, :switched} = State.put(state, manifest(["9"], @other_feed))
    end

    test "ignores the records of a feed beyond the bound and keeps taking those of the others" do
      feeds =
        for index <- 1..State.feed_count_max() do
          %{@first | feed_id: "feed-#{String.pad_leading("#{index}", 3, "0")}"}
        end

      {state, outcomes} = put_all(State.new(), Enum.map(feeds, &manifest([], &1)))
      assert Enum.uniq(outcomes) == [:switched]

      assert State.put(state, manifest([], %{@first | feed_id: "one-more"})) == {state, :ignored}

      later = %{hd(feeds) | request_id: @second.request_id, fetched_at: @second.fetched_at}
      assert {_state, :switched} = State.put(state, manifest([], later))
    end
  end

  describe "put/2 with two feeds" do
    setup do
      {state, _outcomes} =
        put_all(State.new(), [
          agency("1", @first),
          manifest(["1"], @first),
          agency("9", @other_feed),
          manifest(["9"], @other_feed)
        ])

      %{state: state}
    end

    test "takes a feed's first fetch older than the current one of another", %{state: state} do
      assert State.current_fetch(state, "harbor") == %{
               request_id: @other_feed.request_id,
               fetched_at: @other_feed.fetched_at,
               agency_ids: ["9"],
               agencies: %{"9" => %{"id" => "9"}}
             }
    end

    test "replaces one feed's agencies and leaves the other's alone", %{state: state} do
      other_fetch = State.current_fetch(state, "harbor")

      {state, outcomes} = put_all(state, [agency("40", @second), manifest(["40"], @second)])

      assert outcomes == [:held, :switched]
      assert State.current_fetch(state, "metro").agency_ids == ["40"]
      assert State.current_fetch(state, "harbor") == other_fetch
      assert current_ids(state) == ["40", "9"]
    end

    test "completes each of two interleaved fetches with its own records", %{state: state} do
      other_later = %{
        @other_feed
        | request_id: "0199c4a2-7e1b-7a3f-9d20-000000000010",
          fetched_at: ~U[2026-10-02 03:17:00Z]
      }

      {state, outcomes} =
        put_all(state, [
          manifest(["1", "40"], @second),
          manifest(["9"], other_later),
          agency("1", @second),
          agency("9", other_later),
          agency("40", @second)
        ])

      assert outcomes == [:held, :held, :held, :switched, :switched]
      assert State.current_fetch(state, "metro").request_id == @second.request_id
      assert State.current_fetch(state, "harbor").request_id == other_later.request_id
    end

    test "ignores a feed's older fetch whatever the other feed holds", %{state: state} do
      older = %{
        @other_feed
        | request_id: "0199c4a2-7e1b-7a3f-9d20-000000000008",
          fetched_at: ~U[2026-10-02 03:13:00Z]
      }

      assert State.put(state, manifest(["9"], older)) == {state, :ignored}
    end
  end

  describe "current/1 merging feeds" do
    defp switched(fetches) do
      records =
        Enum.flat_map(fetches, fn {agency, fetch} ->
          [{:agency, Map.put(fetch, :agency, agency)}, manifest([agency["id"]], fetch)]
        end)

      {state, _outcomes} = put_all(State.new(), records)
      state
    end

    test "is the feed's own fetch while one feed has a fetch" do
      state = switched([{%{"id" => "1"}, @first}])
      {state, :held} = State.put(state, agency("9", @other_feed))

      assert State.current(state) == State.current_fetch(state, "metro")
    end

    test "holds every feed's agencies in identifier order under the newest fetch" do
      state = switched([{%{"id" => "9"}, @first}, {%{"id" => "1"}, @other_feed}])

      assert State.current(state) == %{
               request_id: @first.request_id,
               fetched_at: @first.fetched_at,
               agency_ids: ["1", "9"],
               agencies: %{"1" => %{"id" => "1"}, "9" => %{"id" => "9"}}
             }
    end

    test "names the greater request identifier of two fetches made at one time" do
      same_time = %{@other_feed | fetched_at: @first.fetched_at}
      fetches = [{%{"id" => "1"}, @first}, {%{"id" => "9"}, same_time}]

      assert State.current(switched(fetches)).request_id == same_time.request_id
      assert State.current(switched(Enum.reverse(fetches))) == State.current(switched(fetches))
    end

    test "holds an agency two feeds name once, as the feed sorting first names it" do
      harbor = %{"id" => "1", "name" => "Harbor"}
      metro = %{"id" => "1", "name" => "Metro"}
      fetches = [{metro, @first}, {harbor, @other_feed}]

      state = switched(fetches)

      assert %{agency_ids: ["1"], agencies: %{"1" => ^harbor}} = State.current(state)
      assert State.current(switched(Enum.reverse(fetches))) == State.current(state)
      assert State.current_fetch(state, "metro").agencies == %{"1" => metro}
    end
  end

  describe "current_fetch/2" do
    test "is nil for a feed with no complete fetch" do
      {state, :held} = State.put(State.new(), agency("1", @first))

      assert State.current_fetch(state, "metro") == nil
      assert State.current_fetch(state, "harbor") == nil
    end
  end
end
