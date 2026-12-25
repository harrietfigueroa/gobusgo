defmodule Gobusgo.Credits.Providers do
  @moduledoc """
  The providers every region shares: the data that comes from no transit
  agency, and the software a page ships to the browser. Each is one entry,
  the one place its name, links, credit, disclaimers, and permissions are
  stated. Everything here is pure data.

  An entry's `source_family` says which regions read it: Lime's vehicles and
  the counties' addresses only where the region runs their family, and the
  rest everywhere.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Credits.Entry
  alias Gobusgo.Credits.Permission
  alias Gobusgo.Region

  # https://opendatacommons.org/licenses/odbl/1-0/ — checked 2026-12-25
  @open_database_license %{
    name: "Open Database License 1.0",
    identifier: "ODbL-1.0",
    url: "https://opendatacommons.org/licenses/odbl/1-0/",
    covers: nil
  }

  # The page asks that OpenStreetMap be credited with its attribution notice
  # and that the data be shown to be under the ODbL, which a link to the page
  # does.
  # https://www.openstreetmap.org/copyright — checked 2026-12-25
  @openstreetmap_copyright_url "https://www.openstreetmap.org/copyright"

  @openstreetmap %Entry{
    id: "openstreetmap",
    kind: :data,
    name: "OpenStreetMap",
    used_for:
      "The map's streets and places, the places and street intersections the search " <>
        "finds, and the streets and paths a journey's walks are drawn along.",
    links: %{
      site: "https://www.openstreetmap.org",
      usage_agreement: %{name: "OpenStreetMap copyright", url: @openstreetmap_copyright_url},
      licenses: [@open_database_license]
    },
    credit: %{text: "© OpenStreetMap contributors", url: @openstreetmap_copyright_url},
    checked_on: ~D[2026-12-25],
    permissions:
      Permission.every_use(
        {:allowed_by_terms,
         "The Open Database License 1.0 allows copying, distributing, and adapting the data " <>
           "with credit, and a database made from it is offered under the same license."}
      )
  }

  # The basemap is distributed as an ODbL Produced Work, for which Protomaps
  # requires OpenStreetMap's credit and none of its own.
  # https://docs.protomaps.com/basemaps/downloads — checked 2026-12-25
  @protomaps %Entry{
    id: "protomaps",
    kind: :data,
    name: "Protomaps",
    used_for: "The build of OpenStreetMap's data the map is drawn from.",
    links: %{
      site: "https://protomaps.com",
      usage_agreement: nil,
      licenses: [@open_database_license]
    },
    checked_on: ~D[2026-12-25],
    permissions:
      Permission.every_use(
        {:allowed_by_terms,
         "The basemap is distributed as a Produced Work under the Open Database License 1.0, " <>
           "with OpenStreetMap credited wherever it is shown."}
      )
  }

  # King County permits copying, distributing, and using the information,
  # permits no sale of it without a written agreement, and provides it as is
  # and states no attribution requirement.
  # https://kingcounty.gov/en/dept/kcit/data-information-services/gis-center/about/terms-conditions-copyrights — checked 2026-12-25
  @king_county %Entry{
    id: "king",
    kind: :data,
    name: "King County",
    used_for: "The street addresses the search finds in King County.",
    source_family: :county_addresses,
    dataset: "Addresses in King County",
    links: %{
      site: "https://kingcounty.gov",
      usage_agreement: %{
        name: "King County GIS Center terms and conditions",
        url:
          "https://kingcounty.gov/en/dept/kcit/data-information-services/gis-center/about/terms-conditions-copyrights"
      },
      licenses: []
    },
    summary:
      "King County provides the layer as is, with no warranty. It allows copying, " <>
        "distributing, and using it, and allows no sale of it without a written agreement.",
    checked_on: ~D[2026-12-25],
    permissions:
      Permission.every_use(
        {:allowed_by_terms,
         "The county permits copying, distributing, and using the information, and no sale of " <>
           "it without a written agreement."}
      )
  }

  # Pierce County's GIS Data Terms of Use (29 May 2026) require a user who
  # shows the data in a way that reveals the county as its source to tell
  # the user the county does not warrant the data and makes each of its
  # disclaimers, which the summary says, and bar the county's logo and text
  # that suggests a product of the county. Each disclaimer is a section of
  # the terms that disclaims, under its heading and in its own words; the
  # section on acting as the county ends before its sentence on the logo,
  # which binds the application and disclaims nothing.
  # https://matterhorn.piercecountywa.gov/Disclaimer/PierceCountyGISDataTermsofUse.pdf — checked 2026-12-25
  @pierce_county %Entry{
    id: "pierce",
    kind: :data,
    name: "Pierce County",
    used_for: "The street addresses the search finds in Pierce County.",
    source_family: :county_addresses,
    dataset: "Address_Points",
    links: %{
      site: "https://www.piercecountywa.gov",
      usage_agreement: %{
        name: "Pierce County GIS Data Terms of Use",
        url: "https://matterhorn.piercecountywa.gov/Disclaimer/PierceCountyGISDataTermsofUse.pdf"
      },
      licenses: []
    },
    summary:
      "Pierce County provides the layer as is and with all faults. Pierce County does " <>
        "not warrant the Data in any way and makes each of the disclaimers set forth in " <>
        "its terms of use, which follow. The county may require that its data stop being used.",
    disclaimers: [
      %{
        title: "Data warranty disclaimer",
        text:
          "All Pierce County GIS data is expressly provided “AS IS” and “WITH ALL FAULTS”. " <>
            "The County makes no warranty of any kind, express or implied, concerning this " <>
            "information, including but not limited to any warranties of merchantability or " <>
            "fitness for any particular purpose. Pierce County assumes no responsibility or " <>
            "legal liability concerning the Data’s accuracy, reliability, completeness, " <>
            "timeliness, or usefulness. The Data is not intended to constitute advice nor is " <>
            "it to be used as a substitute for specific advice from a professional. Users " <>
            "should not act (or refrain from acting) based upon information in the Data " <>
            "without independently verifying the information and obtaining any necessary " <>
            "professional advice. Users are solely responsible for ensuring the accuracy, " <>
            "currency and other qualities of any products derived from or in connection " <>
            "with Pierce County’s Data. The Data is collected from various sources and may " <>
            "be modified over time without notice to improve spatial and attribute " <>
            "accuracy. The County disclaims responsibility for the spatial accuracy and " <>
            "attribution of GIS features and makes no warranty concerning same."
      },
      %{
        title: "Liability disclaimer",
        text:
          "Pierce County disclaims any responsibility or legal liability to users for " <>
            "damages of any kind, including lost profits, lost savings or any other " <>
            "incidental or consequential damages relating to the providing of the Data or " <>
            "the use of it. Pierce County expressly disclaims any responsibility to defend " <>
            "or indemnify users against claims of others based on users’ copying, " <>
            "distribution, or other use of any of the Data. Users assume the risk of using " <>
            "this Data and shall have no remedy at law or equity against Pierce County in " <>
            "case the Data provided is inaccurate, incomplete or otherwise defective in any " <>
            "way."
      },
      %{
        title: "No authority to act as County",
        text:
          "Users are not authorized by Pierce County to combine this Data with other data " <>
            "with the intent or effect of representing a County business function, such as, " <>
            "but not limited to, matters relating to land development, permitting, or flood " <>
            "hazard evaluation. When using this Data, a user has no authority to represent " <>
            "its products or services as though user were a County agent or office."
      },
      %{
        title: "Termination of data availability",
        text:
          "Pierce County reserves the right to modify the Data in any way or discontinue " <>
            "providing any or all Data at any time without notice, and is not liable for any " <>
            "modification, suspension, or discontinuation of access to the Data. " <>
            "Additionally, Pierce County may require the termination of all display, " <>
            "distribution, or other use of any or all Data for any reason including, without " <>
            "limitation, the violation of any provision of these Terms of Use."
      }
    ],
    checked_on: ~D[2026-12-25],
    permissions:
      Permission.every_use(
        {:allowed_by_terms,
         "The terms allow use and transfer where whoever receives the data with the county " <>
           "named as its source is told the county does not warrant it and makes each of its " <>
           "disclaimers. They allow neither the county's logo nor text that suggests a " <>
           "product of the county, and the county may require any use to end."}
      )
  }

  # Snohomish County's license text for the layer is a disclaimer, carried
  # in its own words, and grants nothing. The item is the layer's page on the
  # county's open data portal, which states it.
  # https://www.arcgis.com/home/item.html?id=3c07edee19f142d2926dc1f7e4efc474 — checked 2026-12-25
  @snohomish_county %Entry{
    id: "snohomish",
    kind: :data,
    name: "Snohomish County",
    used_for: "The street addresses the search finds in Snohomish County.",
    source_family: :county_addresses,
    dataset: "Building Address Points",
    links: %{
      site: "https://snohomishcountywa.gov",
      usage_agreement: %{
        name: "Building Address Points item license",
        url: "https://www.arcgis.com/home/item.html?id=3c07edee19f142d2926dc1f7e4efc474"
      },
      licenses: []
    },
    summary:
      "Snohomish County provides the layer with no warranty, and Washington law " <>
        "bars commercial use of lists of individuals in it.",
    disclaimers: [
      %{
        title: "Disclaimer",
        text:
          "All maps, data, and information set forth herein (“Data”), are for illustrative " <>
            "purposes only and are not to be considered an official citation to, or " <>
            "representation of, the Snohomish County Code. Amendments and updates to the " <>
            "Data, together with other applicable County Code provisions, may apply which " <>
            "are not depicted herein. Snohomish County makes no representation or warranty " <>
            "concerning the content, accuracy, currency, completeness or quality of the " <>
            "Data contained herein and expressly disclaims any warranty of merchantability " <>
            "or fitness for any particular purpose. All persons accessing or otherwise " <>
            "using this Data assume all responsibility for use thereof and agree to hold " <>
            "Snohomish County harmless from and against any damages, loss, claim or " <>
            "liability arising out of any error, defect or omission contained within said " <>
            "Data. Washington State Law, Ch. 42.56 RCW, prohibits state and local agencies " <>
            "from providing access to lists of individuals intended for use for commercial " <>
            "purposes and, thus, no commercial use may be made of any Data comprising " <>
            "lists of individuals contained herein."
      }
    ],
    checked_on: ~D[2026-12-25],
    permissions:
      Permission.every_use(
        {:published_openly,
         "The county publishes the layer on its open data portal under a disclaimer that " <>
           "grants no license. It bars commercial use of lists of individuals, and has a " <>
           "user hold the county harmless."}
      )
  }

  # The usage agreement is the `license_url` of the `system_information` of
  # Lime's 3.0 feed, its newest; the 2.2 and 1.0 feeds name
  # https://www.li.me/gbfs-terms.
  # https://data.lime.bike/api/partners/v3/gbfs/seattle/system_information.json — checked 2026-12-25
  # li.me refuses automated requests, so `checked_on` is the day a person
  # read the terms and settled the use they are held to (GOB-253). The site
  # is the one the GBFS catalog gives.
  # https://github.com/MobilityData/gbfs/blob/master/systems.csv — checked 2026-12-25
  @lime %Entry{
    id: "lime",
    kind: :data,
    name: "Lime",
    used_for:
      "Where shared scooters and bikes are, what kind each is, and how far each can still go.",
    source_family: :lime_seattle,
    links: %{
      site: "https://www.li.me",
      usage_agreement: %{
        name: "Public GBFS Terms",
        url: "https://www.li.me/legal/public-gbfs-terms"
      },
      licenses: []
    },
    checked_on: ~D[2026-11-08],
    permissions: %{
      pages:
        {:allowed_by_terms,
         "The use settled on 2026-11-08 is public display with attribution in a free, " <>
           "non-commercial app, with responses kept for at most 10 minutes. Any other use " <>
           "needs the terms read again first."},
      published_files:
        {:allowed_by_terms,
         "The files hold what the pages of the settled use display, and none is kept for " <>
           "more than 10 minutes."},
      interfaces: :not_requested
    }
  }

  @bsd_name "BSD-3-Clause"
  @bsd_basis "The BSD 3-Clause License permits redistribution that keeps its notice."
  @mit_name "MIT"
  @mit_basis "The MIT License permits redistribution that keeps its notice."

  # Each license is the text in the project's own repository, and each was
  # read there on the entry's `checked_on`.
  @software [
    %Entry{
      id: "maplibre-gl-js",
      kind: :software,
      name: "MapLibre GL JS",
      used_for: "Draws the map.",
      links: %{
        site: "https://maplibre.org/projects/gl-js/",
        usage_agreement: nil,
        licenses: [
          %{
            name: @bsd_name,
            identifier: @bsd_name,
            url: "https://github.com/maplibre/maplibre-gl-js/blob/main/LICENSE.txt",
            covers: nil
          }
        ]
      },
      checked_on: ~D[2026-12-25],
      permissions: Permission.every_use({:allowed_by_terms, @bsd_basis}),
      lock_names: ["maplibre-gl"]
    },
    %Entry{
      id: "pmtiles",
      kind: :software,
      name: "PMTiles",
      used_for: "Reads the map's tiles out of one file.",
      links: %{
        site: "https://docs.protomaps.com/pmtiles/",
        usage_agreement: nil,
        licenses: [
          %{
            name: @bsd_name,
            identifier: @bsd_name,
            url: "https://github.com/protomaps/PMTiles/blob/main/LICENSE",
            covers: nil
          }
        ]
      },
      checked_on: ~D[2026-12-25],
      permissions: Permission.every_use({:allowed_by_terms, @bsd_basis}),
      lock_names: ["pmtiles"]
    },
    %Entry{
      id: "protomaps-basemap-styles",
      kind: :software,
      name: "Protomaps basemap styles",
      used_for: "The colors and layers the map is drawn in.",
      links: %{
        site: "https://github.com/protomaps/basemaps",
        usage_agreement: nil,
        licenses: [
          %{
            name: @bsd_name,
            identifier: @bsd_name,
            url: "https://github.com/protomaps/basemaps/blob/main/LICENSE.md",
            covers: nil
          }
        ]
      },
      checked_on: ~D[2026-12-25],
      permissions: Permission.every_use({:allowed_by_terms, @bsd_basis}),
      lock_names: ["@protomaps/basemaps"]
    },
    %Entry{
      id: "fflate",
      kind: :software,
      name: "fflate",
      used_for: "Expands compressed map tiles.",
      links: %{
        site: "https://101arrowz.github.io/fflate/",
        usage_agreement: nil,
        licenses: [
          %{
            name: @mit_name,
            identifier: @mit_name,
            url: "https://github.com/101arrowz/fflate/blob/master/LICENSE",
            covers: nil
          }
        ]
      },
      checked_on: ~D[2026-12-25],
      permissions: Permission.every_use({:allowed_by_terms, @mit_basis}),
      lock_names: ["fflate"]
    },
    # The icons are derived from the MIT-licensed icons of tangrams.
    # https://github.com/protomaps/basemaps-assets/blob/main/README.md — checked 2026-12-25
    %Entry{
      id: "basemaps-assets",
      kind: :software,
      name: "Noto Sans fonts and Protomaps map icons",
      used_for: "The lettering and the icons on the map.",
      links: %{
        site: "https://github.com/protomaps/basemaps-assets",
        usage_agreement: nil,
        licenses: [
          %{
            name: "SIL Open Font License 1.1",
            identifier: "OFL-1.1",
            url: "https://github.com/protomaps/basemaps-assets/blob/main/fonts/OFL.txt",
            covers: "the fonts"
          },
          %{
            name: @mit_name,
            identifier: @mit_name,
            url: "https://github.com/tangrams/icons/blob/master/LICENSE.md",
            covers: "the icons"
          }
        ]
      },
      checked_on: ~D[2026-12-25],
      permissions:
        Permission.every_use(
          {:allowed_by_terms,
           "The SIL Open Font License 1.1 and the MIT License permit redistribution that keeps " <>
             "their notices, and the first allows no sale of the fonts by themselves."}
        ),
      lock_names: ["basemaps-assets"]
    },
    %Entry{
      id: "phoenix",
      kind: :software,
      name: "Phoenix and Phoenix LiveView",
      used_for: "Keep the page in step with the server.",
      links: %{
        site: "https://www.phoenixframework.org",
        usage_agreement: nil,
        licenses: [
          %{
            name: @mit_name,
            identifier: @mit_name,
            url: "https://github.com/phoenixframework/phoenix/blob/main/LICENSE.md",
            covers: "Phoenix"
          },
          %{
            name: @mit_name,
            identifier: @mit_name,
            url: "https://github.com/phoenixframework/phoenix_live_view/blob/main/LICENSE.md",
            covers: "Phoenix LiveView"
          }
        ]
      },
      checked_on: ~D[2026-12-25],
      permissions: Permission.every_use({:allowed_by_terms, @mit_basis})
    }
  ]

  @data [@openstreetmap, @protomaps, @king_county, @pierce_county, @snohomish_county, @lime]
  @entries @data ++ @software

  @doc "Every entry, in display order within its kind."
  @spec all() :: [Entry.t(), ...]
  def all, do: @entries

  @doc "The entries of `kind`, in display order."
  @spec of_kind(Entry.kind()) :: [Entry.t()]
  def of_kind(kind) when is_atom(kind), do: Enum.filter(@entries, &(&1.kind == kind))

  @doc "The entries only a region that runs `source_family` reads, in display order."
  @spec of_source_family(Region.source_family()) :: [Entry.t()]
  def of_source_family(source_family) when is_atom(source_family) and not is_nil(source_family),
    do: Enum.filter(@entries, &(&1.source_family == source_family))

  @doc "The entry with the identifier `id`, which must be that of one of `all/0`."
  @spec entry(String.t()) :: Entry.t()
  def entry(id) when is_binary(id) do
    entry = Enum.find(@entries, &(&1.id == id))
    Assert.condition(entry, "no provider has the identifier #{id}")
    entry
  end
end
