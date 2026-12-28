// Checks what a save of the schedules leaves in the browser's store when
// there is nothing to save, against stores written out by hand and one a
// save filled: under a routing manifest that lists no snapshot, a saved copy
// whose service dates have all ended loses its transit data and keeps the
// places file, and the setting stays on; a copy with a date still to run, a
// save that read no manifest, and one that read a manifest whose every date
// has ended, from the server or from the service worker's stored copy, lose
// nothing; and a later schedule is saved again. The Cache API, the network,
// the clock, the settings' storage, and the page are stand-ins over values
// held in memory, and the worker's answers are those of its own strategy.
// Run it with `node test/scripts/offline_schedules_check.mjs`; it exits
// non-zero on the first case that differs.

import {deepStrictEqual, fail} from "node:assert/strict"
import {BUNDLE_MANIFEST_PATH, INDEX_PATH, IndexKind, OFFLINE_SCHEDULES_CACHE_NAME} from "../../assets/js/core/offline_bundle.js"
import {answerNetworkFirst, storedOf} from "../../assets/js/saved_files.js"
import {CacheRole, StrategyKind, requestStrategy} from "../../assets/js/service_worker_strategy.js"
import {SCHEMA_VERSION, StorageKey, storedSettings} from "../../assets/js/stored_settings.js"

const ORIGIN = "https://gobusgo.example.test"
const MANIFEST_PATH = "/api/routing/manifest"
const PLACES_MANIFEST_PATH = "/places/manifest.json"
const STOPS_PATH = "/routing/2026-11-07/stops-abcd.bin"
const TILE_ARCHIVE_PATH = "/tiles/route-stops/dt=2026-11-07/route-stops-1.pmtiles"
const PLACES_PATH = "/places/places-abcd.bin.gz"
const UNNAMED_PATH = "/routing/2026-11-06/stops-ef01.bin"
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_SECONDS = 60 * 60
const FILE_MS_MAX = 1000
const FORMAT_VERSION = 2
const nowMs = Date.now()
const savedAtMs = nowMs - HOUR_MS
const EMPTY_MANIFEST = {formatVersion: FORMAT_VERSION, snapshots: []}

// A store of one name, its files' texts by path.
function memoryStore(files) {
  const texts = new Map(Object.entries(files))

  return {
    texts,
    async match(path) {
      if (texts.has(path)) {
        return new Response(texts.get(path))
      }

      return undefined
    },
    async put(path, response) {
      const text = await response.text()
      texts.set(path, text)
    },
    async delete(path) {
      return texts.delete(path)
    },
    async keys() {
      return Array.from(texts.keys(), requestOf)
    }
  }
}

function requestOf(path) {
  return {url: ORIGIN + path}
}

const page = {store: memoryStore({}), answers: {}, nowMs, tileArchivePath: "", fetch: memoryFetch}

const memoryCaches = {
  async open(name) {
    deepStrictEqual(name, OFFLINE_SCHEDULES_CACHE_NAME)
    return page.store
  },
  async match(path, {cacheName}) {
    deepStrictEqual(cacheName, OFFLINE_SCHEDULES_CACHE_NAME)
    return page.store.match(path)
  }
}

// Answers each address with its text of `page.answers`, 503 for one whose
// answer is refused, and rejects, as offline, for one with none.
async function memoryFetch(path) {
  const answer = page.answers[path]

  if (answer === undefined) {
    return await fetchDisconnected()
  }

  if (answer === "refused") {
    return new Response("", {status: 503})
  }

  return new Response(answer)
}

// The answers of the service worker to a page with no network. The latest
// manifest it fetched lists no snapshot, as a server that has just started
// publishes, so only the saved bundle's own manifest names any.
async function offlineWorkerFetch(path) {
  const strategy = requestStrategy({method: "GET", url: ORIGIN + path, mode: "cors", origin: ORIGIN, precachePaths: []})

  if (strategy.kind !== StrategyKind.networkFirst) {
    return await fetchDisconnected()
  }

  return await answerNetworkFirst({fetchNetwork: fetchDisconnected, fallbacks: strategy.fallbacks, readStored: readWorkerCopy, storeCopy: storeNoCopy})
}

async function fetchDisconnected() {
  throw new TypeError("Failed to fetch")
}

const emptyManifestText = JSON.stringify(EMPTY_MANIFEST)

async function readWorkerCopy(fallback) {
  if (fallback.cache === CacheRole.offlineSchedules) {
    const response = await page.store.match(fallback.path)
    return storedOf(response)
  }

  deepStrictEqual(fallback, {cache: CacheRole.release, path: MANIFEST_PATH})
  const response = new Response(emptyManifestText)
  return storedOf(response)
}

function storeNoCopy() {
  fail("a page with no network has no answer to store a copy of")
}

const settingTexts = new Map([[StorageKey.schemaVersion, String(SCHEMA_VERSION)], [StorageKey.offlineUse, "on"]])
const settingsStorage = {getItem: (key) => settingTexts.get(key), setItem: (key, text) => settingTexts.set(key, text)}

globalThis.window = {caches: memoryCaches, localStorage: settingsStorage}
globalThis.caches = memoryCaches
globalThis.fetch = (path) => page.fetch(path)
globalThis.document = {getElementById: () => ({dataset: {archiveUrl: page.tileArchivePath}})}
Date.now = () => page.nowMs
// A save that reads no manifest logs the failure, which the cases expect.
console.warn = () => {}

const {readSavedIndex, saveSchedules} = await import("../../assets/js/offline_schedules.js")
const {saveDeadlineOf} = await import("../../assets/js/save_deadline.js")

function savedIndex({validUntilMs, placesPath}) {
  const paths = [STOPS_PATH, TILE_ARCHIVE_PATH]

  if (placesPath !== "") {
    paths.push(placesPath)
  }

  const date = {serviceDate: "2026-11-07", builtAt: "2026-11-07T12:00:00Z", sourceFetchedAtNewest: "2026-11-07T11:00:00Z", validUntilMs}
  return {savedAtMs, formatVersion: FORMAT_VERSION, dates: [date], paths, manifestPath: BUNDLE_MANIFEST_PATH, tileArchivePath: TILE_ARCHIVE_PATH, placesPath}
}

function savedFiles(index) {
  const files = {[UNNAMED_PATH]: "old", [BUNDLE_MANIFEST_PATH]: "{}", [INDEX_PATH]: JSON.stringify(index)}

  for (const path of index.paths) {
    files[path] = "saved"
  }

  return files
}

async function save() {
  const deadline = saveDeadlineOf({controller: new AbortController(), timers: globalThis, fileMsMax: FILE_MS_MAX})
  await saveSchedules(deadline)
}

async function saveOver({files, answers}) {
  page.store = memoryStore(files)
  page.answers = answers
  await save()
}

function storedPaths() {
  return Array.from(page.store.texts.keys()).sort()
}

const emptyManifestAnswers = {[MANIFEST_PATH]: emptyManifestText, [PLACES_MANIFEST_PATH]: "refused"}
const endedIndex = savedIndex({validUntilMs: nowMs - 1, placesPath: PLACES_PATH})
const endedFiles = savedFiles(endedIndex)
const placesIndex = {...endedIndex, dates: [], paths: [PLACES_PATH], tileArchivePath: ""}

await saveOver({files: endedFiles, answers: emptyManifestAnswers})
deepStrictEqual(storedSettings.readOfflineUseEnabled(), true, "the setting stays on once an ended copy is cut")

// Run twice, so a store already cut to its places file is left as it is.
for (const name of ["a save with nothing to save", "the save after it"]) {
  deepStrictEqual(storedPaths(), [INDEX_PATH, PLACES_PATH].sort(), `an ended copy keeps the places file alone: ${name}`)
  const read = await readSavedIndex()
  deepStrictEqual(read, {kind: IndexKind.found, index: placesIndex}, `the index names the places file alone: ${name}`)
  await save()
}

const endedWithoutPlaces = savedIndex({validUntilMs: nowMs - 1, placesPath: ""})
await saveOver({files: savedFiles(endedWithoutPlaces), answers: emptyManifestAnswers})
deepStrictEqual(storedPaths(), [], "an ended copy with no places file leaves nothing")

await saveOver({files: {[STOPS_PATH]: "saved"}, answers: emptyManifestAnswers})
deepStrictEqual(storedPaths(), [], "files no index names are deleted")

const currentIndex = savedIndex({validUntilMs: nowMs + HOUR_MS, placesPath: PLACES_PATH})
const currentFiles = savedFiles(currentIndex)

const keptCases = [
  {name: "a date still to run", files: currentFiles, answers: emptyManifestAnswers},
  {name: "a manifest the server refuses", files: endedFiles, answers: {[MANIFEST_PATH]: "refused"}},
  {name: "no network", files: endedFiles, answers: {}}
]

for (const {name, files, answers} of keptCases) {
  await saveOver({files, answers})
  deepStrictEqual(Object.fromEntries(page.store.texts), files, `the saved copy stays whole: ${name}`)
}

// A later schedule is saved over the copy that was cut to its places file.
function fileOf(kind) {
  return {path: `/routing/2026-11-09/${kind}-1234.bin`}
}

const laterFiles = {stops: fileOf("stops"), trips: fileOf("trips"), transfers: fileOf("transfers"), positions: fileOf("positions"), names: fileOf("names")}
const laterChunk = {...fileOf("connections-0"), departureSMax: HOUR_SECONDS}
const laterEntry = {
  serviceDate: "2026-11-09",
  serviceDayStartMs: nowMs,
  builtAt: "2026-11-09T12:00:00Z",
  sourceFetchedAt: {newest: "2026-11-09T11:00:00Z"},
  files: laterFiles,
  connectionChunks: [laterChunk]
}
const laterPaths = [laterChunk.path]
const laterAnswers = {[MANIFEST_PATH]: JSON.stringify({formatVersion: FORMAT_VERSION, snapshots: [laterEntry]}), [laterChunk.path]: "chunk"}

for (const file of Object.values(laterFiles)) {
  laterPaths.push(file.path)
  laterAnswers[file.path] = "table"
}

await saveOver({files: endedFiles, answers: emptyManifestAnswers})
page.answers = laterAnswers
await save()
deepStrictEqual(storedPaths(), [INDEX_PATH, BUNDLE_MANIFEST_PATH, PLACES_PATH, ...laterPaths].sort(), "a later schedule is saved beside the places file")

// A copy the save itself wrote, with the route lines and stops and the
// places file, stays whole once its dates have ended while the manifest
// read still lists them.
const PLACES_TEXT = "places"
const placesManifest = {file: {path: PLACES_PATH, byteSize: PLACES_TEXT.length}}
const fullAnswers = {
  ...laterAnswers,
  [TILE_ARCHIVE_PATH]: "archive",
  [PLACES_MANIFEST_PATH]: JSON.stringify(placesManifest),
  [PLACES_PATH]: PLACES_TEXT
}
const fullPaths = [INDEX_PATH, BUNDLE_MANIFEST_PATH, TILE_ARCHIVE_PATH, PLACES_PATH, ...laterPaths]
page.tileArchivePath = TILE_ARCHIVE_PATH
await saveOver({files: {}, answers: fullAnswers})
const fullFiles = Object.fromEntries(page.store.texts)
deepStrictEqual(storedPaths(), fullPaths.sort(), "a save stores every file of the bundle")

const endedCases = [
  {name: "no network, the manifest from the service worker's stored copy", fetch: offlineWorkerFetch},
  {name: "a device clock ahead of every date the server lists", fetch: memoryFetch}
]
page.nowMs = nowMs + DAY_MS

for (const {name, fetch} of endedCases) {
  page.fetch = fetch
  await saveOver({files: fullFiles, answers: fullAnswers})
  deepStrictEqual(Object.fromEntries(page.store.texts), fullFiles, `an ended copy stays whole: ${name}`)
}

console.log("offline schedules: every case matches")
