defmodule Gobusgo.Gtfs.Identifiers do
  @separator "_"

  @moduledoc """
  The identifiers a feed's records are published under. Everything here is
  pure.

  GTFS makes an identifier unique within its feed alone, so a published one
  has the feed's identifier and `#{@separator}` before the one in the feed, in every
  dataset. A feed identifier holds no `#{@separator}`, so the identifiers of two feeds
  never meet, whatever each feed's hold.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Transit.Identifier

  @doc """
  The identifier of the one agency of the feed `feed_id`: the feed's own,
  which is that of the agency's provider.
  """
  @spec agency_id(String.t()) :: String.t()
  def agency_id(feed_id) do
    Identifier.assert_filterable(feed_id, "feed identifier")

    Assert.condition(
      not String.contains?(feed_id, @separator),
      "feed identifier holds #{@separator}, got: #{feed_id}"
    )

    feed_id
  end

  @doc "The identifier of the route, stop, or trip that the feed `feed_id` calls `id`."
  @spec scoped(String.t(), String.t()) :: String.t()
  def scoped(feed_id, id) when is_binary(id) do
    Assert.condition(id != "", "an identifier of #{feed_id} is empty")
    agency_id(feed_id) <> @separator <> id
  end

  @doc "Whether `id` is an identifier that `scoped/2` gives for the feed `feed_id`."
  @spec scoped?(String.t(), String.t()) :: boolean()
  def scoped?(feed_id, id) when is_binary(id) do
    String.starts_with?(id, agency_id(feed_id) <> @separator)
  end
end
