defmodule Gobusgo.Gtfs.IdentifiersTest do
  # Verifies the identifiers the records of a feed are published under, and
  # that each feed's agency is the provider the credits name.
  use ExUnit.Case, async: true

  alias Gobusgo.Assert.AssertionError
  alias Gobusgo.Credits.TransitProviders
  alias Gobusgo.Gtfs.Feeds
  alias Gobusgo.Gtfs.Identifiers

  test "an identifier has its feed's before it" do
    assert Identifiers.scoped("art", "41") == "art_41"
  end

  test "two feeds that share an identifier publish two" do
    refute Identifiers.scoped("art", "101") == Identifiers.scoped("fairfax", "101")
  end

  test "an identifier keeps its spaces, its case, and its underscores" do
    assert Identifiers.scoped("vre", "301-S Schedule_a ") == "vre_301-S Schedule_a "
  end

  for %{id: feed_id} <- Feeds.all() do
    test "#{feed_id} has the identifiers it scopes and no other feed's" do
      assert Identifiers.scoped?(unquote(feed_id), Identifiers.scoped(unquote(feed_id), "41"))
      refute Identifiers.scoped?(unquote(feed_id), "#{unquote(feed_id)}x_41")
    end

    test "the agency of #{feed_id} has its provider's identifier" do
      assert Identifiers.agency_id(unquote(feed_id)) ==
               TransitProviders.entry(unquote(feed_id)).id
    end
  end

  for {name, feed_id} <- [{"an underscore", "a_b"}, {"a comma", "a,b"}, {"nothing", ""}] do
    test "a feed identifier of #{name} raises" do
      assert_raise AssertionError, fn -> Identifiers.agency_id(unquote(feed_id)) end
      assert_raise AssertionError, fn -> Identifiers.scoped(unquote(feed_id), "41") end
    end
  end
end
