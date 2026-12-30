defmodule GobusgoWeb.AppInfo do
  @ms_per_second 1_000
  @ms_per_minute 60_000
  @minutes_per_hour 60
  @hours_per_day 24
  @seconds_per_day 86_400

  @moduledoc """
  What the info panel of a map page says about the application: what it is,
  that it is independent of the agencies, how it uses OneBusAway data,
  how it uses the rider's location,
  how it keeps favorite stops,
  how it keeps the theme,
  what works offline and what needs a connection,
  how it uses shared scooter and bike data,
  what donations fund,
  what it records of a page connection, what it keeps of a high score,
  what its session cookie holds,
  the terms that data is provided under, and
  the licenses of the application and of the files it makes from map data.
  Everything here is pure, so the cadences a text states are the ones it is
  given and a test reads every text. The names, links, credits, and
  disclaimers of the providers every region shares are those of
  `Gobusgo.Credits.Providers`, and those of the transit providers are of
  `Gobusgo.Credits.TransitProviders`.

  A text that names the region, or names a source the region may not run,
  takes the region it is for: it names the region by its display name,
  credits each provider the region serves, as `Gobusgo.Credits` decides,
  names OneBusAway and Sound Transit only where the region's source
  families hold `:one_bus_away`, and lists the shared scooters and bikes
  among what needs a connection only where they hold `:lime_seattle`.

  The panel shows each setting and each fact as a message, a headline and
  a short caption, and holds the full sentences of a topic behind a
  disclosure.

  `data_use/1` states a vehicle interval in whole seconds and a route period
  in whole hours, a period of #{@hours_per_day} hours as once a day. It
  states each arrival refresh age in whole minutes where it is a whole count
  of them, and in whole seconds otherwise.
  """

  alias Gobusgo.Assert
  alias Gobusgo.Credits
  alias Gobusgo.Credits.Entry
  alias Gobusgo.Credits.Providers
  alias Gobusgo.Places.License
  alias Gobusgo.Region

  @type cadences :: %{
          vehicle_interval_ms: pos_integer(),
          route_period_minutes: pos_integer(),
          arrival_refresh_age_ms_min: pos_integer(),
          arrival_refresh_age_ms_max: pos_integer()
        }

  @type terms :: %{name: String.t(), url: String.t()}

  @type address_source :: %{
          id: String.t(),
          operator: String.t(),
          layer: String.t(),
          terms: terms(),
          summary: String.t(),
          disclaimers: [Entry.disclaimer()]
        }

  @typedoc """
  The credit of one transit provider: the sentence that credits it, which is
  `lead`, the name of `terms` as a link to them, and `trail`, or `lead` alone
  for a provider that publishes no terms; `required_credit`, the statement
  its terms have displayed with the address it links, or `nil`; and
  `unanswered`, the sentence that says the provider has still to answer
  whether its data may be passed on, or `nil` for one that permits it.
  """
  @type transit_credit :: %{
          id: String.t(),
          name: String.t(),
          lead: String.t(),
          terms: terms() | nil,
          trail: String.t() | nil,
          required_credit: %{text: String.t(), url: String.t()} | nil,
          unanswered: String.t() | nil
        }

  @type intersection_source :: %{
          credit: String.t(),
          license: terms(),
          path: String.t(),
          summary: String.t()
        }

  @type recorded_field :: %{field: String.t(), text: String.t()}

  @type app_license :: %{name: String.t(), copyright: String.t()}

  @type message :: %{headline: String.t(), caption: String.t()}

  @type places_license :: %{
          name: String.t(),
          license: String.t(),
          links: [%{text: String.t(), url: String.t()}]
        }

  @about_caption "Where each vehicle is, the routes it runs on, and the stops it serves"

  @summaries %{
    theme: %{
      headline: "Theme",
      caption: "Match system follows your device's light or dark setting"
    },
    offline: %{
      headline: "Offline",
      caption:
        "Favorites stay, and with Save for offline use on, the map, schedules, and trip planning keep working"
    },
    show_direction: %{
      headline: "Show my direction",
      caption: "Your location dot points the way you face or travel"
    },
    disclaimer: %{
      headline: "An independent project",
      caption: "Check with your agency before you rely on a position or a time."
    },
    donation: %{
      headline: "Free and independent",
      caption: "Donations pay for its server and storage, and buy no feature or priority"
    },
    location: %{
      headline: "Your location stays in your browser",
      caption: "Gobusgo's server never receives it"
    },
    favorite_stop: %{
      headline: "Favorites stay in your browser",
      caption: "The server learns a stop only to fetch its arrivals"
    }
  }

  @credits_headline "Data from the region's transit agencies"

  @disclaimer_lead "Gobusgo is an independent project. It is not endorsed by, affiliated " <>
                     "with, or run by any of the transit agencies whose data it shows"

  @disclaimer_trail "Check with your agency before you rely on a position or a time."

  @intersection_path "/intersections/"

  # The intersection files are a derivative database of OpenStreetMap, which
  # the ODbL requires to be offered under the same license, with credit.
  # https://opendatacommons.org/licenses/odbl/1-0/ — checked 2026-12-25
  @intersection_summary "The street intersections the search finds, and the streets and paths " <>
                          "a journey's walks are drawn along, are made from the roads and " <>
                          "paths of OpenStreetMap. The files that hold them are a derivative " <>
                          "database, offered to anyone under the same license."

  @recorded [
    %{field: "connectedAt", text: "When the page connected."},
    %{field: "durationMs", text: "How long the page stayed connected."},
    %{
      field: "page",
      text: "Which page it was, or mcp for a request to the endpoint AI assistants read from."
    },
    %{field: "reconnect", text: "Whether it was a page already open that connected again."},
    %{field: "filter", text: "The agencies and routes of the filter the page showed last."},
    %{
      field: "filterValueOmittedCount",
      text: "How many values of a long filter were left out of the record."
    },
    %{
      field: "deviceClass",
      text: "Whether the device is a phone, a tablet, a desktop computer, or a crawler."
    },
    %{field: "browserFamily", text: "The family of the browser, such as Firefox or Safari."},
    %{field: "viewportWidthBucket", text: "Which of five ranges the window's width falls in."},
    %{field: "language", text: "The browser's language, without the region."},
    %{field: "referrerHost", text: "The site that linked here, without the page on it."}
  ]

  @recorded_never "A record holds no IP address, no cookie, no identifier of you or your " <>
                    "device, and not the text your browser identifies itself with. Records " <>
                    "of different visits cannot be told to be from the same visitor."

  @recorded_scores "If you add your initials to a high score, Gobusgo's server keeps the " <>
                     "three letters, the score, the date, a random number, and an order " <>
                     "number. It keeps them with no end date, for as long as the score is " <>
                     "in the top ten, and deletes them when it drops out. The two numbers " <>
                     "say nothing about you. Everyone can see the letters and the score."

  # The data terms forbid an agency's name or mark in the name of an
  # application or business, so the donation texts name Gobusgo alone.
  # https://www.soundtransit.org/help-contacts/business-information/open-transit-data-otd/transit-data-terms-use — checked 2026-10-06
  @donation "Gobusgo is free to use and independent. Donations go toward the cost of " <>
              "running it: its server and the storage of the data it reads. A donation " <>
              "buys no feature, no data, and no priority: every rider sees the same map."

  @donation_label "Support gobusgo on Ko-fi"

  @location "The location button shows where you are on the map and keeps the map on you " <>
              "as you move, until you move the map yourself. Your browser asks you first, " <>
              "and your position never leaves your browser: Gobusgo's server does not " <>
              "receive it. The browser remembers only whether you left the button on, so " <>
              "the map follows you again on your next visit. With Show my direction on, " <>
              "the dot also points the way you face or travel, from your device's compass " <>
              "or your movement. That never leaves your browser either."

  @show_direction "With this on, the dot of your location points the way you face or travel. " <>
                    "Safari on an iPhone asks for access to motion the first time you turn on " <>
                    "the location button or this setting, and a refusal is not asked again."

  @favorite_stop "Your browser remembers your favorite stops. While a page is open, " <>
                   "Gobusgo's server learns each stop only to fetch its arrivals, as for " <>
                   "any stop you open, and no usage record holds them."

  @offline_use_headline "Save for offline use"

  @offline_use_refresh "It saves them after the page has loaded and updates them while you " <>
                         "are online, and turning this off removes them."

  @megabyte_bytes 1_000_000

  @back_online "They come back when you're online."

  @needs_connection %{
    arrivals: %{headline: "Live arrivals need a connection", caption: @back_online},
    alerts: %{headline: "Service alerts need a connection", caption: @back_online},
    suggestions: %{headline: "Suggestions need a connection", caption: @back_online},
    high_scores: %{headline: "High scores need a connection", caption: @back_online},
    shared_vehicles: %{headline: "Scooters and bikes need a connection", caption: @back_online}
  }

  # The parts of the page that need a connection, in the order the offline
  # section lists them.
  @needs_connection_order [:arrivals, :alerts, :suggestions, :high_scores, :shared_vehicles]

  @offline_works [
    "With Save for offline use on, the map keeps its route lines and stops, and shows the " <>
      "vehicles where the saved schedules place them, in gray, with delays, cancellations, " <>
      "and detours unknown. A stop's arrivals are its scheduled times.",
    "With Save for offline use on, the map draws its streets and places from the saved " <>
      "map where the page offers one, and otherwise the route lines and stops stand on an " <>
      "empty background. With it off, nothing is saved for the map to draw.",
    "Your browser keeps your favorite stops, your filter, and your settings. The filter " <>
      "stays as it is until you are back online.",
    "With Save for offline use on, you can still plan a trip and center the map on a " <>
      "favorite stop from the saved schedules, and a trip's routes are shown on the map."
  ]

  @theme "Your browser remembers the theme you choose, and Match system follows the light " <>
           "or dark setting of your device while the page is open. Gobusgo's server never " <>
           "learns it."

  # Safari has no install prompt, so its offers say where its own menu adds
  # the page.
  @install_offers [
    %{
      kind: "prompt",
      caption: "Open it from your home screen or your apps, in a window of its own"
    },
    %{kind: "appleHomeScreen", caption: "Tap Share, then Add to Home Screen"},
    %{kind: "appleDock", caption: "In Safari, choose File › Add to Dock"}
  ]

  @app_license %{name: "MIT License", copyright: "Copyright (c) 2026 Harriet Waters"}

  @doc "What the application is for `region`, as a headline and a caption."
  @spec about(Region.t()) :: message()
  def about(%Region{display_name: display_name}) do
    %{headline: "A live transit map of #{display_name}", caption: @about_caption}
  end

  @doc """
  The headline and the caption the panel shows of `topic`, a setting or a
  fact whose full sentences the panel holds behind a disclosure.
  """
  @spec summary(
          :theme
          | :offline
          | :show_direction
          | :disclaimer
          | :donation
          | :location
          | :favorite_stop
        ) :: message()
  def summary(topic), do: Map.fetch!(@summaries, topic)

  @doc """
  The headline and the caption of the credits of `region`: the caption
  names each transit provider the region serves, and the map data everywhere.
  """
  @spec credits_summary(Region.t()) :: message()
  def credits_summary(%Region{} = region) do
    caption =
      case Credits.served_transit(region) do
        [] ->
          "Map data #{map_data_credit()}"

        providers ->
          Enum.map_join(providers, " · ", &provider_caption/1) <>
            " · map data #{map_data_credit()}"
      end

    %{headline: @credits_headline, caption: caption}
  end

  @doc """
  The facts of how the application uses OneBusAway data, each a headline
  and a caption, for the cadences `data_use/1` takes.
  """
  @spec data_use_facts(cadences()) :: [message(), ...]
  def data_use_facts(%{
        vehicle_interval_ms: vehicle_interval_ms,
        route_period_minutes: route_period_minutes,
        arrival_refresh_age_ms_min: age_ms_min,
        arrival_refresh_age_ms_max: age_ms_max
      })
      when is_integer(vehicle_interval_ms) and is_integer(route_period_minutes) and
             is_integer(age_ms_min) and is_integer(age_ms_max) do
    Assert.condition(
      age_ms_min < age_ms_max,
      "the longest arrival refresh age must be over the shortest, " <>
        "got: #{age_ms_min} and #{age_ms_max} ms"
    )

    arrival_ages = "#{every_text(duration(age_ms_min))} to #{up_to_text(duration(age_ms_max))}"

    [
      %{
        headline: "Live vehicles #{seconds_text(vehicle_interval_ms)}",
        caption: "From OneBusAway, while a map is open"
      },
      %{
        headline: "Arrivals every #{arrival_ages}",
        caption: "For the stops you open and your favorites, faster when fewer are open"
      },
      %{
        headline: "Routes and stops #{hours_text(route_period_minutes)}",
        caption: "Each route at a minute of its own"
      },
      %{
        headline: "Service alerts with each read",
        caption: "For the trips running now and the stops that are open"
      }
    ]
  end

  @doc """
  The headline and the caption of the shared scooter and bike data, for
  vehicles requested every `interval_ms`, a whole count of seconds.
  """
  @spec shared_vehicles_summary(pos_integer()) :: message()
  def shared_vehicles_summary(interval_ms) when is_integer(interval_ms) do
    %{
      headline: "Scooters and bikes #{seconds_text(interval_ms)}",
      caption: "Only while a page shows them"
    }
  end

  @doc """
  The headline and the caption of what is recorded of a connection, for a
  retention of `day_count` days.
  """
  @spec recorded_summary(pos_integer()) :: message()
  def recorded_summary(day_count) when is_integer(day_count) do
    Assert.condition(day_count >= 1, "day_count must be positive, got: #{day_count}")

    kept =
      case day_count do
        1 -> "kept a day"
        day_count -> "kept #{day_count} days"
      end

    %{
      headline: "One anonymous record per page visit",
      caption: "No address, cookie, or identifier of you, #{kept}"
    }
  end

  @doc "The headline and the caption of the application's license."
  @spec license_summary() :: message()
  def license_summary do
    %{headline: "Open source under the #{@app_license.name}", caption: @app_license.copyright}
  end

  @doc """
  The headline and the caption of the offline use setting: for `nil`, a
  basemap without an offline extract, the schedules alone, and for an
  extract, the map too, with the size of the saved copy, `bytes`, in whole
  megabytes.
  """
  @spec offline_use_summary(%{bytes: non_neg_integer()} | nil) :: message()
  def offline_use_summary(nil) do
    %{
      headline: @offline_use_headline,
      caption: "Plan trips and see scheduled times without signal"
    }
  end

  def offline_use_summary(%{bytes: bytes}) when is_integer(bytes) and bytes >= 0 do
    %{
      headline: @offline_use_headline,
      caption:
        "Plan trips, see scheduled times, and keep streets and places without signal · " <>
          "Map #{megabytes(bytes)} MB"
    }
  end

  @doc """
  The statement that the application is independent of the agencies, and,
  where `region` runs OneBusAway, of Sound Transit and the OneBusAway
  project.
  """
  @spec disclaimer(Region.t()) :: String.t()
  def disclaimer(%Region{} = region) do
    case Credits.serves?(region, :one_bus_away) do
      true ->
        @disclaimer_lead <> ", Sound Transit, or the OneBusAway project. " <> @disclaimer_trail

      false ->
        @disclaimer_lead <> ". " <> @disclaimer_trail
    end
  end

  @doc """
  The paragraphs on how the application uses OneBusAway data, for a vehicle
  source that reads every `vehicle_interval_ms` while a map is open,
  routes that are each read every `route_period_minutes`, and an open
  stop's arrivals that are read again at an age from
  `arrival_refresh_age_ms_min` to `arrival_refresh_age_ms_max`. The interval
  and each age are a whole count of seconds, the period is a whole count of
  hours, and the longest age is over the shortest.
  """
  @spec data_use(cadences()) :: [String.t()]
  def data_use(%{
        vehicle_interval_ms: vehicle_interval_ms,
        route_period_minutes: route_period_minutes,
        arrival_refresh_age_ms_min: age_ms_min,
        arrival_refresh_age_ms_max: age_ms_max
      })
      when is_integer(vehicle_interval_ms) and is_integer(route_period_minutes) and
             is_integer(age_ms_min) and is_integer(age_ms_max) do
    Assert.condition(
      age_ms_min < age_ms_max,
      "the longest arrival refresh age must be over the shortest, " <>
        "got: #{age_ms_min} and #{age_ms_max} ms"
    )

    [
      "Vehicle positions, routes, stops, and arrival times come from the OneBusAway server " <>
        "of the Puget Sound region, which Sound Transit provides access to.",
      "While a map is open, vehicle positions are read #{seconds_text(vehicle_interval_ms)}. " <>
        "Routes and stops are read #{hours_text(route_period_minutes)}.",
      "Arrivals are read only for the stop you select on the map and for your favorite " <>
        "stops, each every " <>
        "#{every_text(duration(age_ms_min))} to #{up_to_text(duration(age_ms_max))}, " <>
        "less often the more stops are open.",
      "Service alerts come with the vehicle positions and the arrivals: the agencies' alerts " <>
        "for the trips running now and for the stops that are open. An alert for a " <>
        "route with no vehicle running shows once one of the route's stops is open, so the " <>
        "alerts shown change as vehicles run and stops open.",
      "The map shows the data as OneBusAway supplies it. A live vehicle's marker is the " <>
        "map's own estimate: between reports it moves along its route at the schedule's " <>
        "pace from the last report."
    ]
  end

  @doc """
  The paragraphs on how the application uses the shared scooter and bike
  data of `facts.operators`, each named as its operator, read from each
  operator's vehicle file, of the names in `facts.vehicle_file_names`, every
  `facts.interval_ms` while a page shows the layer and its vehicle types
  every `facts.types_period_minutes`, with raw responses kept at most
  `facts.stored_age_ms_max`. The interval is a whole count of seconds, the
  period a whole count of hours, and the age a whole count of minutes.
  """
  @spec shared_vehicles(%{
          operators: [String.t(), ...],
          vehicle_file_names: [String.t(), ...],
          interval_ms: pos_integer(),
          types_period_minutes: pos_integer(),
          stored_age_ms_max: pos_integer()
        }) :: [String.t(), ...]
  def shared_vehicles(%{
        operators: [_operator | _rest] = operators,
        vehicle_file_names: [_name | _names] = file_names,
        interval_ms: interval_ms,
        types_period_minutes: types_period_minutes,
        stored_age_ms_max: stored_age_ms_max
      })
      when is_integer(interval_ms) and is_integer(stored_age_ms_max) do
    Assert.condition(
      rem(stored_age_ms_max, @ms_per_minute) == 0,
      "the kept age must be a whole count of minutes, got: #{stored_age_ms_max} ms"
    )

    operator_text = Enum.join(operators, " and ")
    file_text = file_names |> Enum.uniq() |> Enum.join(" or ")
    minute_count = div(stored_age_ms_max, @ms_per_minute)

    [
      "Gobusgo requests #{operator_text}'s public shared vehicle feed: the file of where " <>
        "each vehicle is, #{file_text}, and the file of its vehicle types " <>
        "#{hours_text(types_period_minutes)}. A request carries no key and no data about you.",
      "It requests the vehicles only while a page shows the shared scooter and bike layer, " <>
        "#{seconds_text(interval_ms)} for every page that shows it together, and never " <>
        "while no page shows it.",
      "A page shows each vehicle's position, its form factor, and its remaining range.",
      "Gobusgo keeps each response it receives for at most #{minute_count} minutes, and the " <>
        "map tiles made from it no longer. Nothing it keeps is keyed on a vehicle's " <>
        "identifier, which the feed's format has an operator change after every trip.",
      "Your browser downloads the tiles of the area in view from Gobusgo, never " <>
        "#{operator_text}'s feed, so #{operator_text} does not learn where you look."
    ]
  end

  @doc """
  What a usage record holds of one page connection: every field of the
  record, in display order, with the sentence that says what it is.
  """
  @spec recorded() :: [recorded_field(), ...]
  def recorded, do: @recorded

  @doc """
  The statement of how long a usage record is kept, for a retention of
  `day_count` days.
  """
  @spec recorded_retention(pos_integer()) :: String.t()
  def recorded_retention(day_count) when is_integer(day_count) do
    Assert.condition(day_count >= 1, "day_count must be positive, got: #{day_count}")

    case day_count do
      1 -> "A record is kept for a day and deleted within a day after that."
      day_count -> "A record is kept for #{day_count} days and deleted within a day after that."
    end
  end

  @doc "The statement of what a usage record never holds."
  @spec recorded_never() :: String.t()
  def recorded_never, do: @recorded_never

  @doc "The statement of what is kept of a high score, until when, and who sees it."
  @spec recorded_scores() :: String.t()
  def recorded_scores, do: @recorded_scores

  @doc """
  The statement of what the session cookie holds and how long it lasts, for
  a cookie that lasts `age_seconds`, a whole count of days.
  """
  @spec session_cookie(pos_integer()) :: String.t()
  def session_cookie(age_seconds) when is_integer(age_seconds) do
    Assert.condition(
      age_seconds >= @seconds_per_day,
      "age_seconds must be a day or more, got: #{age_seconds}"
    )

    Assert.condition(
      rem(age_seconds, @seconds_per_day) == 0,
      "age_seconds must be whole days, got: #{age_seconds}"
    )

    day_count = div(age_seconds, @seconds_per_day)

    "Your browser keeps one cookie, for #{day_count} days. It holds only the security " <>
      "token that protects the page's forms, and Gobusgo's server records nothing about it."
  end

  @doc "The statement of what donations fund and what a donation does not buy."
  @spec donation() :: String.t()
  def donation, do: @donation

  @doc "The accessible name of the donation button and the text of the donation link."
  @spec donation_label() :: String.t()
  def donation_label, do: @donation_label

  @doc "The statement of how a map page uses the rider's location."
  @spec location() :: String.t()
  def location, do: @location

  @doc "The statement of what the Show my direction setting of a map page draws."
  @spec show_direction() :: String.t()
  def show_direction, do: @show_direction

  @doc "The statement of how a map page keeps a rider's favorite stops."
  @spec favorite_stop() :: String.t()
  def favorite_stop, do: @favorite_stop

  @doc """
  The statement of what a map page saves for offline use: for `nil`, a
  basemap without an offline extract, the schedules alone, and for an
  extract, the map too, with the size of the saved copy, `bytes`, in whole
  megabytes.
  """
  @spec offline_use(%{bytes: non_neg_integer()} | nil) :: String.t()
  def offline_use(nil) do
    "With this on, while a page is open, your browser saves the schedules of the region " <>
      "for today and tomorrow, with the map's stops and routes, so they stay on your device " <>
      "for offline use. " <> @offline_use_refresh
  end

  def offline_use(%{bytes: bytes}) when is_integer(bytes) and bytes >= 0 do
    "With this on, while a page is open, your browser saves the schedules of the region " <>
      "for today and tomorrow, with the map's stops and routes, and a copy of the map of the " <>
      "region, about #{megabytes(bytes)} MB, so they stay on your device for offline use. " <>
      "The saved map draws its streets and places with less detail close in. " <>
      @offline_use_refresh
  end

  @doc """
  What a map page does while it is offline: `works`, the sentences of what
  still works, and `needs_connection`, one sentence per part of the page
  that needs a connection, each the text that part says in place. The
  shared scooters and bikes are a part only where `region` runs Lime
  Seattle, the one source of them.
  """
  @spec offline(Region.t()) :: %{works: [String.t()], needs_connection: [String.t()]}
  def offline(%Region{} = region) do
    parts =
      case Credits.serves?(region, :lime_seattle) do
        true -> @needs_connection_order
        false -> List.delete(@needs_connection_order, :shared_vehicles)
      end

    %{
      works: @offline_works,
      needs_connection: for(part <- parts, do: needs_connection(part).headline <> ".")
    }
  end

  @doc """
  The message a part of a map page says in place while the page is
  offline: a headline that names what needs a connection, and a caption.
  """
  @spec needs_connection(:arrivals | :alerts | :suggestions | :high_scores | :shared_vehicles) ::
          %{
            headline: String.t(),
            caption: String.t()
          }
  def needs_connection(part), do: Map.fetch!(@needs_connection, part)

  @doc "The statement of how a map page keeps a rider's theme setting."
  @spec theme() :: String.t()
  def theme, do: @theme

  @doc """
  The ways a map page offers to install the application, each with its
  `kind` and its `caption`; the browser shows the one its own install offer
  calls for, or none.
  """
  @spec install_offers() :: [%{kind: String.t(), caption: String.t()}, ...]
  def install_offers, do: @install_offers

  @doc """
  The credit of each transit provider `region` serves, in display order. A
  provider that serves the data of other agencies is credited with
  `agencies`, each a map with a `name`, or with its own words for them where
  the list is empty; an agency that provides its own data is named itself.
  """
  @spec transit_credits(Region.t(), [%{name: String.t()}]) :: [transit_credit()]
  def transit_credits(%Region{} = region, agencies) when is_list(agencies) do
    for %Entry{provision: provision} = entry <- Credits.served_transit(region) do
      terms = entry.links.usage_agreement

      %{
        id: entry.id,
        name: entry.name,
        lead: provision_lead(entry, credited_agencies(entry, agencies)),
        terms: terms,
        trail: provision.trail,
        required_credit: entry.credit,
        unanswered: unanswered(entry)
      }
    end
  end

  defp unanswered(%Entry{name: name} = entry) do
    case Credits.unanswered?(entry) do
      true -> "#{name} has not yet answered whether its data may be passed on."
      false -> nil
    end
  end

  defp provision_lead(%Entry{links: %{usage_agreement: nil}}, credited),
    do: "Transit data is provided by #{credited}."

  defp provision_lead(%Entry{provision: %{terms_lead: terms_lead}}, credited),
    do: ~s(Transit data is provided on an "as is" basis by #{credited}, #{terms_lead})

  defp credited_agencies(%Entry{name: name, provision: %{agencies: nil}}, _agencies), do: name
  defp credited_agencies(%Entry{provision: %{agencies: agencies}}, []), do: agencies

  defp credited_agencies(%Entry{}, agencies),
    do: "the following transit agencies: " <> Enum.map_join(agencies, ", ", & &1.name)

  defp provider_caption(%Entry{name: name, provision: %{agencies: nil}}), do: name
  defp provider_caption(%Entry{name: name}), do: "Served by #{name}"

  @doc """
  The counties whose address points the street address search of `region`
  reads, each with the layer used, a link to the terms it is provided
  under, and what those terms say.
  """
  @spec address_sources(Region.t()) :: [address_source()]
  def address_sources(%Region{} = region) do
    for %Entry{} = entry <- Credits.served_by(region, :county_addresses) do
      %{
        id: entry.id,
        operator: entry.name,
        layer: entry.dataset,
        terms: entry.links.usage_agreement,
        summary: entry.summary,
        disclaimers: entry.disclaimers
      }
    end
  end

  @doc "The sentence that credits the map data and the build of it the basemap is cut from."
  @spec map_data_source() :: String.t()
  def map_data_source do
    %Entry{name: builder} = Providers.entry("protomaps")
    "Map data #{map_data_credit()}, under the Open Database License, from a #{builder} build."
  end

  @doc "The page that states how the map data may be used, as a name and an address."
  @spec map_data_terms() :: terms()
  def map_data_terms, do: openstreetmap().links.usage_agreement

  @doc """
  Where the street intersections the search finds come from: the credit, the
  license the files are offered under with a link to it, the path the files
  are served under, and what that means.
  """
  @spec intersection_source() :: intersection_source()
  def intersection_source do
    "© " <> holder = map_data_credit()

    %{
      credit: holder,
      license: Map.take(database_license(), [:name, :url]),
      path: @intersection_path,
      summary: @intersection_summary
    }
  end

  @doc "The application's own license and its copyright line."
  @spec app_license() :: app_license()
  def app_license, do: @app_license

  @doc """
  The license of the places file, as a name, the license and its credit, and
  the links to the license's text, the copyright page, and the places
  manifest.
  """
  @spec places_license() :: places_license()
  def places_license do
    license = database_license()
    copyright = map_data_terms()

    # The SPDX identifier joins a license's short name and its version with a
    # hyphen, where prose has a space.
    short_name = String.replace(license.identifier, "-", " ")

    %{
      name: "Places",
      license: "#{short_name}, #{map_data_credit()}",
      links: [
        %{text: license.name, url: license.url},
        %{text: copyright.name, url: copyright.url},
        %{text: "Places file", url: License.manifest_path()}
      ]
    }
  end

  defp map_data_credit, do: openstreetmap().credit.text
  defp openstreetmap, do: Providers.entry("openstreetmap")

  defp database_license do
    [license] = openstreetmap().links.licenses
    license
  end

  # A size in bytes as whole megabytes, rounded to the nearest.
  defp megabytes(bytes), do: div(bytes + div(@megabyte_bytes, 2), @megabyte_bytes)

  defp seconds_text(interval_ms) do
    Assert.condition(
      interval_ms >= @ms_per_second,
      "interval must be at least a second, got: #{interval_ms} ms"
    )

    Assert.condition(
      rem(interval_ms, @ms_per_second) == 0,
      "interval must be a whole count of seconds, got: #{interval_ms} ms"
    )

    case div(interval_ms, @ms_per_second) do
      1 -> "every second"
      second_count -> "every #{second_count} seconds"
    end
  end

  # A duration as a count of a unit: minutes where it is a whole count of
  # them, and seconds otherwise.
  defp duration(duration_ms) do
    Assert.condition(
      duration_ms >= @ms_per_second,
      "duration must be at least a second, got: #{duration_ms} ms"
    )

    Assert.condition(
      rem(duration_ms, @ms_per_second) == 0,
      "duration must be a whole count of seconds, got: #{duration_ms} ms"
    )

    case rem(duration_ms, @ms_per_minute) do
      0 -> {div(duration_ms, @ms_per_minute), "minute"}
      _remainder_ms -> {div(duration_ms, @ms_per_second), "second"}
    end
  end

  # The words after "every": "every second", "every 30 seconds".
  defp every_text({1, unit}), do: unit
  defp every_text({count, unit}), do: "#{count} #{unit}s"

  # The words after "to": "to a minute", "to 5 minutes".
  defp up_to_text({1, unit}), do: "a #{unit}"
  defp up_to_text({count, unit}), do: "#{count} #{unit}s"

  defp hours_text(period_minutes) do
    Assert.condition(
      period_minutes >= @minutes_per_hour,
      "period must be at least an hour, got: #{period_minutes} minutes"
    )

    Assert.condition(
      rem(period_minutes, @minutes_per_hour) == 0,
      "period must be a whole count of hours, got: #{period_minutes} minutes"
    )

    case div(period_minutes, @minutes_per_hour) do
      1 -> "every hour"
      @hours_per_day -> "once a day"
      hour_count -> "every #{hour_count} hours"
    end
  end
end
