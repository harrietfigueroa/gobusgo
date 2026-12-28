# Withdrawing a provider

What to do, in this order, when a provider refuses or withdraws the use of its data. Deletion is immediate: nothing waits for a retention. The provider's terms can ask for more than steps 1 to 5 do, so read them first; WMATA's section 9, for example, requires that all of its data is deleted, which step 6 is for.

The files below are named by their prefix in the store of the region the provider is listed for. Puget Sound's store is the data directory itself, or in a bucket the key prefix itself, so its tile archives are under `<data directory>/tiles/route-stops/`. Washington DC's is `washington_dc/` inside either, so its tile archives are under `<data directory>/washington_dc/tiles/route-stops/`. Washington DC's store therefore lies inside Puget Sound's: delete the prefixes step 2 names and never a whole data directory, key prefix, or bucket, which would delete both regions' stores. In production the store, the CDN, and the permission to change either belong to the infrastructure repository: steps 2, 3, and 4 are done there, by its own procedures, and nothing in this repository holds an account, a role, or a bucket.

## 1. Change the permission and release

1. In the provider's entry, in `lib/gobusgo/credits/transit_providers.ex` or `lib/gobusgo/credits/providers.ex`, set the state of every use to `{:refused, date}` with the date of the refusal. One refused use withdraws the provider from every surface.
2. Remove the provider's row from the credits table of `README.md`, its terms from `priv/openapi.json`, and its credit from the iOS app's screen, `ios/Gobusgo/Gobusgo/SnapshotScreen.swift`, each where it is there. Write the expected files anew where a text they pin moves (`lib/gobusgo_web/AGENTS.md`, "Tests").
3. Release the change, and wait until every instance of the earlier release has stopped. An instance that still runs fetches and stores the provider's data, and writes its learned speeds as it stops, so a deletion made before then is incomplete.

From its start, the new release fetches nothing from the provider, rebuilds no view from its stored responses, and credits it nowhere. Its routing manifest starts empty and is filled by a build without the provider. A stored tile archive whose metadata names the provider is not adopted, and `Route stop tiles not adopted` is logged; the map draws no route lines or stops until the first build, which starts with the sources.

## 2. Delete the stored files

Delete everything under each prefix that holds the provider's data. A file made from several providers cannot be cut, so its whole prefix goes, and the other providers' files are built again.

| Prefix | What it holds | Delete when the provider is |
| --- | --- | --- |
| `raw/oba/` | Every OneBusAway response: agencies, routes, route paths, schedules, vehicles, and arrivals | OneBusAway |
| `tiles/route-stops/` | The route and stop tile archives, each of every transit provider served at its build | Any transit provider |
| `routing/snapshots/` | The routing snapshots, names, and trip paths, each of every transit provider served at its build | Any transit provider |
| `paces/daily/` | The learned speeds. Puget Sound's tables mix every agency and name none, so they are deleted whole | Any transit provider whose vehicles are read |
| `raw/gbfs/` | The shared vehicle responses | Lime |
| `raw/gtfs/` | The archives of the agencies' static GTFS feeds, each with a sidecar that says where it came from, and notes of the requests made while no copy was stored. Each is one provider's, so only its directory of each day goes, `raw/gtfs/dt=<date>/<identifier>/`: `fairfax`, `art`, or `vre` | Fairfax Connector, Arlington Transit, or Virginia Railway Express |
| `shared-vehicles/` | The shared vehicle files a page reads | Lime |
| `addresses/` | The address shards and manifests of the counties | A county |

A source added for another provider stores its responses under a prefix of its own, which `Gobusgo.RetentionPolicy.rules/0` lists with the rest. An agency whose data arrives through OneBusAway has no prefix and no permission of its own here: its data ends when OneBusAway stops serving it, and the prefixes of OneBusAway are deleted as above.

A bucket that keeps earlier versions of an object keeps the deleted files too, until those versions are deleted.

## 3. Start the instances again

The deletion also removes the files the new release has built since step 1, while its manifests still name them. Start every instance of the region again: the routing manifest starts empty, no tile archive is found, and the first runs build and store both without the provider.

## 4. Invalidate the CDN

A published file is cached for up to a year under an address that never changes its content, so a deleted file is still answered from the CDN. Invalidate `/tiles/*` and `/routing/*` for a transit provider, `/shared-vehicles/*` for Lime, and `/addresses/*` for a county. Do it after step 2, or the CDN caches the files again.

## 5. Check that no surface shows the provider

- The log of each instance's start has `Providers decided` with the provider under `unserved_ids`, and `/ready` answers as ready.
- `GET /api/routing/manifest` lists snapshots, and no entry's `providers` names the provider. `GET /api/agencies` lists no agency of it.
- The current tile archive, whose address the `/vehicles` page's source names under `/tiles/`, does not name it: `pmtiles show --metadata <address>` prints the providers in `description`.
- The address of a deleted file, such as one the manifest named before step 1, answers `403` or `404` and no longer the file.
- On `/vehicles`, the map draws none of its lines, stops, or vehicles, the search finds none of its routes, and neither the info panel nor the credits popup names it.
- The MCP endpoint's instructions, tool descriptions, and answers do not name it.
- The prefixes of step 2 hold no file older than step 3.

## 6. Delete the copies outside the store

Steps 2 to 4 reach the store the instances read. Where the terms require that all of the provider's data is deleted, these go too:

1. **The data directory of every development machine.** A server run locally stores what production does, in the data directory: `data/` of the checkout, or the directory `GOBUSGO_DATA_DIR` names. Git ignores `data/`, so no commit removes it. On each machine, stop the local server, bring the checkout to the release of step 1 or later, and delete the prefixes of step 2 in the region's store there: directly under the data directory for Puget Sound, and under its `washington_dc/` for Washington DC. For Puget Sound, delete them under `puget_sound/` of the data directory too, where the versions between GOB-502 and GOB-563 stored them and nothing reads or cleans them now. Do the same in every other clone and in each worktree `git worktree list` names, and in the volume mounted at `/data` of a container run locally.
2. **The expanded files of a GTFS feed**, for Fairfax Connector, Arlington Transit, or Virginia Railway Express. A server that was stopped while it processed a feed leaves the feed's text files in `gobusgo-gtfs-<process number>/gobusgo-gtfs-<identifier>/` under the system's directory for temporary files, and a later server with another process number does not remove them.
   - On a development machine, stop every local server and run `find "${TMPDIR:-/tmp}/" "${TEMP:-/tmp}/" "${TMP:-/tmp}/" /tmp/ -maxdepth 1 -name 'gobusgo-gtfs-*' | sort -u` as the user who ran them, with the `TMPDIR`, `TEMP`, and `TMP` they were started with. A server uses the first of the three, and then `/tmp`, that is a directory it can write to; one that is unset or empty stands for `/tmp` in the command. Delete each directory listed with `rm -r`; none holds anything but expanded feeds.
   - In a container run locally, the directory is under `/tmp` of the container's own files and not in the volume at `/data`, so it goes with the container: `docker ps --all` lists the containers, the stopped ones included, and `docker rm --force <container>` deletes one. To keep the container, run `docker exec <container> find /tmp -maxdepth 1 -name 'gobusgo-gtfs-*'` while it runs, and delete each directory listed with `docker exec <container> rm -r <directory>`.
3. **Copies made from a store**, such as one kept for a replay or a measurement, wherever they were saved.
4. **The recorded fixtures.** Delete each file that holds the provider's data, or replace it with a synthetic one of the same shape, and change the tests that read it in the same commit. The recorded ones are:
   - OneBusAway: `test/fixtures/one_bus_away/`, cut from its responses; `test/fixtures/vehicle_prediction/`, vehicle reports of King County Metro; `test/fixtures/routing/trip-paths-v1/`, the paths of one of its routes; and `test/fixtures/route_colors/`, the colors of its routes.
   - Lime: `test/fixtures/gbfs/`.
   - King County: `test/fixtures/addresses/king_pages/`.

   Search `test/` and `tools/` for the provider's name and its identifiers as well, since a test can hold a recorded value in its own text.
5. **The history of the repository.** A fixture deleted by a commit stays in the commits before it, in every clone and on GitHub. Removing it there rewrites history, which only the owner decides; until then, report that the data is still there.

## What stays

A copy a rider saved for offline use is on the rider's device, where nothing here reaches it. Only the page changes it, and only a save that reads the server's routing manifest, while the page is open online with Save for offline use on, brings the withdrawal to it:

- In a region that still serves a transit provider, the next save replaces the copy with one built without the withdrawn provider.
- In a region left with none, the routing manifest lists no snapshot. The copy stays whole until its service dates, at most two, have ended, since a server that has just started publishes an empty manifest too. The first save after that which reads the empty manifest deletes its schedules, trip paths, route lines, and stops. It keeps the places file and the map, which are OpenStreetMap's data, and the setting stays on.

Turning the setting off deletes the whole copy at once. On a device where the page is not opened online again, the copy stays, since a save without a network reads the copy's own manifest: it deletes the schedules and trip paths of a date that has ended while the other has not, and nothing once both have. The schedules draw nothing once their dates have ended, and the route lines and stops keep drawing. A page that is open during the withdrawal keeps what it has loaded until it is loaded again.
