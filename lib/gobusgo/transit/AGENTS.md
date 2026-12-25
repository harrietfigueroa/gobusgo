# Transit

`lib/gobusgo/transit/`, the namespace `Gobusgo.Transit`, holds what the application's datasets have in common whatever source they come from: the fetch view, which keeps the latest fetch of each identifier of one dataset in memory, the agency, route, route path, stop, and schedule records with the views that hold them, the packed form a schedule is held in, and the paths of trips. The names, docs, and comments here are contract level (the root `AGENTS.md`, "Naming across implementation levels"): they speak of a dataset, its records module, and an identifier, and name no source.

## Files

- `agency_records.ex`, `Gobusgo.Transit.AgencyRecords`, owns the agency records' topic, keys, and types, and builds and decodes them; it is pure.
- `agency_view.ex`, `Gobusgo.Transit.AgencyView`, owns the agency view's process and its table, and announces the switches.
- `agency_view/state.ex`, `Gobusgo.Transit.AgencyView.State`, holds the rules that decide which fetch of each feed is current and how the feeds are merged, and is pure.
- `compact_schedule.ex`, `Gobusgo.Transit.CompactSchedule`, holds the types of a schedule and packs one into the form the route schedule view holds; it is pure.
- `fetch_view.ex`, `Gobusgo.Transit.FetchView`, owns a view's process and its two tables, the fetches and the attempts, and announces the switches.
- `fetch_view/state.ex`, `Gobusgo.Transit.FetchView.State`, holds the rules that decide which fetch is current and which attempts are kept, and is pure.
- `route_path_records.ex`, `Gobusgo.Transit.RoutePathRecords`, owns the route path records' topic, keys, and type, builds and decodes them, and lists a route path's lines in one order; it is pure.
- `route_records.ex`, `Gobusgo.Transit.RouteRecords`, owns the route records' topic, keys, and type, and builds and decodes them; it is pure.
- `route_schedule_records.ex`, `Gobusgo.Transit.RouteScheduleRecords`, owns the schedule records' topic, keys, and type, and builds and decodes them; it is pure.
- `route_schedule_view.ex`, `Gobusgo.Transit.RouteScheduleView`, owns the route schedule view's process and its two tables, the schedules and the attempts.
- `route_schedule_view/state.ex`, `Gobusgo.Transit.RouteScheduleView.State`, holds the rules that decide which schedules are current and which attempts are kept, and is pure.
- `stop_records.ex`, `Gobusgo.Transit.StopRecords`, owns the stop records' topic, keys, and type, and builds and decodes them; it is pure.
- `stop_view.ex`, `Gobusgo.Transit.StopView`, owns the stop view's process and its table, and announces the switches.
- `stop_view/state.ex`, `Gobusgo.Transit.StopView.State`, holds the rules that decide which stops are held and which fetch each one's values come from, and is pure.
- `trip_path.ex`, `Gobusgo.Transit.TripPath`, builds the paths of a route's trips from its lines, its stops' positions, and the trips' stop times, and is pure.

## Fetch view

A fetch view serves a dataset whose every fetch is whole in one record, so a fetch is current as soon as its record is applied and no view holds a partial fetch. A view is a process registered under a name and a table of the same name; the name belongs to no module. `Gobusgo.Application` starts the views, and the area file of a dataset holds its view's name, records module, and bounds.

- **Records module.** A view takes its dataset's records module in `:records`. That module's `decode/1` returns the fetch with its `:id`, `:request_id`, and `:fetched_at` beside the dataset's own fields, and `{:error, :unsupported_type}` for the record of another dataset on the same topic, which the view passes over without counting it. Any other error is a skipped value, and is counted.
- **Current fetch.** A fetch replaces its identifier's current one unless it is the same request or older. A fetch with the same fetch time and another request identifier replaces it. The fetch of an identifier beyond the view's bound, `:id_count_max`, is ignored.
- **Reading.** `current/1` returns every fetch in identifier order, `current_fetch/2` one identifier's, `request_id/2` the request identifier of one identifier's fetch, and `fetch_times/1` the fetch time of each identifier, the last two without reading the rest of a fetch. They read the table without calling the process, so a reader sees a whole fetch or the one before it, and return nothing while the view is not running.
- **Attempts.** `note_attempt/2` tells the view that a fetch of an identifier was recorded, and `attempt_times/1` returns the later of each identifier's fetch time and attempt time, so a schedule that reads it waits as long after a response that does not process as after a fetch the view holds. A fetch put at or after an attempt clears it. At most as many attempts are kept as the view holds identifiers, the earliest leaving first.
- **Expiry.** A view started with `:fetch_age_ms_max` drops a fetch, and an attempt, once it is older than that: each `apply_records/2` call first removes what has expired by the view's clock, and ignores a record of a fetch that old, so records applied again bring back nothing that has expired. A view that receives no records keeps what it holds, so a reader that needs a fresh fetch judges it by its `fetched_at`. A view started without it keeps every fetch.
- **Announcement.** A call in which the current fetch of at least one identifier changes or expires announces `{:fetch_view_switched, view}` once, after the table holds the new fetches, to the processes that called `subscribe/1`.
- **Shared topics.** `apply_records/2` is the form a topic's subscriber calls for one view, and `apply_records_to_each/2` the form for a topic that several datasets share, which hands every record to each of their views.
- **Start.** A view starts empty and holds nothing across a restart.

Per `apply_records/2` call the view logs `debug` `Fetch view switched` with `view`, `id_count`, and `expired_count`; `warning` `Fetch view skipped invalid records` with `view` and `invalid_count`; and `warning` `Fetch view switch not announced` with `view` and `reason` when the announcement could not be sent.

## Agency records

A feed is one source's set of agencies, published whole by each fetch. `Gobusgo.Transit.AgencyRecords.build/1` takes one fetch of one feed, with the feed identifier and the CloudEvent `source` the processor gives, and returns one record per agency and one manifest. Every record goes to the topic `transit.agencies.state`.

| Record | Key | `type` | `subject` | `data` |
| --- | --- | --- | --- | --- |
| Agency | `agency/<feed id>/<agency id>` | `gobusgo.agency.processed.v2` | The agency identifier | `agency` (`id`, `name`, `url`, `timezone`, `coverage` with `lat`, `lon`, `latSpan`, `lonSpan`), `feedId`, `fetchedAt`, `requestId` |
| Manifest | `manifest/<feed id>` | `gobusgo.agency.fetch.completed.v2` | The feed identifier | `agencyIds` (sorted), `feedId`, `fetchedAt`, `requestId` |

- An event's `id` is `<requestId>/<key>` and its `time` the fetch time, so the records are a pure function of the fetch and a repeated run publishes the same bytes.
- A feed identifier is a non-empty string without `/`, so two feeds never share a key. `build/1` asserts it and `decode/1` refuses a record that breaks it.
- An agency identifier is opaque and unique within an instance, across feeds; a processor whose source scopes identifiers to a feed prefixes them.
- `coverage` is required: a processor derives it where its source has none.
- The agency records are published before the manifest. The manifest completes a fetch and is the source of its membership: an agency absent from `agencyIds` is gone from the feed.

## Agency view

`Gobusgo.Transit.AgencyView` holds the agencies of each feed's latest complete fetch in memory, and the REST API and the pages read it. A view is a process registered under a name and a table of the same name, started with the publish-subscribe server it announces on; the application starts one named `Gobusgo.Transit.AgencyView` on `Gobusgo.PubSub`.

- **Applying.** `apply_records/2` takes record values and applies them in order. A value `AgencyRecords.decode/1` rejects is skipped and counted.
- **Current fetch.** A fetch is complete when its manifest and every agency the manifest names have been applied, in either order. A feed switches to a complete fetch in one step and every other feed keeps its own, so a reader sees a whole fetch or the one before it. A record is ignored when its fetch is its feed's current one or older than it; a fetch with the same fetch time and another request identifier replaces it.
- **Bounds.** At most 32 feeds are kept, a feed counting from its first record, and a record of a feed beyond them is ignored. At most 8 incomplete fetches of a feed are held, the oldest forgotten first, each with at most 1,000 agencies. A switch forgets every held fetch of the feed older than its new current one.
- **Reading.** `current/1` returns the feeds' current fetches merged into one, the agencies in identifier order, with the request identifier and the fetch time of the newest fetch, and of two with one fetch time those of the greater request identifier. With one feed it is that feed's fetch. `current_fetch/2` returns one feed's own fetch, which a source that asks about its own agencies reads. `request_ids/1` returns each feed's request identifier and is the identity of what `current/1` returns, since a switch of a feed other than the newest leaves the merged request identifier as it is. All three read the table without calling the process, and return nothing before a fetch is complete and while the view is not running.
- **One agency in two feeds.** This is a processor's error, since the identifiers are unique within an instance. The merged fetch holds the agency once, as the feed whose identifier sorts first names it, whatever the order of the fetches, and each feed's own fetch keeps its own.
- **Announcement.** A call in which the current fetch of at least one feed changes announces `{:agency_view_switched, view}` once, after the table holds the new fetches, to the processes that called `subscribe/1`. A fetch that is held or ignored announces nothing.
- **Start.** The view starts empty and holds nothing across a restart.

Per `apply_records/2` call the view logs `info` `Agency view switched` once per feed that switched, with `feed_id`, `request_id`, `fetched_at`, and `agency_count`; `warning` `Agency view skipped invalid records` with `invalid_count`; and `warning` `Agency view switch not announced` with `reason` when the announcement could not be sent.

## Route records

`Gobusgo.Transit.RouteRecords.build/1` takes one fetch of one agency's routes, with the CloudEvent `source` the processor gives, and returns one record that holds them all.

| | Routes |
| --- | --- |
| Topic | `transit.routes.state` |
| Key | `routes/<agency id>` |
| `type` | `gobusgo.agency.routes.processed.v2` |
| `subject` | The agency identifier |
| `data` | `agencyId`, `routes` (each `id`, `agencyId`, `shortName`, `longName`, `color`), `fetchedAt`, `requestId` |

- The event's `id` is `<requestId>/<key>` and its `time` the fetch time, so the record is a pure function of the fetch and a repeated run publishes the same bytes.
- The routes are in identifier order. A route identifier is opaque: the agency that lists a route is read from the route view, never from the identifier.
- `shortName`, `longName`, and `color` are `null` where the source has none.
- A fetch is whole in its one record, so there is no manifest. An agency's newest record replaces its earlier one in the view, so a route the agency drops leaves with it.

The application starts one fetch view over these records, registered as `Gobusgo.Transit.RouteView`, for at most 64 agencies, and the in-process publisher hands it the topic's records.

## Route path records

`Gobusgo.Transit.RoutePathRecords.build/1` takes one fetch of one route's lines and directions, with the CloudEvent `source` the processor gives, and returns one record.

| | Route path |
| --- | --- |
| Topic | `transit.route-paths.state` |
| Key | `route-paths/<route id>` |
| `type` | `gobusgo.route.path.processed.v2` |
| `subject` | The route identifier |
| `data` | `routeId`, `polylines` (each `points`), `directions` (each `id`, `name`, `stopIds`, `polylines`), `fetchedAt`, `requestId` |

- The event's `id` and `time` follow the route record's rule, and so does the replacement of an earlier fetch.
- A polyline's `points` is a Google-encoded string, and the route's own `polylines` stand beside those of its directions.
- A direction is one way the route runs: the stops it serves in order and the lines it follows. Its `id` and `name` are `null` where the source has none. A processor whose source groups stops in another way translates its groups into directions or leaves them out.
- `encoded_polylines/1` returns a decoded route path's lines, the route's own and then each direction's in the record's order. A trip's path is matched against the lines in this order, so every reader that matches takes them from this function.

The application starts one fetch view over these records, registered as `Gobusgo.Transit.RoutePathView`, for at most 5,000 routes, and the in-process publisher hands it the topic's records. The path of a route no agency lists any more stays in the view; nothing removes it.

## Stop records

`Gobusgo.Transit.StopRecords.build/1` takes one fetch of one route's stops, with the CloudEvent `source` the processor gives, and returns one record that holds the stops the route serves and their parent stops.

| | Stops |
| --- | --- |
| Topic | `transit.stops.state` |
| Key | `route-stops/<route id>` |
| `type` | `gobusgo.route.stops.processed.v2` |
| `subject` | The route identifier |
| `data` | `routeId`, `stops` and `parentStops` (each stop `id`, `name`, `lat`, `lon`, `code`, `direction`, `routeIds`), `fetchedAt`, `requestId` |

- The event's `id` and `time` follow the route record's rule, and so does the replacement of an earlier fetch.
- A stop identifier is opaque and unique within an instance. `decode/1` rejects a record in which one is empty or appears twice in `stops` and `parentStops` together.
- `code` is the code riders know the stop by, and `direction` the compass direction vehicles travel in at the stop: `N`, `NE`, `E`, `SE`, `S`, `SW`, `W`, or `NW`. Each is `null` where the source has none. The map turns a stop's sign and sets it at the curb by those eight values; `decode/1` accepts any text, which the stop view of the page shows as it is.
- `routeIds` names every route that serves the stop directly, once each, in the order to list them: the record's own route and every other. The stop view takes a stop's values whole from one route's record, so a record that named its own route alone would hide the stop from a map drawn for another of its routes.
- `parentStops` holds the stops no route serves directly that group stops of `stops`, such as the station of a platform, and their `routeIds` is empty, so no map draws them. They are held because a stop search finds them by name.

## Stop view

`Gobusgo.Transit.StopView` holds the stops in memory, one entry per stop, and `Gobusgo.Transit.StopView.State` holds its rules.

- A fetch replaces its route's current one by the rules of `FetchView.State`. A stop is held for as long as the current fetch of some route lists it, as a stop or as a parent stop, so a stop every route drops is removed and no tombstone exists.
- A stop that several routes list has the values of the latest fetch that supplied it, with that fetch's `request_id` and `fetched_at`. When the route that supplied them drops the stop, the values stay until another route's fetch supplies it again.
- The view takes `:route_count_max` and `:stop_count_max`. The fetch of a route beyond the first is ignored, and a fetch that would hold more stops than the second is refused whole and logged.
- `current/1` returns every stop in identifier order, `stop/2` one stop, `stop_ids/1` the identifiers alone, `stop_count/1` their number, and `request_ids/1` the request of every fetch whose stops it holds, once each and sorted, which changes when a route's fetch switches (GOB-389). All five read the table and return nothing while the view is not running.
- A call that holds or removes at least one stop announces `{:stop_view_switched, view, change}` once to the processes that called `subscribe/1`. `change` holds `held_ids` and `removed_ids`, each identifier in one of them, so a subscriber reads the stops that changed and no others.

The application starts one view, registered as `Gobusgo.Transit.StopView`, for at most 5,000 routes and 100,000 stops, and the in-process publisher hands it the topic's records. The stops of a route no agency lists any more stay in the view, as its path does.

## Schedule records

`Gobusgo.Transit.RouteScheduleRecords.build/1` takes one fetch of one route's schedule on one service date, with the CloudEvent `source` the processor gives, and returns one record that holds every trip of the route on that date.

| | Schedule |
| --- | --- |
| Topic | `transit.schedules.state` |
| Key | `schedules/<route id>/<service date>` |
| `type` | `gobusgo.route.schedule.processed.v2` |
| `subject` | The route identifier |
| `data` | `routeId`, `serviceDate`, `serviceDayStartMs`, `stopIds`, `trips` (each `id`, `routeId`, `headsign`, `stopIndexes`, `arrivalS`, `departureS`, `arrivalEnabled`, `departureEnabled`), `fetchedAt`, `requestId` |

- The event's `id` and `time` follow the route record's rule, and so does the replacement of an earlier fetch of the same route and date.
- `stopIds` names every stop the trips serve once, and a trip's stop times are five lists of one entry per stop time, in the order the trip serves them, with `stopIndexes` into `stopIds`.
- A trip's `routeId` and `headsign` are `null` where the source has none.

A processor gives `build/1` a fetch that meets these rules, on which the routing snapshots, the trip paths, and the pages' matching of a vehicle to its trip depend:

- **The calendar is applied.** Every trip in a schedule runs on its service date, with calendar exceptions applied. No reader reads a calendar.
- **A trip appears once.** A trip identifier appears once in a schedule. A processor whose source describes a trip that repeats at a frequency publishes one trip per run, each with an identifier of its own.
- **Every stop time is complete.** It has an arrival and a departure, in whole seconds from the start of the service day, past 86,400 for a trip past midnight. A processor whose source leaves times out supplies them.
- **One start per service date.** `serviceDayStartMs` is the instant the stop times count from, in milliseconds since the Unix epoch. Every schedule of one service date has the same one, which `Gobusgo.Routing.Timetable` asserts, and it is the same instant as the `serviceDateMs` of the vehicles and arrivals of that date, by which a page finds a trip's service date. Two dates' starts are 23 or 25 hours apart across a change of daylight saving time.
- **A trip names its owner.** A trip's own `routeId` names the route that owns it. The schedule of a route may list a trip another route owns, so one trip can be in two routes' schedules; the timetable keeps the listing of the owner (`lib/gobusgo/routing/AGENTS.md`, "Format, version 2").

`decode/1` refuses a stop time with no arrival or departure, a negative time, and a stop index `stopIds` does not reach, as `:schema_mismatch`. It does not check the other rules.

`decode/1` returns the schedule packed by `Gobusgo.Transit.CompactSchedule`: `stop_ids` as a tuple, and per trip `stop_indexes` as unsigned 16-bit, `arrival_s` and `departure_s` as unsigned 32-bit, and `enabled_flags` as one byte per stop time, bit 0 for leaving and bit 1 for boarding. `CompactSchedule.stop_times/2` unpacks one trip to a map per stop time, and `CompactSchedule.reduce_hops/3` reads a trip's hops one at a time. A route with more stops than a 16-bit index reaches decodes as `:schema_mismatch`.

## Route schedule view

`Gobusgo.Transit.RouteScheduleView` holds the decoded fetches in a table keyed `{route id, service date}`, and `Gobusgo.Transit.RouteScheduleView.State` holds its rules.

- **Current fetch.** Each route keeps the newest fetch of each of its three latest service dates. A later date makes the earliest leave, and an earlier date than all of them is ignored.
- **Reading.** `schedule/3` returns one route's fetch of one date, `schedules_on/2` every route's fetch of a date, `route_ids_on/2`, `service_dates/2`, and `held_dates/1` what is held without reading a schedule, and `counts/1` the totals. They read the table without calling the process, and return nothing while the view is not running.
- **Attempts.** `note_attempt/2` notes a date of a route that need not be fetched again, a recorded fetch or a date without service, in a second table, by the same three-date rule, and `known_dates/1` returns, per route, the dates held or attempted.
- **Announcement.** The view announces nothing; no reader subscribes yet.
- **Start.** The view starts empty and holds nothing across a restart.

The application starts one view, registered as `Gobusgo.Transit.RouteScheduleView`, for at most 5,000 routes, the bound of the route path view, and the in-process publisher hands it the topic's records.

Measured on 2026-11-08 with the 272 live schedules of 2026-11-07, a Saturday, applied to a view, when each trip also held its direction, block, service, and shape identifiers: 15,876 trips and 495,676 stop times took 11.0 MB of table memory, as `:ets.info(table, :memory)` reports it, and 7.2 MB of binaries outside the table, which that count leaves out, about 37 bytes per stop time together. The published records were 16.5 MB together. A weekday's estimated 700,000 stop times would take about 26 MB. The three service dates the view holds took 55 MB together for that Saturday's schedules, 33.0 MB in the table and 21.6 MB of binaries outside it, so on a weekday it holds about 78 MB.

Measured on 2026-12-24 with 264 stored schedules of 93 routes, 22,185 trips, in the form above: 12.3 MB in the table and 4.2 MB of binaries outside it. A decoded string longer than 64 bytes is a slice of its record's value and keeps the whole value in memory, so a processor whose identifiers or headsigns are that long adds the size of its records to these figures.

## Trip paths

The vehicle page moves a vehicle along its trip's path (GOB-238). The path is built from what the route path view, the stop view, and the route schedule view hold, with no request to a source (decided in GOB-238).

`Gobusgo.Transit.TripPath` builds the paths of one route's trips and is pure. It takes the route's polylines, its own and its directions', the stops' positions, and each trip's stop times as `CompactSchedule.stop_times/2` returns them. For each two consecutive stops it takes the shortest stretch of one polyline that passes within 45 m of the first stop and then, further along, within 45 m of the second, no longer than 2.5 times the straight distance plus 150 m; where none fits, a straight line joins the stops. A stretch is chosen among the passes of each polyline near each stop, so a road the route runs both ways keeps the trip's direction and a loop's last stop lands at the end of the path. A trip any of whose stops the stop view lacks has no path.

A path is encoded as it is built: `points` in the encoded polyline format, and `stops` as three numbers per stop in the same format's number encoding, `Gobusgo.Polyline.encode_integers/1`: the distance since the stop before in meters, the arrival since the stop before's arrival in seconds, and the departure after the arrival. A distance is the sum of the haversine distances `Gobusgo.Math.Geodesy.distance_meters/2` gives between the rounded points, on its sphere of radius 6,371,008.8 m, so a reader that decodes the points and measures them the same way finds each stop where its distance says. `TripPath.decode/1` reads one back. The fixture `test/fixtures/one_bus_away/trip_path/encoded_loop.json` holds the encoded path of a trip of the loop route `1_7994`; an ExUnit test pins it to the builder's output, and the conformance suite's `tools/conformance/tests/trip_path.test.mjs` decodes it with `assets/js/core/trip_path.js` and with its Rust port, `core/gobusgo-core/src/trip_path.rs`, through the WebAssembly binding, and refuses each case of `refusals.json` beside it with its message; `cargo test` runs the same cases against the Rust (GOB-426).

Measured on 2026-11-09 over the newest stored path and schedule of each of 221 routes, 15,141 trips: 492,407 of 500,925 stop pairs matched a polyline (98.3%; the prototype in GOB-238 found 98.4% of 37,910 King County Metro pairs), every trip had a path, and a path encoded to 1.2 KB at the middle, 2.2 KB at the 90th percentile, and 7.3 KB at most. A trip took 0.7 ms at the middle, 2.4 ms at the 90th percentile, and 11 ms at most to build and encode on a development machine, and the slowest route built its 131 trips in 176 ms.

`Gobusgo.Routing.Snapshots.TripPaths` also builds every trip's path of a service date with `TripPath.build_route`, one path per stop sequence, into the per-route shards of the routing snapshot (`lib/gobusgo/routing/AGENTS.md`, GOB-357).

The vehicle page reads a trip's path from those shards alone and the server serves no trip path of its own: a trip whose service date has no manifest entry, whose route has no shard, or that its shard lacks has no path, and its vehicle is drawn at its report, or at its prediction without a path, as a vehicle on no trip is.
