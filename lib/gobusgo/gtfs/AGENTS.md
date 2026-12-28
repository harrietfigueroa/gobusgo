# GTFS integration

`lib/gobusgo/gtfs/`, the namespace `Gobusgo.Gtfs`, reads static GTFS feeds: an agency's routes, stops, and schedules, published as one zip archive of text files. It holds the table of the feeds, the readers of an archive and of its files, the rules for which services run on a date and when a service day starts, and the reading of a feed's trips with their stops and times, and of its agency, routes, and stops as the records of `lib/gobusgo/transit/AGENTS.md` have them. Nothing fetches a feed yet, and nothing in the application calls this code.

## Documentation sources

- GTFS Schedule reference, with the file requirements the CSV reader follows and the rules of agencies, routes, stops, calendars, trips, and stop times: <https://gtfs.org/documentation/schedule/reference/> (revised 2026-11-26, checked 2026-12-27)
- The zip format, PKWARE's APPNOTE: <https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT> (checked 2026-12-27)

Where each feed's address comes from is cited beside it in `feeds.ex`.

## Files

- `feeds.ex`, `Gobusgo.Gtfs.Feeds`, is the table of the feeds. Pure.
- `feed_files.ex`, `Gobusgo.Gtfs.FeedFiles`, names the files that are read, bounds them, and expands them into a temporary directory for as long as a function reads them.
- `zip_reader.ex`, `Gobusgo.Gtfs.ZipReader`, expands named members of an untrusted archive into a directory.
- `zip_directory.ex`, `Gobusgo.Gtfs.ZipDirectory`, reads an archive's directory and decides whether its members may be expanded. Pure.
- `csv.ex`, `Gobusgo.Gtfs.Csv`, reads the rows of one file. Pure.
- `service_calendar.ex`, `Gobusgo.Gtfs.ServiceCalendar`, reads a feed's calendar and gives the services that run on a date. Pure.
- `service_days.ex`, `Gobusgo.Gtfs.ServiceDays`, gives the service dates wanted at a moment and the instant each starts, and checks a feed's time zone. Pure.
- `trips.ex`, `Gobusgo.Gtfs.Trips`, reads a feed's trips and refuses a feed that repeats them at a frequency. Pure.
- `stop_times.ex`, `Gobusgo.Gtfs.StopTimes`, reads the stops each trip serves and the times of the trips that are wanted. Pure.
- `identifiers.ex`, `Gobusgo.Gtfs.Identifiers`, makes every identifier a feed's records are published under. Pure.
- `agency.ex`, `Gobusgo.Gtfs.Agency`, reads a feed's one agency. Pure.
- `routes.ex`, `Gobusgo.Gtfs.Routes`, reads a feed's routes and checks that every trip runs on one. Pure.
- `stops.ex`, `Gobusgo.Gtfs.Stops`, reads the stops of each route with their stations, and the box they cover. Pure.
- `references.ex`, `Gobusgo.Gtfs.References`, checks that what one file names stands in another, and gives the line where it does not. Pure.

`test/support/zip_fixture.ex` builds the archives of the tests, the broken ones included. No fixture is an agency's file or an excerpt of one.

## Feeds

`Feeds.all/0` lists three feeds, and `Feeds.feed/1` returns one by its identifier: `fairfax` (Fairfax Connector), `art` (Arlington Transit), and `vre` (Virginia Railway Express). Each holds the address, the hosts a redirect may lead to, and the format, one zip archive of the schedule. None needs a key.

- **The identifier is the provider's** in `Gobusgo.Credits.TransitProviders`, and a test fails when a feed names no listed provider. The table does not say whether a feed runs: the provider's entry decides that (`lib/gobusgo/AGENTS.md`, "Credits"), and none of the three names a `source_family`, so none is served.
- **Fairfax Connector's address redirects** with a 307 to another path of its own host.
- **vre.org refuses automated requests**, so no agent fetches its pages. The feed is on another host, gtfs.vre.org.

## Reading a feed

```elixir
request = %{feed_id: "art", archive: {:file, path}, parent_directory: System.tmp_dir!()}

FeedFiles.with_files(request, fn files ->
  table = %{
    name: "stops.txt",
    chunks: FeedFiles.chunks(files["stops.txt"]),
    required_columns: ["stop_id", "stop_name"],
    optional_columns: ["parent_station"]
  }

  Csv.reduce_rows(table, %{}, fn row, names ->
    {:ok, Map.put(names, row["stop_id"], row["stop_name"])}
  end)
end)
```

`with_files/2` returns `{:ok, result}` with what the function returned, or `{:error, reason}` for an archive it refused. The archive is `{:file, path}` or `{:memory, binary}`.

**The files.** `FeedFiles.names/0` lists the nine that are read: agency, calendar, `calendar_dates`, frequencies, routes, shapes, `stop_times`, stops, and trips, each ending in .txt. Any other member is never expanded. A file the archive lacks has no entry in `files`, and a caller decides whether the feed can do without it.

**The directory.** A feed's files go to `gobusgo-gtfs-<feed id>` under the parent directory, which has to exist. The directory is removed when the function returns or raises. A killed process leaves it, and the feed's next run removes it before it expands anything. One run of a feed uses a parent directory at a time, since a second would remove the first one's files; two instances on one machine need a parent directory each.

## What an archive is refused for

Every refusal is a value, and each is described at the types of `ZipDirectory` and `ZipReader`. An archive is refused whole.

- **Before anything is expanded:** more than 64 members, a name that is empty, absolute, or leads out of its directory, one name twice, whether or not the member is read, and, among the files that are read, an encrypted one, one written in a way the reader does not know, one that states more than 256 MiB, or files that state more than 384 MiB together.
- **While a file is expanded:** an archive can state any size, so the bytes are counted as they are inflated, and the file is refused at the first piece past the size stated for it, which the bounds were checked against. Data that is cut short, does not inflate, or comes to another size or checksum than stated is refused as well.
- **Not supported:** an archive over several disks, ZIP64, which is needed from 4 GiB or 65,535 members on, and any compression but deflate.

The bounds leave room for a feed of 233 MB in nine files, the size a public validator gives for WMATA's bus feed.

## What a file is refused for

`Csv.reduce_rows/3` returns `{:error, %{file:, line:, reason:}}`, with the line counted from 1, for the reasons its `t:reason/0` lists. A reducer refuses a row with `{:error, reason}`, which comes back with the row's file and line.

- **Columns** are found by the names in the first line, exactly as GTFS spells them, in any order. A required column that is missing refuses the file. An empty field and a missing optional column are both `nil`.
- **A row is one line.** GTFS allows no line break within a value, so a quoted field that its line leaves open is refused there. A line is at most 64 KiB, so a file without line breaks is refused before it fills the memory.
- **A row has a field for each column**, and a file is UTF-8. A byte-order mark, CRLF or LF, and blank lines are accepted.
- **Spaces are kept.** Fairfax Connector's headsigns end in some, so `Csv.text/2` trims what a page shows, and an identifier is read as it stands.
- **Strings are copies**, so a caller that keeps one keeps nothing else of the file.

## Service dates

```elixir
%Region{time_zone: time_zone} = Config.region()
service_days = ServiceDays.wanted(DateTime.utc_now(), time_zone)

FeedFiles.with_files(request, fn files ->
  chunks = Map.new(files, fn {name, path} -> {name, FeedFiles.chunks(path)} end)

  with {:ok, calendar} <- ServiceCalendar.read(chunks) do
    for %{date: date, start_ms: start_ms} <- service_days do
      {date, start_ms, ServiceCalendar.active_service_ids(calendar, date)}
    end
  end
end)
```

- **Three dates are wanted**: the day before the date in the region's zone, that date, and the day after it, so the set moves at local midnight. A trip that runs past 24:00 belongs to the date it started on, which the day before holds.
- **A service day starts at noon minus 12 hours**, from which GTFS counts its times. That is an hour before midnight on the day the clocks go forward and an hour after it on the day they go back. `ServiceDays.wanted/2` gives each date its start once, in the region's zone, and every schedule of the date takes that one, whatever its feed (`lib/gobusgo/transit/AGENTS.md`, "What no code checks").
- **A feed's `agency_timezone` is checked and never used to reckon a time.** `ServiceDays.check_time_zone/2` accepts a zone in which every wanted date starts at the same instant, so Fairfax Connector's `US/Eastern` passes for `America/New_York`. It returns `{:error, reason}` for a zone with another offset on one of the dates, and for a name the database lacks.
- **The exceptions decide.** `calendar_dates.txt` adds a service to a date or removes it, over the weekly pattern of `calendar.txt` and outside its dates. Fairfax Connector removes its service `4` on 284 dates, which leaves it 10, and Virginia Railway Express's `S Schedule` is in `calendar_dates.txt` alone. A date can have no service.
- **A calendar is refused whole** for a feed with neither file, and, with the file and the line, for the reasons `ServiceCalendar` lists at its `t:reason/0`: a malformed date, dates in reverse, a day that is neither 0 nor 1, an unknown exception type, and a service with conflicting rows. A row that repeats another's values is accepted.

The time zone database is `Tz.TimeZoneDatabase`, passed by name at each call. The application configures none, so any other call knows UTC alone. It is the copy the `tz` package ships and changes with that package's version.

## Trips and stop times

```elixir
service_ids =
  for %{date: date} <- service_days,
      service_id <- ServiceCalendar.active_service_ids(calendar, date),
      into: MapSet.new(),
      do: service_id

with {:ok, trips} <- Trips.read(chunks),
     {:ok, feed} <- StopTimes.read(%{chunks: chunks, trips: trips, service_ids: service_ids}) do
  for {route_id, trips} <- feed.trips_by_route, %{times: %{}} = trip <- trips do
    {route_id, trip.id, StopTimes.stop_times(feed, trip)}
  end
end
```

One pass over `stop_times.txt` comes before a feed's stops, route paths, and schedules, which are all made from what it returns: the stops the feed's trips serve, and each route's trips in the order of their identifiers. A route without a trip has no entry, as Fairfax Connector's `480` has none.

- **Every trip has its stops; a wanted one has its times.** A trip whose service is not in `service_ids` has `times: nil`. `StopTimes.stop_ids/2` lists the stops of any trip, and `StopTimes.stop_times/2` unpacks the times of a wanted one. A stop served twice is listed twice.
- **A trip is packed as a schedule holds it** (`Gobusgo.Transit.CompactSchedule`), with stop indexes into the stops of the whole feed. Trips that serve the same stops in the same order have equal `stop_indexes`, by which they are grouped into patterns.
- **`stop_sequence` gives the order**, its values can skip, and a trip's rows can stand anywhere in the file: Arlington Transit's are not grouped by trip.
- **Times are seconds from the start of the service day**, up to 99:59:59. A stop with one of its two times has it for both. A stop with neither, between two timed ones, is given an equal share of the way by the count of stops, in whole seconds rounded down.
- **Pickup or drop-off type 1 keeps riders from boarding or leaving**; 0, 2, 3, and an empty field let them. The feeds measured let riders board at a trip's last stop and leave at its first, and the reader keeps that as it is.
- **A headsign is trimmed**, and one that is empty then is `nil`. Identifiers are kept as they stand.

**One bad trip refuses the feed**, on whatever dates it runs, so that a feed accepted when it is fetched is not refused when the wanted dates move. Each refusal names the file, the line, and a reason of `Trips` or `StopTimes`: a repeated trip, a direction that is not 0, 1, or empty, a trip `trips.txt` lacks, a malformed number, time, or type, a repeated `stop_sequence`, a time that runs backwards, a first or last stop without a time, and a trip with fewer than 2 stops or more than 500, the most a schedule takes. The line of a refusal that rests on a trip's rows together is found by reading the file a second time.

**A frequencies.txt with a row refuses the feed** as `:unsupported_frequencies`, since a trip in it has no times of its own to publish. Fairfax Connector ships the file with no row, which is accepted.

**What it does not check:** that `shapes.txt` has the shapes the trips name, and that a calendar has their services. A trip whose service no calendar has never runs. `Routes` and `Stops` check the routes and the stops.

## Agencies, routes, and stops

```elixir
with {:ok, agency} <- Agency.read(%{feed_id: "vre", chunks: chunks, service_days: service_days}),
     {:ok, routes} <- Routes.read(%{agency: agency, chunks: chunks, trips: trips}),
     request = %{feed_id: "vre", chunks: chunks, routes: routes, stop_times: feed},
     {:ok, stops} <- Stops.read(request) do
  %{
    agency: Map.put(agency, :coverage, stops.coverage),
    routes: Map.values(routes),
    stops: for({route_id, route} <- routes, do: {route.id, stops.by_route[route_id]})
  }
end
```

`trips` and `feed` are what `Trips.read/1` and `StopTimes.read/1` returned. `routes` and `stops.by_route` are keyed by the `route_id` of the feed, as `trips_by_route` is, and what they hold has published identifiers, in the shapes `AgencyRecords.build/1`, `RouteRecords.build/1`, and `StopRecords.build/1` take.

**Identifiers.** `Identifiers.scoped/2` writes the identifier of a route, a stop, or a trip as `<feed id>_<id in the feed>`, and a processor uses it in every dataset: Fairfax Connector and Arlington Transit share 482 stop identifiers for different stops. A feed identifier holds no `_`. The agency's own is the feed's, which is its provider's in `Gobusgo.Credits`, so the credits list it once. A route whose published identifier holds a comma or passes 128 bytes refuses the feed, since no filter can name it.

**The agency.**

- **Its name is its provider's**, and the feed's own must hold that name, in any case, or the feed is another agency's and is refused. Arlington Transit calls itself `Arlington Transit ART` in its feed, and is shown as Arlington Transit.
- **A feed has one agency.** A second row refuses it. A route can leave its `agency_id` out, and one that names another than that of `agency.txt`, or any where `agency.txt` gives none, refuses the feed.
- **Its zone** passes `ServiceDays.check_time_zone/2` and is published as the feed writes it, `US/Eastern` for Fairfax Connector.
- **Its coverage** is the box around the stops its trips serve. A feed without a trip covers no place and is refused.

**The routes.**

- **Every route of the file is read**, one without a trip included. Fairfax Connector's `480` is one, and has a route record and an empty stops record.
- **A route without a short name has none.** Virginia Railway Express gives its two only long names, and every page shows a route's long name where its short one is absent, so a rider reads `Fredericksburg Line` once. A route with neither name refuses the feed, since a rider would read its identifier.
- **A color that is not six hexadecimal digits is left out**, as an empty one is, and the page gives the route its color for none. The record has no place for a description or a text color, and neither is read.

**The stops.**

- **A platform has its station's name.** Virginia Railway Express calls its platforms `1`, `2`, `3`, `4`, and `Lead`. The three of Alexandria are therefore three stops of one name, and the feed gives them one position. The station itself is a parent stop of each route that serves one of its platforms.
- **A stop no trip serves is left out**, on whatever dates the trips run, and so is a station without a served platform. Neither is judged beyond its identifier, so an entrance without a position refuses nothing.
- **Names are published as they stand** but for the spaces around them: Fairfax Connector and Arlington Transit write theirs in capitals.
- **`direction` is always `null`**, since GTFS has no field for it.
- **A stop's routes are in the order of their numbers**, then of their names, and are those of its whole feed.

**What refuses the feed**, with the file and the line: a route or a stop listed twice, a trip on a route `routes.txt` lacks, a stop time at a stop `stops.txt` lacks, a served stop or its station without a name or a position or with one off the globe, a served place that is a station or an entrance, and a stop whose station is missing or is another kind of place. The types `reason/0` of the modules list them all.

## Measurements

Measured on 2026-12-27 on a development machine, over the feeds downloaded on 2026-12-25. Expanding a feed and reading every row of its files took 2.2 s for Fairfax Connector (9.0 MB, 39 MB expanded, 645,551 rows), 0.2 s for Arlington Transit, and 0.02 s for Virginia Railway Express.

On the same day and the same feeds, the active services of each date from 2026-12-21 to 2027-02-03 were those a separate reading of the feeds had found, and reading a calendar took 3 ms at most.

Trips and stop times, measured on 2026-12-27 on the same machine and feeds: every trip, stop, time, and boarding flag was that of a separate reading of the feeds, none was refused, and the trips and stop times of the 45 dates above were those found before.

| Feed | Trips | Stop times | Time | Heap cap it finishes under |
| --- | --- | --- | --- | --- |
| Fairfax Connector | 8,564 | 316,977 | 1.3 s | 32 MiB |
| Arlington Transit | 2,062 | 57,418 | 0.1 s | 16 MiB |
| Virginia Railway Express | 48 | 508 | 1 ms | 8 MiB |

The cap is the process's `max_heap_size` with `include_shared_binaries`, and covers the read of `trips.txt` as well.

The agency, routes, and stops of the same three feeds took 44 ms, 4 ms, and under 1 ms once the stop times were read. They come to 88, 14, and 2 routes, and to 3,103, 570, and 21 stops, with 19 stations for Virginia Railway Express. The one stop left out is Fairfax Connector's Wolf Trap Filene Center, and every record was that of a separate reading of the feeds.
