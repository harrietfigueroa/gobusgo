defmodule Gobusgo.Gtfs.FeedsTest do
  # Verifies the feed table against the provider list and its own shape. No
  # address is asked for anything.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Gtfs.Feeds

  test "holds the three feeds that need no key" do
    assert Enum.map(Feeds.all(), & &1.id) == ["fairfax", "art", "vre"]
  end

  for feed <- Feeds.all() do
    @feed feed

    test "#{feed.id} names a listed provider" do
      assert @feed.id in Enum.map(TransitProviders.all(), & &1.id)
    end

    test "#{feed.id} is asked for over HTTPS at a host a redirect may reach" do
      uri = URI.parse(@feed.url)

      assert uri.scheme == "https"
      assert uri.host in @feed.redirect_hosts
    end

    test "feed/1 returns #{feed.id}" do
      assert Feeds.feed(@feed.id) == @feed
    end
  end

  test "feed/1 raises for an identifier no feed has" do
    assert_raise AssertionError, ~r/metrorail/, fn -> Feeds.feed("metrorail") end
  end
end
