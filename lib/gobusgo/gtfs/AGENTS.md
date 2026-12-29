# GTFS integration

`lib/gobusgo/gtfs/`, the namespace `Gobusgo.Gtfs`, reads static GTFS feeds: an agency's routes, stops, and schedules, published as one zip archive of text files. It holds the table of the feeds, the readers of an archive and of its files, the rules for which services run on a date and when a service day starts, and the reading of a feed's trips with their stops and times, and of its agency, routes, stops, route paths, and schedules as the records of `lib/gobusgo/transit/AGENTS.md` have them. `Gobusgo.Gtfs.FeedRecords.read/1` turns a whole feed into the records that publish it, or refuses it ("What a feed publishes"). `Gobusgo.Gtfs.FeedRecorder.record/2` asks for a feed and keeps a whole copy of it stored ("Fetching a feed"). `Gobusgo.Gtfs.FeedCycle` does both for the feeds a region serves, once an hour and when the service dates move ("The cycle"). A Washington DC instance runs it, after `Gobusgo.Gtfs.FeedRebuild` has filled the views from what is stored ("The start"). Puget Sound serves no provider of the family, so it asks for no feed.

## Documentation sources

- GTFS Schedule reference, with the file requirements the CSV reader follows and the rules of agencies, routes, stops, calendars, trips, stop times, and shapes: <https://gtfs.org/documentation/schedule/reference/> (revised 2026-11-26, checked 2026-12-27)
- The zip format, PKWARE's APPNOTE: <https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT> (checked 2026-12-27)
- HTTP, with conditional requests, redirects, and `Retry-After`: <https://www.rfc-editor.org/rfc/rfc9110> (checked 2026-12-27)

Where each feed's address comes from is cited beside it in `feeds.ex`.

## Files

- `feeds.ex`, `Gobusgo.Gtfs.Feeds`, is the table of the feeds. Pure.
- `feed_cycle.ex`, `Gobusgo.Gtfs.FeedCycle`, is one check of the feeds a region serves, with its scheduler spec.
- `feed_outcome.ex`, `Gobusgo.Gtfs.FeedOutcome`, tells what became of a feed and writes its log line.
- `feed_rebuild.ex`, `Gobusgo.Gtfs.FeedRebuild`, fills the views from the stored copies at a start.
- `readiness.ex`, `Gobusgo.Gtfs.Readiness`, says whether every feed has been attempted since the start.
- `feed_progress.ex`, `Gobusgo.Gtfs.FeedProgress`, is the process that holds what has become of each feed, and `feed_progress/state.ex` decides from it what is due. The second is pure.
- `copy_walk.ex`, `Gobusgo.Gtfs.CopyWalk`, goes through a feed's copies from the newest to older ones until one is published.
- `feed_processor.ex`, `Gobusgo.Gtfs.FeedProcessor`, expands, reads, and publishes one stored copy in a process with bounds.
- `feed_task.ex`, `Gobusgo.Gtfs.FeedTask`, runs a function in a process under a deadline and a heap cap.
- `client.ex`, `Gobusgo.Gtfs.Client`, asks for a feed over HTTP.
- `raw_feed.ex`, `Gobusgo.Gtfs.RawFeed`, is the stored form of a fetched feed. Pure.
- `stored_feeds.ex`, `Gobusgo.Gtfs.StoredFeeds`, stores the copies of a feed, gives the whole ones newest first, and keeps the notes of the requests made while there was none.
- `feed_recorder.ex`, `Gobusgo.Gtfs.FeedRecorder`, asks for a feed and stores what is new.
- `feed_records.ex`, `Gobusgo.Gtfs.FeedRecords`, makes everything a feed publishes, or gives the one reason it is refused. Pure.
- `feed_files.ex`, `Gobusgo.Gtfs.FeedFiles`, names the files that are read, bounds them, and expands them into a temporary directory for as long as a function reads them.
- `zip_reader.ex`, `Gobusgo.Gtfs.ZipReader`, expands named members of an untrusted archive into a directory.
- `zip_directory.ex`, `Gobusgo.Gtfs.ZipDirectory`, reads an archive's directory and decides whether its members may be expanded. Pure.
- `csv.ex`, `Gobusgo.Gtfs.Csv`, reads the rows of one file. Pure.
- `service_calendar.ex`, `Gobusgo.Gtfs.ServiceCalendar`, reads a feed's calendar and gives the services that run on a date, and checks that it has those the trips name. Pure.
- `service_days.ex`, `Gobusgo.Gtfs.ServiceDays`, gives the service dates wanted at a moment, around the date `Gobusgo.Region.local_date/2` gives, and the instant each starts, and checks a feed's time zone. Pure.
- `trips.ex`, `Gobusgo.Gtfs.Trips`, reads a feed's trips and refuses a feed that repeats them at a frequency. Pure.
- `stop_times.ex`, `Gobusgo.Gtfs.StopTimes`, reads the stops each trip serves and the times of the trips that are wanted. Pure.
- `identifiers.ex`, `Gobusgo.Gtfs.Identifiers`, makes every identifier a feed's records are published under. Pure.
- `agency.ex`, `Gobusgo.Gtfs.Agency`, reads a feed's one agency. Pure.
- `routes.ex`, `Gobusgo.Gtfs.Routes`, reads a feed's routes and checks that every trip runs on one. Pure.
- `stops.ex`, `Gobusgo.Gtfs.Stops`, reads the stops of each route with their stations, and the box they cover. Pure.
- `shapes.ex`, `Gobusgo.Gtfs.Shapes`, reads the lines that a feed's trips follow. Pure.
- `route_paths.ex`, `Gobusgo.Gtfs.RoutePaths`, makes each route's lines and directions. Pure.
- `schedules.ex`, `Gobusgo.Gtfs.Schedules`, makes each route's schedule on each service date. Pure.
- `position.ex`, `Gobusgo.Gtfs.Position`, reads the position a row gives. Pure.
- `references.ex`, `Gobusgo.Gtfs.References`, checks that what one file names stands in another, and gives the line where it does not. Pure.

`test/support/zip_fixture.ex` builds the archives of the tests, the broken ones included, and `test/support/https_server.ex` answers the client's tests on this machine with the bytes a test writes. No fixture is an agency's file or an excerpt of one, and no test asks an agency for anything.

## Feeds

`Feeds.all/0` lists three feeds, and `Feeds.feed/1` returns one by its identifier: `fairfax` (Fairfax Connector), `art` (Arlington Transit), and `vre` (Virginia Railway Express). Each holds the address, the hosts a redirect may lead to, and the format, one zip archive of the schedule. None needs a key.

- **The identifier is the provider's** in `Gobusgo.Credits.TransitProviders`, and a test fails when a feed names no listed provider. The table does not say whether a feed runs: the provider's entry decides that (`lib/gobusgo/AGENTS.md`, "Credits"). The three name the `source_family` `:gtfs` and are permitted, so a Washington DC instance serves them; an entry whose permission is withdrawn has its feed neither fetched, rebuilt from the store, credited, nor waited for.
- **Fairfax Connector's address redirects** with a 307 to another path of its own host.
- **vre.org refuses automated requests**, so no agent fetches its pages. The feed is on another host, gtfs.vre.org, which answered every request of the application that reached it on 2026-12-28.
- **Virginia Railway Express publishes its feed anew each night.** The files of 2026-12-25, 2026-12-27, and 2026-12-28 were each last modified between 05:05:05 and 05:05:08 UTC, five minutes after midnight in Washington. They differ in the date the calendar ends, which moves on a day at a time, and in the exceptions of days gone by, which are left out. So the first request after that brings a new copy, which is processed, and a 304 answers the day's others. The other two feeds stayed the same over those days.

## Fetching a feed

```elixir
case FeedRecorder.record(Feeds.feed("vre"), []) do
  {:ok, %{kind: kind, copy: copy, content: content, faults: faults}} -> {kind, copy.sha256}
  {:error, %{cause: cause, faults: faults}} -> cause
end
```

`record/2` finds the newest whole copy stored, asks for the feed on the condition that it has changed since, and stores what is new. Every outcome is a value, described at the types of `FeedRecorder` and `Client`, and nothing is logged.

**The request** has no credential, since no feed needs one, and names the application as `gobusgo`.

- **The held copy's `ETag` and `Last-Modified` go back as the server wrote them.** Virginia Railway Express's entity tag lacks the quotes HTTP asks for. A copy of another address than the feed's gives no condition. A 304 to a request that gave none is a failure.
- **Only a 200 and a 304 are answers.** Any other status is `{:http_status, status}`, and its body is not read. A 200 whose body does not end as a zip archive does is refused before it is stored: a page of HTML, or an archive cut short.
- **Bounds:** 16 MiB for the body, counted while it arrives, which is the most one stored object holds; 5 s to connect, 15 s for each wait, and 120 s for the whole fetch.
- **Redirects** are followed by hand, at most three, over HTTPS alone and to the feed's `redirect_hosts` alone.
- **Retries:** each address is asked at most three times, and again only for a 408, 429, 500, 502, 503, or 504 or a failed connection, a body shorter than its stated length included. `Retry-After` is honored, and where it passes the deadline the failure is returned at once.

**A copy** is two files, and the region's own store holds them as it holds everything else (`lib/gobusgo/AGENTS.md`, "Storage"). The three feeds are listed for Washington DC, whose store is `washington_dc/` in the data directory or under the key prefix, inside Puget Sound's, so the paths below are in there. A Puget Sound instance lists and deletes from `raw/gtfs/` of its own store and reaches none of them:

- `raw/gtfs/dt=<UTC date>/<feed id>/<request id>.zip`, the archive as it was received.
- `raw/gtfs/dt=<UTC date>/<feed id>/<request id>.json`, its sidecar, with the address, `ETag`, `Last-Modified`, time of the fetch, size, and SHA-256.

The archive is written first, so a crash between the two leaves an archive without a sidecar, which is no copy. `StoredFeeds.newest/2` looks from today back over every day the retention keeps, passes over a file without the other, and checks the size and the hash of the archive it returns. What it failed to read is in `:faults`, and an older copy is returned in its place. `newest_besides/3` does the same among the copies whose SHA-256 is not one of those it is given, and reads the archive of none of them, so a caller that names what it has tried gets the copies newest first.

**The day's copy.** The retention is 14 days (`Gobusgo.RetentionPolicy`), and a feed can go unchanged for longer. So the first 304 of a UTC day stores the held copy again in that day's partition, under the same request identifier and with the same sidecar, and `:carry` says what became of it. A call that stopped between the two files is finished by the next. A feed that gives neither a 200 nor a 304 for 14 days loses its last copy, and the older one kept beside it ("The cycle").

**A request without a copy.** A feed no copy is stored of has a note stored of each request, `raw/gtfs/dt=<UTC date>/<feed id>/<request id>.asked`, before the request is made. Where the note cannot be stored the copy could not be either, so the feed is not asked for and the call fails. `StoredFeeds.unanswered_requests/2` counts the notes of today and the day before, which is how a node that has just started knows the delay it has to keep.

What a caller has to know:

- **Compare `copy.sha256` with the one last processed**, whatever `:kind` is. A copy can be stored by a call that reported a failure, or by one that ended before it was processed, and the next call then returns it as `:unchanged`.
- **Reading one copy again needs a new request identifier.** The views ignore a fetch with the identifier they hold (`lib/gobusgo/transit/AGENTS.md`, "Replacement"), and the copy's own is the same every day. Its `fetched_at` stays, since a fetch with the same time replaces the one held.
- **A copy is an archive and need not be a feed that `FeedRecords` accepts.** The newest one can be refused, and `CopyWalk` then tries the older ones.
- **A call holds two archives at most**, the one held and the one fetched.

## The cycle

```elixir
spec =
  FeedCycle.spec(
    region: region,
    task_supervisor: Gobusgo.IngestionTaskSupervisor,
    progress: Gobusgo.Gtfs.FeedProgress
  )
```

`FeedCycle.run/2` is one check of a region's feeds, one feed after another, and the spec runs one every five minutes. It needs a `FeedProgress` process, which is in memory and starts with nothing known, as the views do.

**Whose feeds.** Those of the providers `Gobusgo.Credits.served_by(region, :gtfs)` gives, by identifier, so a provider that is not permitted for every use has its feed neither asked for nor processed, whatever is stored of it. A served provider without a feed in `Feeds` raises.

**What a check does with a feed**, as `FeedProgress.State.step/2` decides:

1. **The service dates moved since its last processing:** the newest stored copy is processed, and no request is made.
2. **It has not been asked for in this hour of the clock:** `FeedRecorder` asks for it, and its copy is processed unless it is settled. Where the feed cannot be had, the newest stored copy stands in, so a node that starts while an agency is down shows what is stored.
3. **Its last publication failed, a view was started anew since, or older copies were left to try:** the stored copies are processed, those that cannot be used left out.
4. **Otherwise nothing.**

**A feed no copy is stored of is asked for sooner.** A request that brings no copy is made again after 5 minutes, then 10, 20, and 40, and then an hour after each, counted from the request before it. The notes in the store carry the count and the time over a restart, so a node that starts again and again asks no more often than one that runs, and `GTFS feed requests recalled` is logged. A store that cannot say when the last request was made holds the feed back for 5 minutes. Once a copy is stored, refused or not, the feed is asked for once an hour of the clock. It stays so while the store cannot be listed or read, as long as the application keeps running. After a restart nothing is known of a feed whose files cannot be listed, so it has the growing delays, whether a copy is stored or not, until one is found or fetched: an agency that is down too is asked 5 minutes after the first check, then 10, 20, and 40 minutes after the request before, and then an hour after each.

**A copy is settled** once its SHA-256 was published to the views that run now, or was refused, for the same service dates. So a refused copy is processed again, and its refusal logged again, only when its hash or the dates change. A copy whose process was killed or crashed is not settled and is processed again with the next request, within the hour, and one whose publication failed at the next check.

**How late the new dates come.** The dates move at the region's local midnight, and the first check after it begins at most five minutes later. Feeds whose dates moved come first and wait for no agency, so the three feeds are published about three seconds into that check, and four minutes into it at the most their bounds allow. Until then the views hold the day that has begun and the two before it, so every trip that runs is planned and shown, those past midnight included, and only a trip for the new tomorrow has to wait. The routing snapshots are checked every ten minutes (`lib/gobusgo/routing/AGENTS.md`), so the trip planner offers the new tomorrow about 15 minutes after midnight, or 20 where every feed takes all its bounds allow.

**While the newest copy cannot be used, an older one is.**

```elixir
context =
  CopyWalk.context(region, task_supervisor: Gobusgo.IngestionTaskSupervisor, budget_ms: 280_000)

%{results: [%{processing: processing} | _older]} =
  CopyWalk.run(%{feed_id: "vre", held: nil, asked?: false}, context)
```

- **`CopyWalk.run/2` processes the copies from the newest to older ones** and stops at the first that is published, so the views follow the service dates from the newest copy that is accepted. It is the one way a copy reaches the views, whether it was just fetched or stands in the store, and what it finds is noted in `FeedProgress`.
- **At most three copies are processed in one check**, and none after the first is begun with less than 80 s of the check left. The next check goes on from there. A refused copy is passed over until the dates move, by its sidecar alone, and one that failed until the next request.
- **A copy in use is left for a newer one alone.** While the views hold a whole copy for the dates, only what a request brings is tried, and one that is accepted takes over at once.
- **A failed publication is no fault of the copy**, so no older one is tried, and the same one is due at the next check.
- **An older copy that follows a newer one has that one's fetch time.** A view ignores a fetch with an earlier time than the one it holds, and a copy that ended midway, or was accepted for other dates, has left its own there.
- **The request names the newest copy still**, used or not, so an agency sends a refused feed once.
- **Both are kept.** On each UTC day the agency answers, the copy in use is stored again as well, in the partition where the newest one already stands, under its own request identifier and in the provider's own directory, so the newest name of a day is the newest copy and a withdrawal deletes both with that directory. Each file still leaves with its partition after 14 days.
- **A feed that stays refused for longer than 14 days keeps its older copy in use** for as long as the agency answers. Its schedules end with its own calendar: past that, the routes, stops, and lines stay and no trip runs. A copy that is the last accepted one is lost with the refused one 14 days after the agency's last answer, and the views hold what they hold until the dates or the node move on.
- **A feed with no copy that can be used** leaves the views as they are, which is empty after a start, and is an `error` once for each copy and each day.

**Processing a copy**, `FeedProcessor.process/2`:

- **A process of its own, one at a time**, with a heap cap of 128 MiB that counts shared binaries, the archive among them, and a deadline of 60 s. Fairfax Connector, the largest of the three, finishes under 48 MiB and not under 32, and took 4.9 s at most, so the cap is 2.7 times what it needs and the deadline 12 times. A larger feed needs both measured again.
- **It publishes batch by batch and stops at the first call that fails.** A copy that is refused, or whose process is killed before it publishes, leaves the last good records in the views. One that ends midway leaves some new records beside old ones until it is processed again.
- **A new request identifier for every processing**, with the copy's own `fetched_at`.
- **The routes are noted before the first record is published** (`FeedProgress.note_publication/3`), so those of a publication that ends midway are given to the next read as `published_route_ids`. `route_ids` holds the earlier ones as well, so they are never fewer.
- **The working directory is the instance's own**, `gobusgo-gtfs-<process number>` under the system's directory for temporary files. It is removed after each processing, a killed one included. A virtual machine that is stopped during one leaves it, and an instance with the same process number, as a restarted container has, removes the feed's files at its next processing.

**The bounds.** A feed that is asked for takes at most 230 s up to the first copy processed: 150 s to be asked for and stored, 20 s to read a stored copy, and 60 s to be processed. One whose stored copy is processed takes the last two, 80 s. A check begins no feed with less than that of its 280 s left, and the feed is still due at the next one. A further copy takes 80 s and storing the copy in use again 20 s, and neither is begun without that time left. A run returns `{:ok, counts}` even where every feed failed, since the scheduler's backoff would hold back the dates.

**The log.** One line for each feed a check did something with, and none for a route or a stop. `GTFS feed asked for` is one for each request, with `outcome` `fetched`, `unchanged`, `refused`, or `failed`, and `GTFS stored feed processed` one for each processing without a request, with `published`, `refused`, or `failed`. Both have `agency_id`, `elapsed_ms`, and `processing`, which says what became of the copy, and the counts and causes `FeedOutcome` lists. A feed refused or failed is an `error`, a stored copy that could not be read or stored again a `warning`, and the rest `info`. A cause is the name of a reason with the whole numbers and names it has, such as `field_count:5:4`, and never a text of the feed, and a refusal has the file and the line beside it.

**The image prints the message alone.** `config/` sets no formatter, so Elixir's default one drops the properties of every line of the application, these included, and `GTFS feed asked for` says neither whose feed it was nor what became of it, but for its level. `docs/development.md` ("A Washington DC instance") has a way to write them to a file.

To follow a feed where the properties are kept, search its `agency_id`: an hour without a `GTFS feed asked for` line is a cycle that does not run, and `processing` `already_refused` on an `unchanged` line is an agency whose newest feed is still the one refused.

`GTFS older copy in use`, a `warning`, says that riders see a copy that is not the newest, with `fetched_at`, the time that one was fetched, and `newest_fetched_at`. It is logged when that copy takes the newest one's place, not at each check, and again only for another copy, after a newest one was used, or after a restart. Where one check went through older copies, its feed line has `tried_count`, `older_processing`, and `older_cause` as well, and `older_carry` says why the copy in use was not stored again.

## The start

`Gobusgo.ScheduledSources` gives the cycle's spec and the rebuild to every region that serves a provider of the family, and the application starts `FeedProgress` after the views and the rebuild before the schedulers.

**The rebuild** walks each feed's stored copies with `CopyWalk.run/2`, one feed after another, so a start holds the tables of one feed at a time, and makes no request. Its budget is 120 s, and it begins a feed only with the 80 s that one copy takes left. It ends the wait after 130 s whatever happens, and the schedulers start then. A feed it has no time for, one with no stored copy, and one whose copies cannot be used are left to the cycle's first check, which asks for every feed. With the three real feeds stored it took 3 to 4 s on an Apple silicon laptop (2026-12-27) and 4.1 s in the image under production's limits (2026-12-28), and with every request failing the views still held the three agencies.

It logs a `GTFS stored feed processed` line for each feed it found a copy of and `GTFS feeds rebuilt` for the whole, with `feed_count`, `published_count`, `failed_count`, `absent_count`, `skipped_count`, and `elapsed_ms`, at `info`, or at `warning` where the budget left feeds out. `GTFS feed rebuild stopped`, an `error`, says that it crashed or was cut off.

**Readiness.** `/ready` waits until each feed the region serves has been attempted: the rebuild or a check published a copy of it, or a check did what was due of it, whether or not the agency answered and the feed was accepted. A feed a check had no time for has not been attempted. The wait ends 10 minutes after the start whatever became of the feeds. Production's load balancer replaces an instance that has not become healthy within 15 minutes, a bound held in the infrastructure repository, so the two are kept in that order by hand. `/health` reads nothing of the feeds.

A start with nothing stored fills the views from the first check, and the routing snapshots and the route and stop tile archive, whose first checks find the views empty, follow at their next one, 10 minutes later ("A run against the agencies").

**What the feeds leave empty.** They are schedules, so no vehicle, arrival, or alert record is published. The MCP tools `vehicles` and `alerts` answer that nothing has been fetched yet. A stop's scheduled departures stand in for its arrivals (GOB-569): online on the page and in the MCP tools `arrivals` and `arrivals_board`, from the route schedule view (`lib/gobusgo/transit/AGENTS.md`, "Stop departures"); offline, from the saved schedules; and on the arrivals board for a time the rider names, from the routing snapshots.

**A stop without service today is not found.** The page's destination search lists the stops served on the day it is opened, whatever day the trip is planned for. So on a Sunday no station of Virginia Railway Express is found, for a trip on Monday either.

## Reading a feed

The example reads one file. `FeedProcessor` calls `FeedRecords.read/1`, which reads them all ("What a feed publishes").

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

**The directory.** A feed's files go to `gobusgo-gtfs-<feed id>` under the parent directory, which has to exist. The directory is removed when the function returns or raises. A killed process leaves it, and `FeedFiles.remove/1` removes it, as the feed's next run does before it expands anything. One run of a feed uses a parent directory at a time, since a second would remove the first one's files; two instances on one machine need a parent directory each.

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

**What it does not check:** that the feed has what the trips name. `ServiceCalendar.check_trips/2` checks the services, and refuses a feed at the trip whose service neither calendar file has, as `:unknown_service`: riders would never see that trip. A service that is only ever removed from a date is one the feed has. `Routes`, `Stops`, and `Shapes` check the routes, the stops, and the shapes.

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

- **Its name is its provider's**, and the feed's own is not read, so an agency that renames itself in its feed keeps its schedules. Arlington Transit calls itself `Arlington Transit ART` there, and is shown as Arlington Transit.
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
- **A stop at 0,0 has no position.** It is what a feed holds where nobody filled one in, so one that a trip serves refuses the feed, and one that no trip serves changes nothing.
- **`direction` is always `null`**, since GTFS has no field for it.
- **A stop's routes are in the order of their numbers**, then of their names, and are those of its whole feed.

**What refuses the feed**, with the file and the line: a route or a stop listed twice, a trip on a route `routes.txt` lacks, a stop time at a stop `stops.txt` lacks, a served stop or its station without a name or a position or with a position off the globe, a served place that is a station or an entrance, and a stop whose station is missing or is another kind of place. The types `reason/0` of the modules list them all.

## Route paths

```elixir
request = %{feed_id: "vre", chunks: chunks, routes: routes, stop_times: feed}

with {:ok, paths} <- RoutePaths.read(request) do
  for {route_id, route} <- routes, do: Map.put(paths[route_id], :route_id, route.id)
end
```

`paths` is keyed by the `route_id` of the feed, and each path has the `polylines` and `directions` that `RoutePathRecords.build/1` takes. It rests on what the rows hold and never on their order, so one feed gives the same bytes each time it is read. Every trip counts once, on whatever dates it runs, so nothing here changes when the wanted dates move.

**The lines.**

- **A route's lines are its shapes**, the one most of its trips follow first, and of two as frequent the first by identifier. Two shapes with the same points are one line, as three pairs of Fairfax Connector's are. They stand in the route's own `polylines`, which the map draws, and each direction's `polylines` is empty.
- **A trip without a shape adds no line**, and neither does a feed without `shapes.txt`, whatever its trips name. Where a route has no line at all, the map draws its stops and no line, and its vehicles and journeys go straight from stop to stop (`lib/gobusgo/transit/AGENTS.md`, "Trip paths"). A straight line is not published in place of a shape: it would be the shortest way between its stops, so the route's other trips would be moved along it, off their own road.
- **A line is as exact as its shape.** Virginia Railway Express's run almost straight between stations: one has 133 points over 89 km and turns by more than 2 degrees at 11 of them, so its lines and journeys leave the tracks on the map.
- **A shape that stays at one point is no line.**
- **A shape no trip follows is left out**, and its rows are not judged beyond their identifier. Fairfax Connector's `shp-480-52` is the one in the three feeds.

**The directions.**

- **A direction is one `direction_id`**, `0` before `1`. The trips without one make a direction of their own whose `id` is `null`, even where they run both ways, since nothing in the feed tells those apart.
- **Its name is the headsign most of its trips have**, and of two as frequent the first in the alphabet. It is `null` where none of its trips has one.
- **Its stops are those of its most used pattern**, the stops of a trip in order, and each other pattern, the most used first, adds the stops still missing, each after the stop it follows. The stops a pattern starts with go before the first stop the two share, and a pattern that shares none goes to the end. A loop's stop is listed once, at the first visit, so the list says where a direction goes and no trip need serve it in full.

A route without a trip has a path with neither lines nor directions, so the path a route had before its service ended is replaced.

**What refuses the feed**, with the file and the line: a trip that names a shape `shapes.txt` lacks, a point of a followed shape without a position, off the globe, or at 0,0, a `shape_pt_sequence` that is no whole number or that its shape has twice, and a route with more than 2,000 lines, the most a record holds.

## What a feed publishes

```elixir
request = %{
  feed_id: "vre",
  chunks: chunks,
  service_days: service_days,
  request_id: request_id,
  fetched_at: fetched_at,
  published_route_ids: published_route_ids
}

with {:ok, %{batches: batches}} <- FeedRecords.read(request) do
  Enum.reduce_while(batches, :ok, fn batch, :ok ->
    case Publisher.publish(batch, []) do
      :ok -> {:cont, :ok}
      {:error, _reason} = error -> {:halt, error}
    end
  end)
end
```

**The whole feed is judged first.** `read/1` returns every record to publish or `{:error, reason}`, the first fault any reader finds, and a feed with a fault publishes nothing, so the last good fetch stays in the views. What it returns rests on what the rows hold and never on their order.

**The batches** are the records of one `Publisher.publish/2` call each, to be published in order and no further than the first call that fails: the agency, its manifest alone, since that completes the agency's fetch, the routes, the stops, the paths, and then one schedule a batch, so a trip is published once its route, stops, and path are. A schedule is built when the batches reach it, from memory, so the feed's directory can be gone by then and one route and date is unpacked at a time.

**The schedules.**

- **Every route has one for every wanted date**, with no trips where none run, so service that a feed no longer has leaves the views. Virginia Railway Express has two without trips on each day of a weekend. A schedule without a trip adds nothing to a timetable or a trip path file.
- **`serviceDayStartMs` is the service day's own start** (`ServiceDays`), one for every route and feed of a date. A trip past midnight stays on the date it starts on: Arlington Transit's `24:15:00` on a Saturday is that Saturday's trip, which a rider reads as 0:15 on Sunday.
- **A trip has its own headsign**, from `trips.txt`. The headsign of its stops is not read, though 451 of Fairfax Connector's 8,564 trips change theirs on the way, since a schedule has one for a trip.
- **A loop keeps each visit**, and boarding and leaving are as "Trips and stop times" says. A route's trips are in the order of their identifiers.
- **The record names neither the direction nor the shape of a trip.** `TripPath` matches a trip's stops against the route's lines, so what joins the datasets are the route and stop identifiers, which `Identifiers.scoped/2` writes in each.

**A route gone from the feed.** `published_route_ids` names the routes the views can still hold. Each one the feed lacks has a stops record without stops, a path without lines or directions, and a schedule without trips for each wanted date, and it is left out of the agency's routes record, which holds an agency's routes whole. So a rider no longer finds the route, its line, or a journey on it, and the stops that no other route serves leave the map. A link that filters by the route draws nothing, and a favorite stop that only it served keeps its name in the rider's list and has no scheduled arrivals.

- **Pass `route_ids` back at the next read**, joined with those passed before where a publication failed. They hold the gone routes as well, which are then published again whenever the dates move. The view keeps the three latest dates of each route, so a gone route published only once would hold its last three dates until a restart, and the routing snapshots are built for every date the view holds.
- **None are passed after a restart**, since the views start empty.
- **A route of another feed raises**, so one feed never empties another's routes.

## Measurements

**A run against the agencies**, on 2026-12-27 and 2026-12-28: the release image as a Washington DC instance under production's limits as `Gobusgo.StartMemory` states them, 1,536 MiB and two CPUs, on an Apple silicon laptop, asking the three agencies. The memory is the container's `anon`, sampled about every 50 ms as the start-memory check does, and that check fails above 700 MiB. Nothing else measures a Washington DC start.

| | A first start, nothing stored | A restart, the feeds stored |
| --- | --- | --- |
| `/health` answers 200 | 1.0 s | 0.9 s |
| The first agency is served | 9.3 s | 3.8 s, from the store |
| `/ready` answers 200 | 11.0 s | 5.0 s, before any agency had answered |
| The agencies' answers | three archives, the last published at 11.0 s | 304, 304, and Virginia Railway Express's new file, published at 6.6 s |
| Routing snapshots built | 606.6 s | 9.9 s |
| Route and stop tile archive | built at 602.5 s | the stored one, at once |
| Memory before the snapshots | 216 MiB at most | 217 MiB at most |
| Memory at the peak | 353 MiB at 602 s | 296 MiB at 8 s |
| Memory once settled | 191 MiB | 185 to 194 MiB |

**A run of the stops**, on 2026-12-28 (GOB-569): a development build as a Washington DC instance on an Apple silicon laptop, its requests answered with the three agencies' files as downloaded on 2026-12-25, and its clock moved for the days other than that Monday. What each of the 3,713 stops answered was compared with a separate reading of the files at the same instant, by kind, route, headsign, time, and trip.

| At, in Washington | Departures compared | Stops that differed |
| --- | --- | --- |
| Monday 2026-12-28, 7:27 pm | 16,302 | 0 |
| Monday 2026-12-28, 8:02 pm | 14,385 | 0 |
| Friday 2027-01-08, 11:48 pm | 3,539 | 0 |
| Saturday 2027-01-09, 12:03 am | 19,517 | 0 |
| Saturday 2027-01-09, 10:01 am | 19,514 | 0 |

- **The offline service's list differs in one way seen.** Of 67 stops read online and then offline for the 35 minutes both cover, every difference was a trip's last stop, which the saved schedules list and the server does not. Departures of the same minute can stand in another order.
- **Time.** An answer of a stop takes 0.1 ms in the median of all stops, 0.3 ms at the 99th percentile, and 0.4 ms at the three that 7 routes serve.
- **Memory.** The virtual machine held 105 to 137 MB and the process 239 MB, 269 MB at its peak, which is the machine's physical footprint of a development build and no measure of the container's.

- **What the views held** was what a separate reading of the stored archives counted: 88, 14, and 2 routes, 3,103, 570, and 21 stops with Virginia Railway Express's 19 stations beside them, and 312 schedules, one for each route and date. For 2026-12-26 to 2026-12-28 they had 8,775 trips and 301,644 stop times, and for 2026-12-27 to 2026-12-29 11,064 and 361,967.
- **The files** of the first build were 294 for the snapshots of three dates, 9.1 MB together, and one tile archive of 0.96 MB.
- **The next hour.** The request of the hour after the restart had each held copy's validators, and all three agencies answered 304, in 0.4 to 1.1 s each.
- **Local midnight.** The laptop slept through it. The check 89 s after it woke, at 0:07:44, published the three stored copies for the new dates in 2.6 s, and the snapshots followed at their next check.
- **Without a network.** The laptop slept through most of the night and woke for about 45 s each quarter of an hour, with no name resolved. In eight hours of the clock, the last of them two minutes after it woke for good, a check asked and every request failed as `fetch:transport:nxdomain`, an `error` for each feed, and the views stayed as they were. The hours without a request were the one whose check published the new dates and those in which the laptop slept through every check.
- **Memory over the night** went from 191 MiB to 200 MiB in 12 hours, of which the application ran for 86 minutes, so the run does not say whether it grows over a day.

The rest was measured on 2026-12-27 on a development machine, over the feeds downloaded on 2026-12-25.

**The cycle**, over the three feeds with the network stubbed and local files, the views and the store included. The memory is the rise of the whole virtual machine's over what it held when the check began, sampled each millisecond.

| Check | Time | Rise in memory at the peak |
| --- | --- | --- |
| The first: every feed fetched, stored, and published | 2.6 to 2.8 s | 60 MiB, of which 24 MiB stay |
| An hour later: every feed unchanged | 7 to 9 ms | 9 to 16 MiB |
| After local midnight: every stored copy processed | 2.6 to 3.1 s | 40 to 43 MiB |
| Nothing due | under 1 ms | none |

The same feeds with a newer copy of each whose first trip names a route it lacks, measured the same way on the same day, in two runs in which a first check took 4.5 and 5.6 s:

| Check | Time | Rise in memory at the peak |
| --- | --- | --- |
| The refused feeds fetched and stored, the older copies left in use | 0.2 s | 16 MiB |
| An hour later: every feed unchanged | 11 to 12 ms | 9 to 16 MiB |
| After local midnight: every newest copy refused, every older one processed | 4.4 to 4.6 s | 43 MiB |
| The first answer of a UTC day: both copies of each feed stored again | 54 to 57 ms | 16 MiB |

With the archive in memory, as the cycle hands it over, Fairfax Connector's processing finished under a heap cap of 48 MiB and was killed under 32 MiB, after which the other two feeds were published and the working directory was gone.

**A whole feed.** `FeedRecords.read/1` ran over the three feeds for the 15 dates around 2026-12-25, 2026-12-28, 2026-12-31, 2027-01-04, and 2027-01-18. No feed was refused, every record was accepted by its decoder, and the 1,560 schedules were those of a separate reading of the feeds, trip by trip and stop time by stop time, with the trips and stop times of each date found before. The table is a run for 2026-12-29 to 2026-12-31, three weekdays: it expands the archive, reads the feed, and publishes the batches to views.

| Feed | Records | Trips, stop times of the three dates | Read | Publish | Whole run | Heap cap it finishes under |
| --- | --- | --- | --- | --- | --- | --- |
| Fairfax Connector | 443 | 10,440, 347,652 | 2.4 to 3.5 s | 0.8 to 1.4 s | 3.3 to 4.9 s | 48 MiB, not 32 |
| Arlington Transit | 73 | 3,366, 93,315 | 0.2 to 0.4 s | 0.2 to 0.3 s | 0.4 to 0.7 s | 24 MiB, not 16 |
| Virginia Railway Express | 13 | 48, 525 | 3 to 25 ms | 2 to 9 ms | 7 to 34 ms | 4 MiB |

The cap is the process's `max_heap_size` with `include_shared_binaries`, tried three times at each size. Without a cap the memory of the whole virtual machine rose by 39 MiB at most during Fairfax Connector's run, the views' own work included, by 23 MiB during Arlington Transit's, and by 1 MiB during Virginia Railway Express's.

**Its parts.** Expanding a feed and reading every row of its files took 2.2 s for Fairfax Connector (9.0 MB, 39 MB expanded, 645,551 rows), 0.2 s for Arlington Transit, and 0.02 s for Virginia Railway Express.

On the same day and the same feeds, the active services of each date from 2026-12-21 to 2027-02-03 were those a separate reading of the feeds had found, and reading a calendar took 3 ms at most.

Trips and stop times, measured on 2026-12-27 on the same machine and feeds: every trip, stop, time, and boarding flag was that of a separate reading of the feeds, none was refused, and the trips and stop times of the 45 dates above were those found before.

| Feed | Trips | Stop times | Time | Heap cap it finishes under |
| --- | --- | --- | --- | --- |
| Fairfax Connector | 8,564 | 316,977 | 1.3 s | 32 MiB |
| Arlington Transit | 2,062 | 57,418 | 0.1 s | 16 MiB |
| Virginia Railway Express | 48 | 508 | 1 ms | 8 MiB |

The cap is the process's `max_heap_size` with `include_shared_binaries`, and covers the read of `trips.txt` as well.

The agency, routes, and stops of the same three feeds took 44 ms, 4 ms, and under 1 ms once the stop times were read. They come to 88, 14, and 2 routes, and to 3,103, 570, and 21 stops, with 19 stations for Virginia Railway Express. The one stop left out is Fairfax Connector's Wolf Trap Filene Center, and every record was that of a separate reading of the feeds.

Route paths, measured on 2026-12-27 on the same machine and feeds: every line, direction, name, and order of stops was that of a separate reading of the feeds, and `RoutePathRecords.decode/1` accepted every record.

| Feed | Shapes followed | Lines | Directions | Time | Heap cap a read of the trips, stop times, and paths finishes under | Records |
| --- | --- | --- | --- | --- | --- | --- |
| Fairfax Connector | 225 of 226 | 222 | 155 | 1.1 to 1.5 s | 64 MiB | 825 KB, 27 KB at most |
| Arlington Transit | 46 | 46 | 28 | 0.02 s | 16 MiB | 36 KB |
| Virginia Railway Express | 4 | 4 | 4 | 1 ms | 8 MiB | 5 KB |

Every stop a route serves lies within 1 m of one of its lines for Fairfax Connector and Virginia Railway Express, and within 17 m for Arlington Transit. That is inside the 45 m within which `TripPath` looks for a line: it matched 7,814 of the 7,843 pairs of consecutive stops in the distinct patterns, and joined 26 of Fairfax Connector's and 3 of Arlington Transit's with a straight line.
