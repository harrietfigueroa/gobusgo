# Transit

`lib/gobusgo/transit/`, the namespace `Gobusgo.Transit`, holds what the application's datasets have in common whatever source they come from: today the fetch view, which keeps the latest fetch of each identifier of one dataset in memory. The names, docs, and comments here are contract level (the root `AGENTS.md`, "Naming across implementation levels"): they speak of a dataset, its records module, and an identifier, and name no source.

## Files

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
