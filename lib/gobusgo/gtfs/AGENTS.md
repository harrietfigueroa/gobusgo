# GTFS integration

`lib/gobusgo/gtfs/`, the namespace `Gobusgo.Gtfs`, reads static GTFS feeds: an agency's routes, stops, and schedules, published as one zip archive of text files. It holds the table of the feeds, the readers of an archive and of its files, and the rules for which services run on a date and when a service day starts. Nothing fetches a feed yet, and nothing in the application calls this code.

## Documentation sources

- GTFS Schedule reference, with the file requirements the CSV reader follows and the rules of calendars and times: <https://gtfs.org/documentation/schedule/reference/> (revised 2026-11-26, checked 2026-12-27)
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
- **Spaces are kept.** Fairfax Connector's headsigns end in some, so a processor trims what a page shows.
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

## Measurements

Measured on 2026-12-27 on a development machine, over the feeds downloaded on 2026-12-25. Expanding a feed and reading every row of its files took 2.2 s for Fairfax Connector (9.0 MB, 39 MB expanded, 645,551 rows), 0.2 s for Arlington Transit, and 0.02 s for Virginia Railway Express. A generated `stop_times` file of 243 MB and 2,530,000 rows took 6.4 s, seven columns read, and the memory of the whole runtime rose by 1.5 MB at most.

On the same day and the same feeds, the active services of each date from 2026-12-21 to 2027-02-03 were those a separate reading of the feeds had found, and reading a calendar took 3 ms at most.
