defmodule Gobusgo.Credits.TransitProviders do
  @moduledoc """
  The transit providers of each region: the agencies whose own feeds are
  read, and the server that hands out the data of several agencies. Each is
  one entry, the one place its name, links, required credit, and
  permissions are stated. Everything here is pure data.

  An entry whose `source_family` is `nil` is listed and read by no source.
  Naming the family and permitting every use is what has a provider
  fetched, as `Gobusgo.Credits` decides.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Credits.Entry
  alias Gobusgo.Credits.Permission
  alias Gobusgo.Region

  # Section 4 has the terms given to everyone who receives the data, section
  # 6 leaves the use free but for malice, crime, and personal information,
  # and section 7 allows naming the agencies as providing it "as is".
  # https://www.soundtransit.org/help-contacts/business-information/open-transit-data-otd/transit-data-terms-use — checked 2026-12-25
  @onebusaway %Entry{
    id: "onebusaway",
    kind: :transit,
    name: "OneBusAway",
    used_for: "Where vehicles are, arrivals, service alerts, routes, stops, and schedules.",
    source_family: :one_bus_away,
    regions: [:puget_sound],
    links: %{
      site:
        "https://www.soundtransit.org/help-contacts/business-information/open-transit-data-otd",
      usage_agreement: %{
        name: "Transit Data Terms of Use",
        url:
          "https://www.soundtransit.org/help-contacts/business-information/open-transit-data-otd/transit-data-terms-use"
      },
      licenses: []
    },
    provision: %{
      agencies: "the transit agencies of the Puget Sound region",
      terms_lead: "under the",
      trail: "of Sound Transit's Open Transit Data program, and served by OneBusAway."
    },
    checked_on: ~D[2026-12-25],
    permissions:
      Permission.every_use(
        {:allowed_by_terms,
         "The terms license using and displaying the data in any way that is neither " <>
           "malicious nor criminal, unchanged and with the most current data available, and " <>
           "have the terms given to everyone who receives it. They allow no agency's mark, " <>
           "and no agency's name in the name of an application."}
      )
  }

  # The license's credit clause has the statement displayed "whenever
  # Fairfax Connector data is used or provided", with a link to the address
  # it prints. The comma the clause sets inside the quotation marks is the
  # clause's own punctuation.
  # https://www.fairfaxcounty.gov/connector/bustracker/data — checked 2026-12-25
  @fairfax_connector %Entry{
    id: "fairfax",
    kind: :transit,
    name: "Fairfax Connector",
    used_for: "The routes, stops, and schedules of Fairfax Connector's buses.",
    source_family: :gtfs,
    regions: [:washington_dc],
    links: %{
      site: "https://www.fairfaxcounty.gov/connector",
      usage_agreement: %{
        name: "Terms and Conditions of License Agreement to Use Transportation Data",
        url: "https://www.fairfaxcounty.gov/connector/bustracker/data"
      },
      licenses: []
    },
    credit: %{
      text: "Visit fairfaxconnector.com for more information",
      url: "http://www.fairfaxconnector.com"
    },
    provision: %{agencies: nil, terms_lead: "under the", trail: "of Fairfax County, Virginia."},
    checked_on: ~D[2026-12-25],
    permissions:
      Permission.every_use(
        {:allowed_by_terms,
         "The county licenses using and providing the data to assist riders of mass transit, " <>
           "to promote its use, and to give transportation information, with the county's " <>
           "statement and a link to its site displayed wherever the data is used or provided."}
      )
  }

  # The developer page answered 404 on 2026-12-25, when the schedule file it
  # offered was still served. Its newest archived copy that could be read, of
  # 2026-01-14, says that "Arlington Transit (ART) makes its schedule and
  # route data freely available", and states no license.
  # https://www.arlingtontransit.com/riding-art/rider-tools/tools-for-developers/ — checked 2026-12-25
  # https://web.archive.org/web/20260114010628/https://www.arlingtontransit.com/riding-art/rider-tools/tools-for-developers/ — checked 2026-12-25
  @arlington_transit %Entry{
    id: "art",
    kind: :transit,
    name: "Arlington Transit",
    used_for: "The routes, stops, and schedules of Arlington Transit's buses.",
    source_family: :gtfs,
    regions: [:washington_dc],
    links: %{site: "https://www.arlingtontransit.com", usage_agreement: nil, licenses: []},
    provision: %{agencies: nil, terms_lead: nil, trail: nil},
    checked_on: ~D[2026-12-25],
    permissions:
      Permission.every_use(
        {:published_openly,
         "The agency's developer page called its schedule and route data freely available, " <>
           "for developers to use in their own applications, and stated no license. The page " <>
           "was gone on 2026-12-25, when the file was still served and the agency was asked " <>
           "to confirm the use."}
      )
  }

  # The guide's legal section allows personal, non-commercial use and has
  # reproducing and redistributing wait for written permission, which VRE
  # was asked for on 2026-12-25 and has not given. The owner decided on that
  # day to use the data until VRE answers; a refusal is the state
  # `{:refused, date}` for every use, which ends the use. vre.org refuses
  # automated requests, so the text read is a copy saved on 2026-12-25, and
  # the guide's address is the one a web search lists.
  # https://vre.org/assets/1/6/VRE_Mobile_Developer_2024.pdf — checked 2026-12-25
  @virginia_railway_express %Entry{
    id: "vre",
    kind: :transit,
    name: "Virginia Railway Express",
    used_for: "The routes, stops, and schedules of Virginia Railway Express's trains.",
    source_family: :gtfs,
    regions: [:washington_dc],
    links: %{
      site: "https://www.vre.org",
      usage_agreement: %{
        name: "VRE Mobile Developer's Guide",
        url: "https://vre.org/assets/1/6/VRE_Mobile_Developer_2024.pdf"
      },
      licenses: []
    },
    provision: %{
      agencies: nil,
      terms_lead: "whose terms of use are in the",
      trail: "it publishes."
    },
    checked_on: ~D[2026-12-25],
    permissions: Permission.every_use({:used_while_requested, ~D[2026-12-25]})
  }

  # Section 7 licenses redistribution within the application, which section 2
  # says is no application programming interface, and section 8(b) has one
  # wait for written authorization. The terms were last revised on
  # 2019-11-19.
  # https://developer.wmata.com/license — checked 2026-12-25
  @wmata_links %{
    site: "https://www.wmata.com",
    usage_agreement: %{
      name: "WMATA Transit Data Terms of Use",
      url: "https://developer.wmata.com/license"
    },
    licenses: []
  }
  @wmata_provision %{
    agencies: nil,
    terms_lead: "under the",
    trail: "of the Washington Metropolitan Area Transit Authority."
  }
  @wmata_permissions %{
    pages:
      {:allowed_by_terms,
       "The terms license using, reproducing, and redistributing the data within the " <>
         "application, until WMATA ends them, when all of it is deleted. They allow no " <>
         "WMATA mark, and no text that suggests WMATA's endorsement or that the data is " <>
         "accurate, complete, or timely."},
    published_files: {:requested, ~D[2026-12-25]},
    interfaces: {:requested, ~D[2026-12-18]}
  }

  @metrorail %Entry{
    id: "metrorail",
    kind: :transit,
    name: "Metrorail",
    used_for: "The routes, stops, and schedules of Metrorail's trains.",
    regions: [:washington_dc],
    links: @wmata_links,
    provision: @wmata_provision,
    checked_on: ~D[2026-12-25],
    permissions: @wmata_permissions
  }

  @metrobus %Entry{
    id: "metrobus",
    kind: :transit,
    name: "Metrobus",
    used_for: "The routes, stops, and schedules of Metrobus's buses.",
    regions: [:washington_dc],
    links: @wmata_links,
    provision: @wmata_provision,
    checked_on: ~D[2026-12-25],
    permissions: @wmata_permissions
  }

  @puget_sound [@onebusaway]
  @washington_dc [
    @fairfax_connector,
    @arlington_transit,
    @virginia_railway_express,
    @metrorail,
    @metrobus
  ]
  @entries @puget_sound ++ @washington_dc

  @doc "Every entry, region by region, in display order."
  @spec all() :: [Entry.t(), ...]
  def all, do: @entries

  @doc "The entries of the region named `region_name`, in display order."
  @spec for_region(Region.name()) :: [Entry.t()]
  def for_region(:puget_sound), do: @puget_sound
  def for_region(:washington_dc), do: @washington_dc

  @doc "The entry with the identifier `id`, which must be that of one of `all/0`."
  @spec entry(String.t()) :: Entry.t()
  def entry(id) when is_binary(id) do
    entry = Enum.find(@entries, &(&1.id == id))
    Assert.condition(entry, "no transit provider has the identifier #{id}")
    entry
  end
end
