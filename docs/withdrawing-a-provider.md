# Withdrawing a provider

What to do, in this order, when a provider refuses or withdraws the use of its data. Deletion is immediate: nothing waits for a retention. The provider's terms can ask for more than this procedure does, so read them first; WMATA's section 9, for example, requires that all of its data is deleted.

The files below are named by their prefix in the region's own store, the region's directory of the data directory or its key prefix in the bucket. In production the store, the CDN, and the permission to change either belong to the infrastructure repository: steps 2, 3, and 4 are done there, by its own procedures, and nothing in this repository holds an account, a role, or a bucket.

## 1. Change the permission and release

1. In the provider's entry, in `lib/gobusgo/credits/transit_providers.ex` or `lib/gobusgo/credits/providers.ex`, set the state of every use to `{:refused, date}` with the date of the refusal. One refused use withdraws the provider from every surface.
2. Remove the provider's row from the credits table of `README.md` and its terms from `priv/openapi.json`, each where it is there. Write the expected files anew where a text they pin moves (`lib/gobusgo_web/AGENTS.md`, "Tests").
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

## What stays

A copy a rider saved for offline use is on the rider's device, where nothing here reaches it. It stays until the page is next opened online with a new schedule to save, which replaces it, or until the rider turns off Save for offline use, which deletes it. In a region left with no transit provider there is no new schedule: the saved one draws nothing once its service dates, at most two, have ended, and its files stay on the device until the setting is turned off. A page that is open during the withdrawal keeps what it has loaded until it is loaded again.
