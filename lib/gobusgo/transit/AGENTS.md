# Transit

`lib/gobusgo/transit/`, the namespace `Gobusgo.Transit`, holds what the application's datasets have in common whatever source they come from: the fetch view, which keeps the latest fetch of each identifier of one dataset in memory, the agency, vehicle, arrival, alert, route, route path, stop, and schedule records with the views that hold them, the vehicle filter, the keys under which arrivals and vehicles are in demand, the packed form a schedule is held in, a stop's next departures by the schedules held, and the paths of trips. The names, docs, and comments here are contract level (the root `AGENTS.md`, "Naming across implementation levels"): they speak of a dataset, its records module, and an identifier, and name no source. `test/gobusgo/transit/source_neutral_test.exs` fails when a module here names one, in code or in prose, and when a module outside the OneBusAway integration or the GTFS one refers to that integration without an entry on the test's list.

To write a processor of another source, read "Records" for what every record shares, "What every build checks" and the section of each dataset for its keys, fields, and the rules `build/1` raises for, and "What no code checks" for the rules the processor alone keeps.

## Files

- `agency_records.ex`, `Gobusgo.Transit.AgencyRecords`, owns the agency records' topic, keys, and types, and builds and decodes them; it is pure.
- `agency_view.ex`, `Gobusgo.Transit.AgencyView`, owns the agency view's process and its table, and announces the switches.
- `agency_view/state.ex`, `Gobusgo.Transit.AgencyView.State`, holds the rules that decide which fetch of each feed is current and how the feeds are merged, and is pure.
- `alert_records.ex`, `Gobusgo.Transit.AlertRecords`, owns the alert records' topic, keys, and types, and builds and decodes them, one scope at a time; it is pure.
- `arrival_records.ex`, `Gobusgo.Transit.ArrivalRecords`, owns the arrival records' topic, key, type, and horizon, and builds and decodes them; it is pure.
- `compact_schedule.ex`, `Gobusgo.Transit.CompactSchedule`, holds the types of a schedule and packs one, or a trip alone, into the form the route schedule view holds; it is pure.
- `demand_key.ex`, `Gobusgo.Transit.DemandKey`, names the keys under which the arrivals at a stop and the vehicles are in demand; it is pure.
- `fetch_view.ex`, `Gobusgo.Transit.FetchView`, owns a view's process and its two tables, the fetches and the attempts, and announces the switches.
- `fetch_view/state.ex`, `Gobusgo.Transit.FetchView.State`, holds the rules that decide which fetch is current and which attempts are kept, and is pure.
- `identifier.ex`, `Gobusgo.Transit.Identifier`, says whether an agency or route identifier is one a filter can name; it is pure.
- `route_path_records.ex`, `Gobusgo.Transit.RoutePathRecords`, owns the route path records' topic, keys, and type, builds and decodes them, and lists a route path's lines in one order; it is pure.
- `route_records.ex`, `Gobusgo.Transit.RouteRecords`, owns the route records' topic, keys, and type, and builds and decodes them; it is pure.
- `route_schedule_records.ex`, `Gobusgo.Transit.RouteScheduleRecords`, owns the schedule records' topic, keys, and type, and builds and decodes them; it is pure.
- `route_schedule_view.ex`, `Gobusgo.Transit.RouteScheduleView`, owns the route schedule view's process and its two tables, the schedules and the attempts.
- `route_schedule_view/state.ex`, `Gobusgo.Transit.RouteScheduleView.State`, holds the rules that decide which schedules are current and which attempts are kept, and is pure.
- `stop_departures.ex`, `Gobusgo.Transit.StopDepartures`, gives a stop's next departures by the schedules of the routes that serve it; it is pure.
- `stop_records.ex`, `Gobusgo.Transit.StopRecords`, owns the stop records' topic, keys, and type, and builds and decodes them; it is pure.
- `stop_view.ex`, `Gobusgo.Transit.StopView`, owns the stop view's process and its table, and announces the switches.
- `stop_view/state.ex`, `Gobusgo.Transit.StopView.State`, holds the rules that decide which stops are held and which fetch each one's values come from, and is pure.
- `trip_path.ex`, `Gobusgo.Transit.TripPath`, builds the paths of a route's trips from its lines, its stops' positions, and the trips' stop times, and is pure.
- `vehicle_filter.ex`, `Gobusgo.Transit.VehicleFilter`, names the fields a vehicle can be filtered by and keeps the vehicles of a fetch that match a filter; it is pure.
- `vehicle_records.ex`, `Gobusgo.Transit.VehicleRecords`, owns the vehicle records' topic, keys, and types, and builds and decodes them and their tombstones; it is pure.
- `vehicle_view.ex`, `Gobusgo.Transit.VehicleView`, owns the vehicle view's process and its table, and announces the switches.
- `vehicle_view/state.ex`, `Gobusgo.Transit.VehicleView.State`, holds the rules that decide which fetch of each agency is current and when a vehicle has expired, and is pure.

## Records

A processor turns what a source supplied into fetches, a records module turns each fetch into records, and a view holds them for the pages, the endpoints, the tile archive, and the routing snapshots.

| Dataset | One fetch holds | Topic | Records module | View |
| --- | --- | --- | --- | --- |
| Agencies | The agencies of a feed | `transit.agencies.state` | `AgencyRecords` | `AgencyView` |
| Routes | The routes of an agency | `transit.routes.state` | `RouteRecords` | `RouteView`, a fetch view |
| Route paths | The lines and directions of a route | `transit.route-paths.state` | `RoutePathRecords` | `RoutePathView`, a fetch view |
| Stops | The stops of a route and their parent stops | `transit.stops.state` | `StopRecords` | `StopView` |
| Schedules | The trips of a route on a service date | `transit.schedules.state` | `RouteScheduleRecords` | `RouteScheduleView` |
| Vehicles | The vehicles of an agency | `transit.vehicles.state` | `VehicleRecords` | `VehicleView` |
| Arrivals | The arrivals at a stop | `transit.arrivals.state` | `ArrivalRecords` | `ArrivalView`, a fetch view |
| Alerts | The alerts of an agency or of a stop | `transit.alerts.state` | `AlertRecords` | `AgencyAlertView` and `StopAlertView`, fetch views |

- **Building and reading.** `build/1` takes one fetch, a map of the module's `t:fetch/0`, and returns its record, or its records and a manifest. `decode/1` reads one back and returns the first rule it breaks as a value. Both are pure, so a repeated run publishes the same bytes.
- **Who enforces a rule.** `build/1` raises `Gobusgo.Assert.AssertionError` for a fetch whose record `decode/1` would refuse: the two share one schema and one set of rules, those of "What every build checks" and of each dataset's section. An assertion is for a processor's own error, so a processor refuses what a source can send against a rule before it calls `build/1`, as a failure it logs, and the last good fetch stays in the view. A view skips a value `decode/1` refuses, counts it in a `warning`, and still returns `:ok` to the publisher.
- **Event.** A record holds one `Gobusgo.CloudEvent`. Its `source` is the one the processor gives in the fetch, a path that names the processor, such as `/gobusgo/processor/<source>/<method>`. Its `id` is `<requestId>/<key>`, its `time` the fetch time, and its `type` ends in the version, which rises when a field of `data` is removed or renamed or changes its type or meaning.
- **Provenance.** `data` holds `fetchedAt`, the fetch time in UTC extended ISO 8601, and `requestId`, a UUID version 7 (`Gobusgo.RequestId`), the same in every record of a fetch.
- **Replacement.** A fetch replaces the one before it whole, so what it leaves out is gone. A view ignores a fetch whose request identifier is that of the current one, and a fetch with an earlier fetch time; one with the same fetch time and another request identifier replaces it.
- **Values.** Keys are strings spelled as `fetchedAt` is. A field that names an instant, such as `serviceDayStartMs`, is in milliseconds since the Unix epoch. An identifier is opaque: no reader takes it apart.
- **Publishing.** `Gobusgo.Publisher.publish/2` takes at most `record_count_max/0` records a call. The agencies and the vehicles have a record each and a manifest that completes the fetch; the processor publishes the manifest last, once every earlier call returned `:ok`, so a failed publication leaves the current fetch in place. Every other fetch is whole in its one record.
- **Delivery.** `config/config.exs` names the subscriber of each topic, and `Gobusgo.Publisher.InProcess` hands it the record values in the publishing process and keeps nothing, so a view fills after a restart from what a processor publishes again.

## What every build checks

- **An agency or route identifier is one a filter can name** (`Gobusgo.Transit.Identifier.filterable?/1`), wherever a record holds one: it is not empty, holds no comma, and is at most 128 bytes, `Gobusgo.Filter.value_bytes_max/0`. The vehicle page's address separates a field's values with commas (`GobusgoWeb.FilterParams`), and so does the list of a stop's routes in the route and stop tiles, so a filter on a route `X,Y` would read back as the routes `X` and `Y`; and a filter that names a longer identifier is refused as `:value_too_long`.
- **What a fetch lists is listed once.** An agency, vehicle, route, stop, trip, or alert identifier appears once in its fetch; an arrival has none.
- **Every field has the type the dataset's section gives it**, and is `null` only where the section allows it.
- **The request identifier is a UUID version 7.**

## What no code checks

Neither `build/1` nor `decode/1` checks the rules here; most need another record, another fetch, or knowledge of the source. A processor keeps each of them, and its tests cover them. Where a reader further on raises on a broken one, the rule names it.

**Every dataset**

- **An identifier is unique within an instance**, across agencies and feeds, for agencies, routes, stops, trips, and vehicles. A processor whose source scopes identifiers to a feed prefixes them, and writes one the same way in every dataset, since the pages join the datasets by them.
- **A fetch is whole.** A processor whose source splits what one fetch holds, such as an agency's vehicles, over several inputs joins them first, since a second fetch replaces the first.
- **A joined fetch has the newest input's fetch time and a request identifier of its own**, a new one whenever an input changes, since a view ignores a fetch that repeats the current one's.
- **A text the source leaves empty is `null`**, where the field allows it.

**Route paths**

- **The lines keep their order** from fetch to fetch, since a trip is matched against them in it.

**Stops**

- **`routeIds` names every other route that serves the stop directly**, beside the record's own, which `build/1` checks. The stop view takes a stop's values whole from one route's record, so a record that named its own route alone would hide the stop from a map drawn for another of its routes.
- **`direction` is one of the eight values** the field lists. The map turns a stop's sign and sets it at the curb by them, and places a stop with another text as one without a direction. A stop's panel shows another text as it is, so `build/1` takes one.

**Schedules**

- **The calendar is applied.** Every trip in a schedule runs on its service date, with calendar exceptions applied. No reader reads a calendar.
- **One start per service date.** Every schedule of a service date has the same `serviceDayStartMs`, whatever the route or the agency; the timetable raises on two. It is the same instant as the `serviceDayStartMs` of the vehicles and the arrivals of that date, by which a page finds a trip's service date, and its date in UTC is the service date, by which the pace table does. Two dates' starts are 23 or 25 hours apart across a change of daylight saving time.
- **The dates are the day before the current date, the current date, and the day after.** The current date is the UTC date or the date in the region's zone (`Gobusgo.Region`), reckoned one way for every route of a region. Either set holds the local date, the one after it, and the one before it while its trips past midnight run. The view keeps each route's three latest dates, so a schedule published for a later date pushes the running one out.
- **A trip's `routeId` names the route that owns it.** The schedule of a route may list a trip another route owns, so one trip can be in two routes' schedules, with the same stop times; the timetable keeps the listing of the owner (`lib/gobusgo/routing/AGENTS.md`, "Format, version 2").

**Vehicles**

- **`lastLocationUpdateTimeMs` tells never from unknown**: `0` only where the source says the vehicle has never reported, `null` where it supplies no time.
- **`predicted` is the processor's to derive** where the source does not say it.
- **An absent vehicle is given its tombstone.** The processor publishes `tombstones/1` of the vehicles `VehicleView.expired_vehicle_ids/2` names, before the manifest.

**Arrivals**

- **The horizon is 35 minutes.** A fetch holds the arrivals still to come that are scheduled up to `horizon_ms/0` after the fetch time. One that runs late can come later than that, and a fetch can hold arrivals already past, which a page leaves out.
- **A prediction can be shown.** The processor decides when a predicted time is too far from the schedule to publish, and gives `null` for it.
- **`vehicleScheduleDeviationSeconds` is `null` unless the vehicle was on this trip at the fetch**, since a vehicle can be matched to a trip while it still serves an earlier one.

**Alerts**

- **An alert that affects routes names them.** A page shows an alert by its routes, so one none of whose entries names a route is on no page: a processor that knows the routes at an affected stop names them.
- **Two fetches that hold one identifier hold the same alert.** A page reads it once, from the newest of them, so alert identifiers are prefixed as the others are.

## Fetch view

A fetch view serves a dataset whose every fetch is whole in one record, so a fetch is current as soon as its record is applied and no view holds a partial fetch. A view is a process registered under a name and a table of the same name; the name belongs to no module. `Gobusgo.Application` starts the views, and the area file of a dataset holds its view's name, records module, and bounds.

- **Records module.** A view takes its dataset's records module in `:records`. That module's `decode/1` returns the fetch with its `:id`, `:request_id`, and `:fetched_at` beside the dataset's own fields, and `{:error, :unsupported_type}` for the record of another dataset on the same topic, which the view passes over without counting it. Any other error is a skipped value, and is counted. A module that publishes one dataset per scope is given as `{module, scope}`, and its `decode/2` takes the scope as its second argument.
- **Current fetch.** A fetch replaces its identifier's current one as "Records" says ("Replacement"). The fetch of an identifier beyond the view's bound, `:id_count_max`, is ignored.
- **Reading.** `current/1` returns every fetch in identifier order, `current_fetch/2` one identifier's, `request_id/2` the request identifier of one identifier's fetch, and `fetch_times/1` the fetch time of each identifier, the last two without reading the rest of a fetch. They read the table without calling the process, so a reader sees a whole fetch or the one before it, and return nothing while the view is not running.
- **Attempts.** `note_attempt/2` tells the view that a fetch of an identifier was recorded, and `attempt_times/1` returns the later of each identifier's fetch time and attempt time, so a schedule that reads it waits as long after a response that does not process as after a fetch the view holds. A fetch put at or after an attempt clears it. At most as many attempts are kept as the view holds identifiers, the earliest leaving first.
- **Expiry.** A view started with `:fetch_age_ms_max` drops a fetch, and an attempt, once it is older than that: each `apply_records/2` call first removes what has expired by the view's clock, and ignores a record of a fetch that old, so records applied again bring back nothing that has expired. A view that receives no records keeps what it holds, so a reader that needs a fresh fetch judges it by its `fetched_at`. A view started without it keeps every fetch.
- **Announcement.** A call in which the current fetch of at least one identifier changes or expires announces `{:fetch_view_switched, view}` once, after the table holds the new fetches, to the processes that called `subscribe/1`.
- **Shared topics.** `apply_records/2` is the form a topic's subscriber calls for one view, and `apply_records_to_each/2` the form for a topic that several datasets share, which hands every record to each of their views.
- **Start.** A view starts empty and holds nothing across a restart.

Per `apply_records/2` call the view logs `debug` `Fetch view switched` with `view`, `id_count`, and `expired_count`; `warning` `Fetch view skipped invalid records` with `view` and `invalid_count`; and `warning` `Fetch view switch not announced` with `view` and `reason` when the announcement could not be sent.

## Agency records

A feed is one source's set of agencies, published whole by each fetch. `Gobusgo.Transit.AgencyRecords.build/1` takes one fetch of one feed and returns `agencies`, one record per agency, and `manifest`.

| Record | Key | `type` | `subject` | `data` |
| --- | --- | --- | --- | --- |
| Agency | `agency/<feed id>/<agency id>` | `gobusgo.agency.processed.v2` | The agency identifier | `agency` (`id`, `name`, `url`, `timezone`, `coverage` with `lat`, `lon`, `latSpan`, `lonSpan`), `feedId`, `fetchedAt`, `requestId` |
| Manifest | `manifest/<feed id>` | `gobusgo.agency.fetch.completed.v2` | The feed identifier | `agencyIds` (sorted), `feedId`, `fetchedAt`, `requestId` |

- A feed identifier is a non-empty string without `/`, so two feeds never share a key. `build/1` asserts it and `decode/1` refuses a record that breaks it.
- `coverage` is the box the agency covers, its center and its whole height and width in degrees. It is required, as every field of an agency is: a processor derives it where its source has none.
- The manifest is the source of a fetch's membership: an agency absent from `agencyIds` is gone from the feed.

## Agency view

`Gobusgo.Transit.AgencyView` holds the agencies of each feed's latest complete fetch in memory, and the REST API and the pages read it. A view is a process registered under a name and a table of the same name, started with the publish-subscribe server it announces on; the application starts one named `Gobusgo.Transit.AgencyView` on `Gobusgo.PubSub`.

- **Applying.** `apply_records/2` takes record values and applies them in order. A value `AgencyRecords.decode/1` rejects is skipped and counted.
- **Current fetch.** A fetch is complete when its manifest and every agency the manifest names have been applied, in either order. A feed switches to a complete fetch in one step and every other feed keeps its own, so a reader sees a whole fetch or the one before it. Within a feed a fetch replaces the current one as "Records" says ("Replacement").
- **Bounds.** At most 32 feeds are kept, a feed counting from its first record, and a record of a feed beyond them is ignored. At most 8 incomplete fetches of a feed are held, the oldest forgotten first, each with at most 1,000 agencies. A switch forgets every held fetch of the feed older than its new current one.
- **Reading.** `current/1` returns the feeds' current fetches merged into one, the agencies in identifier order, with the request identifier and the fetch time of the newest fetch, and of two with one fetch time those of the greater request identifier. With one feed it is that feed's fetch. `current_fetch/2` returns one feed's own fetch, which a source that asks about its own agencies reads. `request_ids/1` returns each feed's request identifier and is the identity of what `current/1` returns, since a switch of a feed other than the newest leaves the merged request identifier as it is. All three read the table without calling the process, and return nothing before a fetch is complete and while the view is not running.
- **One agency in two feeds.** This is a processor's error, since the identifiers are unique within an instance. The merged fetch holds the agency once, as the feed whose identifier sorts first names it, whatever the order of the fetches, and each feed's own fetch keeps its own.
- **Announcement.** A call in which the current fetch of at least one feed changes announces `{:agency_view_switched, view}` once, after the table holds the new fetches, to the processes that called `subscribe/1`. A fetch that is held or ignored announces nothing.
- **Start.** The view starts empty and holds nothing across a restart.

Per `apply_records/2` call the view logs `info` `Agency view switched` once per feed that switched, with `feed_id`, `request_id`, `fetched_at`, and `agency_count`; `warning` `Agency view skipped invalid records` with `invalid_count`; and `warning` `Agency view switch not announced` with `reason` when the announcement could not be sent.

## Vehicle records

A fetch is one agency's vehicles. `Gobusgo.Transit.VehicleRecords.build/1` takes one and returns `vehicles`, one record per vehicle, and `manifest`.

| Record | Key | `type` | `subject` | `data` |
| --- | --- | --- | --- | --- |
| Vehicle | `vehicle/<agency id>/<vehicle id>` | `gobusgo.vehicle.processed.v2` | The vehicle identifier | `vehicle`, `fetchedAt`, `requestId` |
| Manifest | `manifest/<agency id>` | `gobusgo.vehicle.fetch.completed.v2` | The agency identifier | `agencyId`, `vehicleIds` (sorted), `fetchedAt`, `requestId` |

A tombstone, built by `tombstones/1`, is the vehicle's key with an empty value and no headers. The in-process publisher delivers it to nobody.

`data.vehicle` always holds every key below, and `decode/1` refuses a vehicle that lacks one. `id` and `agencyId` are non-empty strings, and every other field is `null` when the source did not supply it, so a missing value is told apart from a supplied one. `build/1` raises on an empty `nextStopId`, a `headingDegrees` outside its range, and a time before zero, and `decode/1` refuses each. A processor also hands the fetch it published to `Gobusgo.Pace.observe/2`, from which the pace table learns (`lib/gobusgo/AGENTS.md`, "Pace table").

| Field | Meaning |
| --- | --- |
| `id` | The vehicle identifier |
| `agencyId` | The agency the fetch is of |
| `activeTripId` | The trip the vehicle serves |
| `routeId` | The route of that trip |
| `routeShortName` | The short name of that route, such as a route number |
| `routeLongName` | The long name of that route |
| `tripHeadsign` | The destination the trip shows to riders |
| `position` | `lat` and `lon` of where the source places the vehicle: an estimate where the source makes one, extrapolated or taken from the schedule, and otherwise the vehicle's last report |
| `headingDegrees` | The way the vehicle is heading at `position`, in whole degrees clockwise from north, 0 to 359 |
| `lastKnownLocation` | `lat` and `lon` of the last location the vehicle reported |
| `lastLocationUpdateTimeMs` | When the vehicle last reported a location, milliseconds since the Unix epoch; `0` is a vehicle the source says has never reported one, and `null` one whose report time the source does not supply |
| `predicted` | Whether real-time data backs the vehicle's trip, and it can be `true` for a vehicle that has reported no location |
| `scheduleDeviationSeconds` | How far the vehicle is from its trip's schedule, in whole seconds; positive is late, negative early |
| `nextStopId` | The stop the vehicle reaches next on its trip |
| `nextStopTimeOffsetSeconds` | The time from the vehicle's position to that stop among the trip's stop times, in whole seconds, as of the fetch |
| `serviceDayStartMs` | The instant the scheduled times of the vehicle's trip count from, milliseconds since the Unix epoch |

## Vehicle view

`Gobusgo.Transit.VehicleView` holds the vehicles of each agency's latest complete fetch in memory, and the vehicle page at `/vehicles` reads it. It is a process registered under a name and a table of the same name, started with the publish-subscribe server it announces on; the application starts one named `Gobusgo.Transit.VehicleView` on `Gobusgo.PubSub`. `Gobusgo.Transit.VehicleView.State` holds the rules and is pure.

- A fetch belongs to one agency. It is complete when its manifest and every vehicle the manifest names have been applied, in either order. The view switches that agency to the fetch in one step and leaves every other agency's current fetch as it is.
- Within an agency a fetch replaces the current one as "Records" says ("Replacement"). A record whose fetch time or agency differs from the ones its fetch is held under is ignored.
- At most 64 agencies have a current fetch, at most 32 incomplete fetches are held, the oldest forgotten first, and a fetch holds at most 5,000 vehicles. A switch forgets every held fetch of the same agency older than the new current one.
- An `apply_records/2` call that switches at least one agency announces once, after the table holds the new fetches, as `{:vehicle_view_switched, view}` to every process that called `subscribe/1`.
- `current/1` reads the table without calling the process and returns the current fetch of every agency, in agency identifier order, each with its own fetch time. It returns `[]` before a fetch is complete and while the view is not running.
- `current_request_ids/1` returns the request identifier of every agency's current fetch and reads no vehicle, and `current_fetch/2` returns one agency's current fetch or `nil`. `vehicle/2` returns one vehicle of whichever agency's current fetch holds it, and reads that vehicle alone. A reader that follows the announcements uses these two, so a switch of one agency costs it one agency's fetch.
- The table is the only place that holds a current fetch. The process keeps a fetch's vehicles until the fetch is complete; `State.put/2` then returns the fetch as `{:switched, fetch}`, the process writes it to the table, and the state keeps the fetch's request identifier and fetch time.
- The view keeps when each vehicle of each agency was last seen: the newest fetch time among the vehicle's records, whether or not their fetch became current, for at most 20,000 vehicles an agency. `expired_vehicle_ids/2` reads those times without calling the process and names the vehicles absent from a fetch and last seen more than five minutes before it, which a processor publishes a tombstone for. The five minutes are a decision recorded in GOB-87 and are not measured against the live feed. A switch forgets the vehicles that have expired at the new current fetch, so an expired vehicle is named for the fetches up to that switch and for none after, and a tombstone that a failed run did not publish is published by the next run.
- A vehicle is named as expired for more than one fetch, and each publishes its tombstone again.
- An agency that is no longer fetched keeps its last fetch. The view starts empty and holds nothing across a restart.

Per `apply_records/2` call the view logs `info` `Vehicle view switched` with `agency_count` and `vehicle_count`; `warning` `Vehicle view skipped invalid records` with `invalid_count`; and `warning` `Vehicle view switch not announced` with `reason`.

## Vehicle filter

`Gobusgo.Transit.VehicleFilter` is the vehicle adapter of the filter contract in `Gobusgo.Filter`, and is pure. Its fields are `agency`, the identifier of the agency whose fetch holds the vehicle, and `route`, the vehicle's `routeId`, the route of its active trip. A vehicle whose `routeId` is `null` or absent has no route, so it matches no filter that names a route and still matches a filter that names its agency alone. A further field is one entry in the specification and one in `values/1`. The decisions are recorded in GOB-113, GOB-114, GOB-144, and GOB-145.

- `normalize/1` judges a raw filter under those fields.
- `keeps_agency?/1` says whether a filter can keep a vehicle of an agency, judged by the agency alone, so a caller can leave the fetch of another agency unread. A filter that names routes and no agency keeps every agency by that check, and the fetch has to be read.
- `keeps_route?/1` says whether a filter keeps a vehicle of an agency on a route, which is how a caller decides whether to draw a route an agency lists.
- `filter_fetch/1` returns one agency's fetch with only the vehicles a filter keeps, in the fetch's vehicle order, so a fetch none of whose vehicles match comes back with its request identifier and fetch time and no vehicle.

An agency or route identifier matches whole. What it may hold is in "What every build checks".

## Demand keys

`Gobusgo.Transit.DemandKey` names the keys under which the datasets of this namespace are in demand in the registry (`lib/gobusgo/AGENTS.md`, "Demand registry"), and is pure. A source reads them to decide what to fetch.

- `arrivals/1` is the key of one stop's arrivals, in the dataset `arrivals_dataset/0`. A stop is open while a process holds its key, so the open stops are `Demand.items(Demand, DemandKey.arrivals_dataset())`.
- `vehicles/0` is the one key of the vehicles of every agency. A connected vehicle page registers it when it mounts, and its static render registers nothing, so `Demand.holder_count(Demand, DemandKey.vehicles())` is the count of vehicle viewers, which decides how often vehicles are fetched.

## Arrival records

`Gobusgo.Transit.ArrivalRecords.build/1` takes one fetch of the arrivals at one stop and returns one record that holds them all.

| | Arrivals |
| --- | --- |
| Key | `arrivals/<stop id>` |
| `type` | `gobusgo.stop.arrivals.processed.v2` |
| `subject` | The stop identifier |
| `data` | `stopId`, `arrivals`, `fetchedAt`, `requestId` |

An arrival is one trip's call at the stop and always holds every key below. `build/1` raises on an arrival that holds `null` where the table does not allow it, and `decode/1` refuses it, so a processor whose source leaves out a scheduled time supplies it.

| Field | Can be `null` | Meaning |
| --- | --- | --- |
| `tripId` | No | The trip |
| `serviceDayStartMs` | No | The instant the trip's scheduled times count from |
| `stopSequence` | No | A whole number that tells apart the calls of a trip that serves the stop more than once |
| `routeId` | No | The route of the trip |
| `routeShortName`, `routeLongName` | Yes | The names of that route; `null` for a route without one |
| `tripHeadsign` | Yes | The destination the trip shows to riders |
| `arrivalEnabled` | No | Whether riders can arrive at the stop on the trip; `false` at a trip's first stop, where a rider's time is the departure |
| `scheduledArrivalTimeMs`, `scheduledDepartureTimeMs` | No | The times the schedule gives |
| `predictedArrivalTimeMs`, `predictedDepartureTimeMs` | Yes | The times expected from real-time data; each `null` when nothing real-time backs it |
| `vehicleId` | Yes | The vehicle matched to the trip; `null` when none is |
| `vehicleScheduleDeviationSeconds` | Yes | How far that vehicle was from this trip's schedule at the fetch, in whole seconds, positive when late, on the measure of the vehicle record's `scheduleDeviationSeconds` |

Nothing identifies an arrival within a fetch: a trip matched to two vehicles is listed once for each, with the same `tripId`, `serviceDayStartMs`, and `stopSequence`, and a page shows the sooner.

## Arrivals view

The application starts one fetch view over the arrival records, registered as `Gobusgo.Transit.ArrivalView`, for at most 2,000 stops. It announces a switch as `{:fetch_view_switched, Gobusgo.Transit.ArrivalView}`.

- **Expiry.** The view is started with `:fetch_age_ms_max`, 40 minutes: the records' horizon and five minutes more, after which every arrival of a fetch is at least five minutes past its schedule ("Fetch view").
- **No tombstone.** A stop nobody opens again keeps its last fetch in the view until the view drops it at its age bound.

## Alert records

An alert is a service alert: a text about a disruption, with when it applies and what it affects. `Gobusgo.Transit.AlertRecords.build/1` takes one fetch of alerts, with its scope, and returns one record that holds them all. `decode/2` takes the scope as well and refuses a record of the other one as `:unsupported_type`.

A fetch is scoped to an agency or to a stop, the one its alerts were asked for. The scope says nothing of what an alert affects: an alert of one agency's fetch can affect a route of another agency.

| | Scope `:agency` | Scope `:stop` |
| --- | --- | --- |
| Key | `agency/<agency id>` | `stop/<stop id>` |
| `type` | `gobusgo.agency.alerts.processed.v2` | `gobusgo.stop.alerts.processed.v2` |
| `subject` | The agency identifier | The stop identifier |
| `data` | `agencyId`, `alerts`, `fetchedAt`, `requestId` | `stopId`, `alerts`, `fetchedAt`, `requestId` |

A fetch without alerts clears its scope. A fetch holds at most 200 alerts, a `summary` is never blank, a `url` is an `http` or `https` address with a host (`AlertRecords.link?/1`), which a page links as it is, and each entry of `affects` names something; `build/1` raises on a fetch that breaks one of these rules, and `decode/2` refuses it. An alert always holds every key below.

| Field | Can be `null` | Meaning |
| --- | --- | --- |
| `id` | No | The alert |
| `summary` | No | What the alert says in a line |
| `description` | Yes | The rest of its text, line breaks included |
| `url` | Yes | An address that tells more |
| `creationTimeMs` | Yes | When the alert was made; `null` where the source does not say. A page lists a current alert without one after the dated ones |
| `activeWindows` | No | When the alert applies, each window a `fromMs` and a `toMs`; a `null` `fromMs` is a window that has always been open, and a `null` `toMs` one that stays open |
| `affects` | No | What the alert applies to, each entry an `agencyId`, a `routeId`, and a `stopId`, each `null` where the entry does not name one |

- **No window means active.** An alert whose `activeWindows` is empty is active for as long as it is published.
- **An identifier need not be stable.** A later fetch can give the same alert another identifier, so nothing is kept under one across fetches.
- **A route and no stop** is the route as a whole, at every stop. **A route and a stop** is that route at that stop, and neither the route elsewhere nor the stop's other routes. **A stop and no route** is the stop, for every route that serves it. **An agency alone** is the agency as a whole.

## Alert views

The application starts two fetch views over the alert records. Every record of the topic goes to both, and each passes over the other scope's.

| View | Records | Bound | Expiry |
| --- | --- | --- | --- |
| `Gobusgo.Transit.AgencyAlertView` | `{AlertRecords, :agency}` | 64 agencies | None |
| `Gobusgo.Transit.StopAlertView` | `{AlertRecords, :stop}` | 2,000 stops | 40 minutes, the age at which the arrivals view drops a fetch ("Arrivals view") |

A reader that joins the two takes the agency view's fetches and then the stop view's. That order settles which text a page shows of an alert that two fetches of the same time hold: the last one, the stop's.

## Route records

`Gobusgo.Transit.RouteRecords.build/1` takes one fetch of one agency's routes and returns one record that holds them all.

| | Routes |
| --- | --- |
| Key | `routes/<agency id>` |
| `type` | `gobusgo.agency.routes.processed.v2` |
| `subject` | The agency identifier |
| `data` | `agencyId`, `routes` (each `id`, `agencyId`, `shortName`, `longName`, `color`), `fetchedAt`, `requestId` |

- The routes are in identifier order, each identifier once. The agency that lists a route is read from the route view, never from the identifier.
- A route's own `agencyId` is the agency whose route it is, by which a page finds the agency's name. `shortName`, `longName`, and `color` are `null` where the source has none.
- A `color` is six hexadecimal digits with no `#`; `build/1` raises on another text, and `decode/1` refuses it. `RouteRecords.color?/1` is the rule, by which a processor judges what a source sends.

The application starts one fetch view over these records, registered as `Gobusgo.Transit.RouteView`, for at most 64 agencies.

## Route path records

`Gobusgo.Transit.RoutePathRecords.build/1` takes one fetch of one route's lines and directions and returns one record.

| | Route path |
| --- | --- |
| Key | `route-paths/<route id>` |
| `type` | `gobusgo.route.path.processed.v2` |
| `subject` | The route identifier |
| `data` | `routeId`, `polylines` (each `points`), `directions` (each `id`, `name`, `stopIds`, `polylines`), `fetchedAt`, `requestId` |

- A polyline's `points` is a Google-encoded string, and the route's own `polylines` stand beside those of its directions. Every one decodes, and a route path holds at most 2,000 together, `TripPath.polyline_count_max/0`; `build/1` raises otherwise, and `decode/1` refuses the record. Both read each line once with `Gobusgo.Polyline.valid?/1` and decode none.
- A direction is one way the route runs: the stops it serves in order and the lines it follows. Its `id` and `name` are `null` where the source has none. A processor whose source groups stops in another way translates its groups into directions or leaves them out.
- `encoded_polylines/1` returns a decoded route path's lines, the route's own and then each direction's in the record's order. A trip's path is matched against the lines in this order, so every reader that matches takes them from this function.

The application starts one fetch view over these records, registered as `Gobusgo.Transit.RoutePathView`, for at most 5,000 routes. The path of a route no agency lists any more stays in the view; nothing removes it.

## Stop records

`Gobusgo.Transit.StopRecords.build/1` takes one fetch of one route's stops and returns one record that holds the stops the route serves and their parent stops.

| | Stops |
| --- | --- |
| Key | `route-stops/<route id>` |
| `type` | `gobusgo.route.stops.processed.v2` |
| `subject` | The route identifier |
| `data` | `routeId`, `stops` and `parentStops` (each stop `id`, `name`, `lat`, `lon`, `code`, `direction`, `routeIds`), `fetchedAt`, `requestId` |

- `build/1` raises on a stop identifier that is empty or appears twice in `stops` and `parentStops` together, on a stop of `stops` whose `routeIds` leaves out the record's own route or names one twice, and on a parent stop whose `routeIds` names any; `decode/1` refuses each. `StopRecords.serving_routes?/2` is the rule for the `routeIds` of `stops`, by which a processor refuses what a source sends.
- `code` is the code riders know the stop by, and `direction` the compass direction vehicles travel in at the stop: `N`, `NE`, `E`, `SE`, `S`, `SW`, `W`, or `NW`. Each is `null` where the source has none.
- `routeIds` holds the routes that serve the stop, once each, in the order to list them.
- `parentStops` holds the stops no route serves directly that group stops of `stops`, such as the station of a platform. No map draws them. They are held because a stop search finds them by name.

## Stop view

`Gobusgo.Transit.StopView` holds the stops in memory, one entry per stop, and `Gobusgo.Transit.StopView.State` holds its rules.

- A fetch replaces its route's current one by the rules of `FetchView.State`. A stop is held for as long as the current fetch of some route lists it, as a stop or as a parent stop, so a stop every route drops is removed and no tombstone exists.
- A stop that several routes list has the values of the latest fetch that supplied it, with that fetch's `request_id` and `fetched_at`. When the route that supplied them drops the stop, the values stay until another route's fetch supplies it again.
- The view takes `:route_count_max` and `:stop_count_max`. The fetch of a route beyond the first is ignored, and a fetch that would hold more stops than the second is refused whole and logged.
- `current/1` returns every stop in identifier order, `stop/2` one stop, `stop_ids/1` the identifiers alone, `stop_count/1` their number, and `request_ids/1` the request of every fetch whose stops it holds, once each and sorted, which changes when a route's fetch switches (GOB-389). All five read the table and return nothing while the view is not running.
- A call that holds or removes at least one stop announces `{:stop_view_switched, view, change}` once to the processes that called `subscribe/1`. `change` holds `held_ids` and `removed_ids`, each identifier in one of them, so a subscriber reads the stops that changed and no others.

The application starts one view, registered as `Gobusgo.Transit.StopView`, for at most 5,000 routes and 100,000 stops. The stops of a route no agency lists any more stay in the view, as its path does.

## Schedule records

`Gobusgo.Transit.RouteScheduleRecords.build/1` takes one fetch of one route's schedule on one service date and returns one record that holds every trip of the route on that date.

| | Schedule |
| --- | --- |
| Key | `schedules/<route id>/<service date>` |
| `type` | `gobusgo.route.schedule.processed.v2` |
| `subject` | The route identifier |
| `data` | `routeId`, `serviceDate`, `serviceDayStartMs`, `stopIds`, `trips` (each `id`, `routeId`, `headsign`, `stopIndexes`, `arrivalS`, `departureS`, `arrivalEnabled`, `departureEnabled`), `fetchedAt`, `requestId` |

- `serviceDayStartMs` is the instant the stop times count from, and `arrivalS` and `departureS` are whole seconds from it, past 86,400 for a trip past midnight.
- `stopIds` names every stop the trips serve once, and a trip's stop times are five lists of one entry per stop time, in the order the trip serves them, with `stopIndexes` into `stopIds`. `build/1` makes the lists from the `stop_times` of each trip of the fetch.
- A trip's `routeId` and `headsign` are `null` where the source has none.

- **A trip appears once in a schedule.** A processor whose source describes a trip that repeats at a frequency publishes one trip per run, each with an identifier of its own.
- **Times never run backward along a trip.** A stop time departs at or after it arrives, and arrives at or after the stop before departs. A processor whose source leaves times out supplies them, in order.
- **A trip has a stop time, and at most 500**, `TripPath.stop_time_count_max/0`.

`build/1` raises on a schedule that breaks one of these three rules or holds a negative time, and `decode/1` refuses its record as `:schema_mismatch`, as it does a stop time with no arrival or departure and a stop index `stopIds` does not reach. `CompactSchedule.violation/1` holds the rules for both, and names the trip that breaks one.

`decode/1` returns the schedule packed by `Gobusgo.Transit.CompactSchedule`: `stop_ids` as a tuple, and per trip `stop_indexes` as unsigned 16-bit, `arrival_s` and `departure_s` as unsigned 32-bit, and `enabled_flags` as one byte per stop time, bit 0 for leaving and bit 1 for boarding. `CompactSchedule.stop_times/2` unpacks one trip to a map per stop time, `CompactSchedule.reduce_hops/3` reads a trip's hops one at a time, and `CompactSchedule.visits/2` reads a trip's stop times at one stop, by the index `CompactSchedule.fetch_stop_index/2` finds, and no other stop's. `build/1` raises on a route with more stops than a 16-bit index reaches, and `decode/1` refuses it.

## Route schedule view

`Gobusgo.Transit.RouteScheduleView` holds the decoded fetches in a table keyed `{route id, service date}`, and `Gobusgo.Transit.RouteScheduleView.State` holds its rules.

- **Current fetch.** Each route keeps the newest fetch of each of its three latest service dates. A later date makes the earliest leave, and an earlier date than all of them is ignored.
- **Reading.** `schedule/3` returns one route's fetch of one date, `request_id/3` the request of that fetch without reading the schedule, `schedules_on/2` every route's fetch of a date, `route_ids_on/2`, `service_dates/2`, and `held_dates/1` what is held without reading a schedule, and `counts/1` the totals. They read the table without calling the process, and return nothing while the view is not running.
- **Attempts.** `note_attempt/2` notes a date of a route that need not be fetched again, a recorded fetch or a date without service, in a second table, by the same three-date rule, and `known_dates/1` returns, per route, the dates held or attempted.
- **Announcement.** The view announces nothing. A vehicle page with a stop open in a region with no live arrival source reads it again every 30 seconds (`lib/gobusgo_web/live/AGENTS.md`, "Arrivals").
- **Start.** The view starts empty and holds nothing across a restart.

The application starts one view, registered as `Gobusgo.Transit.RouteScheduleView`, for at most 5,000 routes, the bound of the route path view.

Measured on 2026-11-08 with the 272 live schedules of 2026-11-07, a Saturday, applied to a view, when each trip also held its direction, block, service, and shape identifiers: 15,876 trips and 495,676 stop times took 11.0 MB of table memory, as `:ets.info(table, :memory)` reports it, and 7.2 MB of binaries outside the table, which that count leaves out, about 37 bytes per stop time together. The published records were 16.5 MB together. A weekday's estimated 700,000 stop times would take about 26 MB. The three service dates the view holds took 55 MB together for that Saturday's schedules, 33.0 MB in the table and 21.6 MB of binaries outside it, so on a weekday it holds about 78 MB.

Measured on 2026-12-24 with 264 stored schedules of 93 routes, 22,185 trips, in the form above: 12.3 MB in the table and 4.2 MB of binaries outside it. A decoded string longer than 64 bytes is a slice of its record's value and keeps the whole value in memory, so a processor whose identifiers or headsigns are that long adds the size of its records to these figures.

## Stop departures

`Gobusgo.Transit.StopDepartures.next/1` gives a stop's next departures by the schedules of the routes that serve it, and is pure (GOB-569). `GobusgoWeb.TransitQuery.stop_answer/2` calls it in a region with no live arrival source, for the vehicle page and the MCP `arrivals` tool. It takes the stop's identifier, the routes that serve it, what the route schedule view holds of them for the day before `today`, for `today`, and for the day after it, `today` itself, which is the date in the region's zone, the time, and the most departures to give, at most 100.

| `kind` | What it says | Beside it |
| --- | --- | --- |
| `:departures` | Departures are left today | `departures`, the soonest first, at least one |
| `:first_tomorrow` | None is left today, and tomorrow has one | `departure`, the first of tomorrow's service date |
| `:none_left` | None is left today and tomorrow has none, though today can have had some | |
| `:not_held` | A schedule the answer needs is not held | |
| `:no_route` | No route serves the stop, such as a station whose platforms the trips call at | |

A departure has `trip_id`, `route_id`, `headsign`, which can be `nil`, `time_ms`, the instant in Unix milliseconds, and `service_date`, the date its trip starts on.

- **A departure is a visit riders can board.** A trip's final stop time is left out by its position, since a source can let riders board there, and so is a stop time where they cannot board. A trip that serves the stop twice is listed at each visit.
- **Its time is the one a live arrival is shown with** (`GobusgoWeb.StopArrivals`): the arrival, or the departure where riders cannot arrive. One whose time has passed is left out.
- **The departures left today are of today's service date and yesterday's**, so a bus of today's service date that calls after midnight is listed before midnight, and one of tomorrow's is not.
- **An answer is given only when no missing schedule can change it.** A list that lacks a route misleads a rider, so a route without today's schedule makes the answer `:not_held` whatever the others have. So does one without yesterday's, at every hour, since the records put no bound on how long after midnight a trip runs. Tomorrow's is needed only once none is left today, and a route without it makes the answer `:not_held` then. A schedule without trips is held.
- **A trip that two routes' schedules list is given under each** of the two that serves the stop.

## Trip paths

The vehicle page moves a vehicle along its trip's path (GOB-238). The path is built from what the route path view, the stop view, and the route schedule view hold, with no request to a source (decided in GOB-238).

`Gobusgo.Transit.TripPath` builds the paths of one route's trips and is pure. It takes the route's polylines, its own and its directions', the stops' positions, and each trip's stop times as `CompactSchedule.stop_times/2` returns them. For each two consecutive stops it takes the shortest stretch of one polyline that passes within 45 m of the first stop and then, further along, within 45 m of the second, no longer than 2.5 times the straight distance plus 150 m; where none fits, a straight line joins the stops. A stretch is chosen among the passes of each polyline near each stop, so a road the route runs both ways keeps the trip's direction and a loop's last stop lands at the end of the path. A trip any of whose stops the stop view lacks has no path.

A path is encoded as it is built: `points` in the encoded polyline format, and `stops` as three numbers per stop in the same format's number encoding, `Gobusgo.Polyline.encode_integers/1`: the distance since the stop before in meters, the arrival since the stop before's arrival in seconds, and the departure after the arrival. A distance is the sum of the haversine distances `Gobusgo.Math.Geodesy.distance_meters/2` gives between the rounded points, on its sphere of radius 6,371,008.8 m, so a reader that decodes the points and measures them the same way finds each stop where its distance says. `TripPath.decode/1` reads one back. The fixture `test/fixtures/one_bus_away/trip_path/encoded_loop.json` holds the encoded path of a trip of the loop route `1_7994`; an ExUnit test pins it to the builder's output, and the conformance suite's `tools/conformance/tests/trip_path.test.mjs` decodes it with `assets/js/core/trip_path.js` and with its Rust port, `core/gobusgo-core/src/trip_path.rs`, through the WebAssembly binding, and refuses each case of `refusals.json` beside it with its message; `cargo test` runs the same cases against the Rust (GOB-426).

Measured on 2026-11-09 over the newest stored path and schedule of each of 221 routes, 15,141 trips: 492,407 of 500,925 stop pairs matched a polyline (98.3%; the prototype in GOB-238 found 98.4% of 37,910 King County Metro pairs), every trip had a path, and a path encoded to 1.2 KB at the middle, 2.2 KB at the 90th percentile, and 7.3 KB at most. A trip took 0.7 ms at the middle, 2.4 ms at the 90th percentile, and 11 ms at most to build and encode on a development machine, and the slowest route built its 131 trips in 176 ms.

`Gobusgo.Routing.Snapshots.TripPaths` also builds every trip's path of a service date with `TripPath.build_route`, one path per stop sequence, into the per-route shards of the routing snapshot (`lib/gobusgo/routing/AGENTS.md`, GOB-357).

The vehicle page reads a trip's path from those shards alone and the server serves no trip path of its own: a trip whose service date has no manifest entry, whose route has no shard, or that its shard lacks has no path, and its vehicle is drawn at its report, or at its prediction without a path, as a vehicle on no trip is.
