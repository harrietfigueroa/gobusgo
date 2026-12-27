defmodule Gobusgo.Gtfs.Feeds do
  @moduledoc """
  How each static GTFS feed is read. Everything here is pure data.

  A feed's `id` is the identifier of the provider whose data it is, in
  `Gobusgo.Credits.TransitProviders`, and it says nothing of whether the
  feed is fetched, which is the provider's entry to decide. `url` is where
  the feed is asked for, `redirect_hosts` the hosts a redirect from there
  may lead to, over HTTPS alone, and `format` what is served.
  """

  alias Gobusgo.Assert

  @typedoc "`:schedule_zip` is one zip archive of the feed's text files."
  @type format :: :schedule_zip

  @type feed :: %{
          id: String.t(),
          url: String.t(),
          redirect_hosts: [String.t(), ...],
          format: format()
        }

  # The county's data page gives the file once its terms are agreed to, and
  # the MobilityData catalog lists the address. It answers 307 with an
  # address on the same host.
  # https://www.fairfaxcounty.gov/connector/bustracker/data — checked 2026-12-25
  # https://mobilitydatabase.org/feeds/gtfs/mdb-483 — checked 2026-12-27
  @fairfax %{
    id: "fairfax",
    url:
      "https://www.fairfaxcounty.gov/connector/sites/connector/files/Assets/connector_gtfs.zip",
    redirect_hosts: ["www.fairfaxcounty.gov"],
    format: :schedule_zip
  }

  # The MobilityData catalog lists the address, and the agency's developer
  # page answers 404.
  # https://mobilitydatabase.org/feeds/gtfs/mdb-485 — checked 2026-12-27
  @art %{
    id: "art",
    url: "https://www.arlingtontransit.com/shared/content/gtfs/art/google_transit.zip",
    redirect_hosts: ["www.arlingtontransit.com"],
    format: :schedule_zip
  }

  # The address section 2 of the developer's guide gives.
  # https://vre.org/assets/1/6/VRE_Mobile_Developer_2024.pdf — checked 2026-12-25
  @vre %{
    id: "vre",
    url: "https://gtfs.vre.org/containercdngtfsupload/google_transit.zip",
    redirect_hosts: ["gtfs.vre.org"],
    format: :schedule_zip
  }

  @feeds [@fairfax, @art, @vre]

  @doc "Every feed."
  @spec all() :: [feed(), ...]
  def all, do: @feeds

  @doc "The feed with the identifier `id`, which must be that of one of `all/0`."
  @spec feed(String.t()) :: feed()
  def feed(id) when is_binary(id) do
    feed = Enum.find(@feeds, &(&1.id == id))
    Assert.condition(feed, "no GTFS feed has the identifier #{id}")
    feed
  end
end
