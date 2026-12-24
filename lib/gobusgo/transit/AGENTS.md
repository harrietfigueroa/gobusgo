# Transit

`lib/gobusgo/transit/`, the namespace `Gobusgo.Transit`, holds what the application's datasets have in common whatever source they come from: the fetch view, which keeps the latest fetch of each identifier of one dataset in memory, and the agency records with the view that holds them. The names, docs, and comments here are contract level (the root `AGENTS.md`, "Naming across implementation levels"): they speak of a dataset, its records module, and an identifier, and name no source.

## Files

- `agency_records.ex`, `Gobusgo.Transit.AgencyRecords`, owns the agency records' topic, keys, and types, and builds and decodes them; it is pure.
- `agency_view.ex`, `Gobusgo.Transit.AgencyView`, owns the agency view's process and its table, and announces the switches.
- `agency_view/state.ex`, `Gobusgo.Transit.AgencyView.State`, holds the rules that decide which fetch of each feed is current and how the feeds are merged, and is pure.
- `fetch_view.ex`, `Gobusgo.Transit.FetchView`, owns a view's process and its two tables, the fetches and the attempts, and announces the switches.
- `fetch_view/state.ex`, `Gobusgo.Transit.FetchView.State`, holds the rules that decide which fetch is current and which attempts are kept, and is pure.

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
