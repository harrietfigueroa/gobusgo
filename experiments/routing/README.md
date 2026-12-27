# Routing engine experiment

The correctness check and the benchmark of the JavaScript connection scan engine over the routing snapshots the application publishes, and the comparison of it with a Rust engine (GOB-232). The engine itself is the application's. Nothing here ships: the release image, CI, and the application leave this directory alone.

## Decision

Rust on the vehicle page and JavaScript in the trip planner that runs inside AI assistants (decided 2026-12-25, GOB-552). The page loads the Rust core the native apps share, `core/`, which holds an engine for them (GOB-427), and plans its trips with that engine, a choice that rests on no speed measurement. The assistants' trip planner loads no WebAssembly, so it plans with the JavaScript engine, which is also the reference the conformance suite compares the Rust one with.

The decision of 2026-11-08 was JavaScript everywhere. The experiment's Rust engine, compiled to WebAssembly, applied the same rules and returned the same frontiers on every fixture and on 200 real queries. It routed about two and a half to three times faster on desktop, but the JavaScript engine answered within about 21 ms at the 95th percentile, which a rider never notices. That gain alone did not justify a second implementation in a second language, so the experiment's engine was removed. The measurements below are from that comparison and describe neither the core's engine nor the page's searches.

## Layout

- The engine moved into the application (GOB-248): `assets/js/core/routing_engine.js` is the engine, and `loadEngine` in `assets/js/core/routing_journeys.js` builds it from the stops file, the transfers file, and every connection chunk of one date. Both read the snapshot files of the format version `lib/gobusgo/routing/AGENTS.md` describes. The correctness check and the benchmark import them from there.
- `test/fixtures/routing/engine-v1/journeys.json`, a shared fixture of the application's, holds the correctness cases, written by hand as timetables and readable expected frontiers, for queries that leave at a time and queries that arrive by one; the conformance suite runs them too (`lib/gobusgo/routing/AGENTS.md`). `experiments/routing/test/fixtures.mjs` checks the engine against them, writing each timetable as snapshot files with `test/scripts/routing_timetable.js`, and checks every query that arrives by a time against the forward scan: from its latest departure a journey arrives by the time, and from a second later none does.
- `bench/` holds the benchmark: `measure.js` is shared, `run.mjs` and `node.mjs` run it in node, and `index.html`, `browser.mjs`, and `serve.mjs` run it in a browser on the same network.
- `scripts/build_snapshot.exs` builds the benchmark data from stored responses through the application's own rebuild and build, and `scripts/browser_benchmark.exs` runs the browser page in a headless Chrome.

## Rules

A query names an origin stop, a destination stop, and a departure time, and gets the Pareto frontier over arrival time and changes: no journey kept has another that arrives at least as early with at most as many changes. The scan runs in rounds, each adding one ride, up to 6 rides. A rider boards on arrival at the origin or after a walk, and the snapshot's minimum transfer, 120 seconds, after leaving a vehicle. A rider stays aboard a trip once boarded. One walking link may leave the origin and one may follow each ride. Each round's journey joins the frontier only when it arrives strictly earlier than the round before. A walk follows a ride whenever the ride reaches its stop earlier than any ride before it, whatever reached the stop on foot. Each label keeps the leg that set it, and a walk keeps the ride it follows, so the legs read back are the ones the scan used. A query that arrives by a time runs the same rules backward for the latest departure: one walk may reach the destination and one may come before each ride (GOB-376).

Limits of the rules: a journey of more than 5 changes is not found; walks are not chained, and a walk follows a ride or the origin only; walking time is straight-line distance at 1.2 m/s.

## Running it

From the repository root, with stored `schedule-for-route` and `stops-for-route` responses under a data directory, such as one the application filled while its sources ran:

```sh
MIX_ENV=test mix run --no-start experiments/routing/scripts/build_snapshot.exs <data directory> experiments/routing/data <UTC time>
cd experiments/routing
node test/fixtures.mjs
node bench/run.mjs
```

## Comparison results

Measured 2026-11-08 on the 272 live schedules of 2026-11-07, a Saturday, standing in for three service dates. The benchmark date, 2026-11-08, includes the previous date's trips past midnight: 11,433 stops, 493,420 connections in 30 chunks, and 72,744 walking links. There were 200 seeded queries between random stops, leaving between 06:00 and 22:00. Both engines returned the same 201 journeys: 38 queries had none within 6 rides, the median journey took 150 minutes, and most had 2 to 4 changes.

| | JavaScript, node | WebAssembly, node | JavaScript, Chrome | WebAssembly, Chrome |
| --- | --- | --- | --- | --- |
| Cold start, files in memory to ready engine | 15.9 ms | 8.9 ms | 21.7 ms | 12.0 ms |
| Warm query, median | 8.4 ms | 3.1 ms | 8.9 ms | 3.0 ms |
| Warm query, 95th percentile | 20.1 ms | 8.0 ms | 21.4 ms | 7.7 ms |
| One query repeated, median | 2.1 ms | 0.5 ms | 2.3 ms | 0.5 ms |

Desktop: Apple silicon, macOS, node 24.21.0, and headless Chrome 157. The node figures are medians of 5 fresh processes, and the Chrome figures one page load. The date's files are 12.2 MiB, 5.1 MiB gzipped; the WebAssembly module was 12.6 KiB gzipped. No phone was measured.
