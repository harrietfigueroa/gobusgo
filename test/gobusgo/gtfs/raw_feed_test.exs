defmodule Gobusgo.Gtfs.RawFeedTest do
  # Verifies the stored form of a feed as values: what is written where, that
  # a sidecar reads back as the copy it was written for, and which stored
  # names make a copy. Nothing is stored.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Gtfs.RawFeed

  @request_id "0199c4a2-7e1b-7a3f-9d20-5b6c1e8f4a10"
  @later_id "0199c4a2-7e1c-7a3f-9d20-5b6c1e8f4a10"
  @day "raw/gtfs/dt=2026-12-27/vre/"
  @content "archive"
  @fetched %{
    kind: :fetched,
    url: "https://feeds.example/vre.zip",
    body: @content,
    etag: "0x8DF6244A3B3C398",
    last_modified: nil,
    fetched_at: ~U[2026-12-27 09:30:00.250000Z]
  }

  defp build(changes \\ %{}) do
    fetched = Map.merge(@fetched, changes)
    RawFeed.build(%{feed_id: "vre", fetched: fetched, request_id: @request_id})
  end

  defp named, do: %{feed_id: "vre", stored_on: ~D[2026-12-27], request_id: @request_id}

  defp sidecar(changes) do
    [_archive, %{content: sidecar}] = RawFeed.files(build(), @content)
    sidecar |> JSON.decode!() |> Map.merge(changes) |> JSON.encode!()
  end

  test "a copy is its archive as received, then its sidecar" do
    assert RawFeed.files(build(), @content) == [
             %{destination: @day <> @request_id <> ".zip", content: @content},
             %{
               destination: @day <> @request_id <> ".json",
               content:
                 ~s({"byteCount":7,"etag":"0x8DF6244A3B3C398","feedId":"vre",) <>
                   ~s("fetchedAt":"2026-12-27T09:30:00Z","lastModified":null,) <>
                   ~s("requestId":"#{@request_id}",) <>
                   ~s("sha256":"0eb3e36bfb24dcd9bb1d1bece1531216b59539a8fde17ee80224af0653c92aa3",) <>
                   ~s("url":"https://feeds.example/vre.zip"})
             }
           ]
  end

  test "a copy is stored on the UTC date of its fetch" do
    assert build(%{fetched_at: ~U[2026-12-31 23:59:59Z]}).stored_on == ~D[2026-12-31]
  end

  test "a sidecar reads back as the copy" do
    assert RawFeed.parse_sidecar(named(), sidecar(%{})) == {:ok, build()}
  end

  for {name, changes} <- [
        {"of another feed", %{"feedId" => "art"}},
        {"of another request", %{"requestId" => @later_id}},
        {"without a hash", %{"sha256" => ""}},
        {"without a size", %{"byteCount" => nil}},
        {"with a time that is none", %{"fetchedAt" => "yesterday"}}
      ] do
    test "a sidecar #{name} is refused" do
      sidecar = sidecar(unquote(Macro.escape(changes)))
      assert RawFeed.parse_sidecar(named(), sidecar) == {:error, :invalid_sidecar}
    end
  end

  test "a sidecar cut short is refused" do
    assert RawFeed.parse_sidecar(named(), ~s({"byteCount":7,)) == {:error, :invalid_sidecar}
  end

  test "another archive of the same size is not the copy's" do
    assert RawFeed.check_content(build(), "Archive") == {:error, :content_mismatch}
  end

  test "files of another archive are never made" do
    assert_raise AssertionError, fn -> RawFeed.files(build(), "Archive") end
  end

  test "the copies named are those with both files, the newest first" do
    stored = [
      @day <> @request_id <> ".json",
      @day <> @request_id <> ".zip",
      @day <> @later_id <> ".json",
      @day <> @later_id <> ".zip"
    ]

    assert Enum.map(RawFeed.named_copies(stored), & &1.request_id) == [@later_id, @request_id]
  end

  for {name, stored} <- [
        {"an archive alone", [@request_id <> ".zip"]},
        {"a sidecar alone", [@request_id <> ".json"]},
        {"files of two requests", [@request_id <> ".zip", @later_id <> ".json"]},
        {"another file", [@request_id <> ".zip", @request_id <> ".txt"]},
        {"a name that is no request identifier", ["feed.zip", "feed.json"]}
      ] do
    test "#{name} names no copy" do
      stored = for name <- unquote(stored), do: @day <> name
      assert RawFeed.named_copies(stored) == []
    end
  end

  test "raises for a feed identifier that no destination can hold" do
    assert_raise AssertionError, fn ->
      RawFeed.build(%{feed_id: "a/b", fetched: @fetched, request_id: @request_id})
    end
  end

  describe "the note of a request" do
    @note ~s({"askedAt":"2026-12-27T09:30:00Z","feedId":"vre","requestId":"#{@request_id}"})

    test "is stored on the UTC date of the request and reads back as its time" do
      asked_at = ~U[2026-12-27 09:30:00.250000Z]
      request = %{feed_id: "vre", request_id: @request_id, asked_at: asked_at}

      assert RawFeed.request_file(request) ==
               %{destination: @day <> @request_id <> ".asked", content: @note}

      assert RawFeed.parse_request(named(), @note) == {:ok, ~U[2026-12-27 09:30:00Z]}
    end

    test "of another request, or cut short, is refused" do
      for note <- [String.replace(@note, @request_id, @later_id), ~s({"askedAt":)] do
        assert RawFeed.parse_request(named(), note) == {:error, :invalid_request_note}
      end
    end

    test "names no copy, and the newest is named first" do
      stored = for id <- [@request_id, @later_id], do: @day <> id <> ".asked"
      stored = [@day <> @request_id <> ".json" | stored]

      assert RawFeed.named_copies(stored) == []

      assert Enum.map(RawFeed.named_requests(stored), & &1.request_id) ==
               [@later_id, @request_id]
    end
  end
end
