// Checks the stored settings module against a storage double written out
// by hand: each key's valid values, a value of the wrong shape, and a
// missing key; the schema version and its migrations, the merge of the two
// offline settings into one among them; the favorites' limit
// and their order, moved to each index and read again by a page loaded
// anew; the recent trips' shapes, order, and limit; the day's Sudoku read,
// and stored by two tabs, across a change of date, and over a value that is
// damaged; the best run of Train Snake read, refused, and stored by two tabs;
// the game of Solitaire read, and stored by two tabs and over a damaged value;
// the run of Blackjack read, stored by two tabs and over a damaged value, and
// removed where a write of it is refused, with nothing of it in a warning;
// the high scores' key changed over storage that refuses the write;
// whether the prompt about the games was shown, stored and read back; and
// storage that is full and that throws. It also runs the theme
// script of the service
// worker's offline screen against the same double, so the screen reads the
// key and accepts the values the module does, and sets the theme color of
// the theme each setting resolves to on a light and on a dark system. Run it with
// `node test/scripts/stored_settings_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual, strictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {resolveTheme, Theme, themeColor, ThemeSetting} from "../../assets/js/theme.js"
import {
  FavoriteChangeKind,
  FilterKind,
  RetiredStorageKey,
  SCHEMA_VERSION,
  STORED_THEMES,
  StorageKey,
  migrateValues,
  openStoredSettings
} from "../../assets/js/stored_settings.js"
import {NO_STORED_RUN, RunWriteKind, StoredRunKind} from "../../assets/js/blackjack_progress.js"
import {GameWriteKind, NO_AGREEMENT, NO_STORED_GAME, StoredGameKind} from "../../assets/js/solitaire_progress.js"
import {NO_SCORES} from "../../assets/js/high_scores_progress.js"
import {NO_PROGRESS, ProgressChangeKind} from "../../assets/js/sudoku_progress.js"
import {OFFLINE_SCREEN} from "../../assets/js/offline_screen.js"

const COUNT_MAX = 6
const COUNT_PAST_MAX = COUNT_MAX + 1
const VERSION_TEXT = String(SCHEMA_VERSION)
// Under storage that throws: one warning for the migration, one per read
// and per write, and the adds, the remove, the two Sudoku writes, the write of
// the best run, and the writes of the Solitaire game and of the Blackjack run
// each read before they write, the last removing its key after. The change of the
// high scores reads, and writes nothing over a key it could not read.
const THROWING_WARNING_COUNT = 40

// Every key the module reads, the retired keys its migrations read among
// them, each held as null until it is written, since Storage's getItem
// answers null for a key it does not hold.
// https://html.spec.whatwg.org/multipage/webstorage.html#dom-storage-getitem — checked 2026-11-08
const storageKeys = [...Object.values(StorageKey), ...Object.values(RetiredStorageKey)]
const absentPairs = Array.from(storageKeys, absentEntry)
const absentEntries = Object.fromEntries(absentPairs)

function absentEntry(key) {
  return [key, null]
}

// A local storage double over a map of key to text, which counts the
// writes of each key.
class MemoryStorage {
  constructor(entries) {
    this.values = new Map(Object.entries({...absentEntries, ...entries}))
    this.writeCounts = new Map()
  }

  getItem(key) {
    return this.values.get(key)
  }

  setItem(key, value) {
    this.values.set(key, String(value))
    this.countWrite(key)
  }

  removeItem(key) {
    this.values.set(key, null)
    this.countWrite(key)
  }

  countWrite(key) {
    const count = this.writeCounts.get(key)

    if (count === undefined) {
      this.writeCounts.set(key, 1)
    } else {
      this.writeCounts.set(key, count + 1)
    }
  }

  // The keys the double holds a text for, as Storage lists its keys.
  entries() {
    const held = {}

    for (const [key, value] of this.values) {
      if (value !== null) {
        held[key] = value
      }
    }

    return held
  }
}

// A storage double whose every call throws, as a browser that blocks
// storage does.
class ThrowingStorage {
  getItem() {
    throw new Error("storage blocked")
  }

  setItem() {
    throw new Error("storage blocked")
  }

  removeItem() {
    throw new Error("storage blocked")
  }
}

function unreachableStorage() {
  throw new Error("storage blocked")
}

// A storage double that answers reads and has no room for a write.
class FullStorage extends MemoryStorage {
  setItem() {
    throw new Error("quota exceeded")
  }
}

// A storage double that takes a write and keeps what it held.
class ForgetfulStorage extends MemoryStorage {
  setItem(key) {
    this.forgottenKey = key
  }
}

function settingsOver(storage) {
  const warnings = []
  const settings = openStoredSettings({storage: () => storage, warn: (description) => { warnings.push(description) }})
  return {settings, warnings}
}

const favoriteA = {stopId: "1_100", name: "Pine St & 3rd Ave"}
const favoriteB = {stopId: "1_200", name: "Westlake Station"}

function favoritesText(count) {
  const favorites = Array.from({length: count}, favoriteNumbered)
  return JSON.stringify(favorites)
}

function favoriteNumbered(_value, index) {
  return {stopId: `1_${index}`, name: `Stop ${index}`}
}

const themeCases = [
  {name: "light", entries: {[StorageKey.theme]: "light"}, setting: ThemeSetting.light},
  {name: "dark", entries: {[StorageKey.theme]: "dark"}, setting: ThemeSetting.dark},
  {name: "system as text", entries: {[StorageKey.theme]: "system"}, setting: ThemeSetting.system},
  {name: "an unknown theme", entries: {[StorageKey.theme]: "sepia"}, setting: ThemeSetting.system},
  {name: "a missing key", entries: {}, setting: ThemeSetting.system}
]

for (const themeCase of themeCases) {
  const {settings} = settingsOver(new MemoryStorage(themeCase.entries))
  const setting = settings.readTheme()
  deepStrictEqual(setting, themeCase.setting, `theme read: ${themeCase.name}`)
}

const themeWriteCases = [
  {setting: ThemeSetting.light, stored: "light"},
  {setting: ThemeSetting.dark, stored: "dark"},
  {setting: ThemeSetting.system, stored: undefined}
]

for (const writeCase of themeWriteCases) {
  const storage = new MemoryStorage({[StorageKey.theme]: "dark"})
  const {settings} = settingsOver(storage)
  settings.writeTheme(writeCase.setting)
  deepStrictEqual(storage.entries()[StorageKey.theme], writeCase.stored, `theme write: ${writeCase.setting}`)
}

const filter = {agency: ["1"], route: ["1_100479"]}

const filterCases = [
  {name: "a filter", entries: {[StorageKey.vehicleFilter]: JSON.stringify(filter)}, read: {kind: FilterKind.found, filter}, warningCount: 0},
  {name: "JSON null", entries: {[StorageKey.vehicleFilter]: "null"}, read: {kind: FilterKind.none}, warningCount: 0},
  {name: "text that is not JSON", entries: {[StorageKey.vehicleFilter]: "{agency"}, read: {kind: FilterKind.none}, warningCount: 1},
  {name: "a missing key", entries: {}, read: {kind: FilterKind.none}, warningCount: 0}
]

for (const filterCase of filterCases) {
  const {settings, warnings} = settingsOver(new MemoryStorage(filterCase.entries))
  const read = settings.readVehicleFilter()
  deepStrictEqual(read, filterCase.read, `filter read: ${filterCase.name}`)
  deepStrictEqual(warnings.length, filterCase.warningCount, `filter read warnings: ${filterCase.name}`)
}

{
  const storage = new MemoryStorage({})
  const {settings} = settingsOver(storage)
  settings.writeVehicleFilter(filter)
  deepStrictEqual(storage.entries()[StorageKey.vehicleFilter], JSON.stringify(filter), "filter write")
  settings.removeVehicleFilter()
  deepStrictEqual(storage.entries()[StorageKey.vehicleFilter], undefined, "filter remove")
}

const followCases = [
  {name: "true", entries: {[StorageKey.locationFollow]: "true"}, isOn: true},
  {name: "false as text", entries: {[StorageKey.locationFollow]: "false"}, isOn: false},
  {name: "another case", entries: {[StorageKey.locationFollow]: "TRUE"}, isOn: false},
  {name: "a missing key", entries: {}, isOn: false}
]

deepStrictEqual(StorageKey.locationFollow, "gobusgo:snap-to-location", "the location button keeps the snap's key")

for (const followCase of followCases) {
  const {settings} = settingsOver(new MemoryStorage(followCase.entries))
  const isOn = settings.readLocationFollow()
  deepStrictEqual(isOn, followCase.isOn, `location button read: ${followCase.name}`)
}

{
  const storage = new MemoryStorage({})
  const {settings} = settingsOver(storage)
  settings.writeLocationFollow(true)
  deepStrictEqual(storage.entries()[StorageKey.locationFollow], "true", "location button left on")
  settings.writeLocationFollow(false)
  deepStrictEqual(storage.entries()[StorageKey.locationFollow], undefined, "location button turned off")
}

// The offline use setting's cases store the current version, so no
// migration runs before the read.
const offlineUseCases = [
  {name: "on", entries: {[StorageKey.offlineUse]: "on"}, enabled: true},
  {name: "another text", entries: {[StorageKey.offlineUse]: "true"}, enabled: false},
  {name: "a missing key, the default", entries: {}, enabled: false}
]

deepStrictEqual(StorageKey.offlineUse, "gobusgo:offline-use", "the offline use setting's key")

for (const offlineUseCase of offlineUseCases) {
  const entries = {...offlineUseCase.entries, [StorageKey.schemaVersion]: VERSION_TEXT}
  const {settings} = settingsOver(new MemoryStorage(entries))
  const enabled = settings.readOfflineUseEnabled()
  deepStrictEqual(enabled, offlineUseCase.enabled, `offline use read: ${offlineUseCase.name}`)
}

const offlineUseWriteCases = [
  {enabled: true, stored: "on"},
  {enabled: false, stored: undefined}
]

for (const writeCase of offlineUseWriteCases) {
  const storage = new MemoryStorage({[StorageKey.offlineUse]: "on", [StorageKey.schemaVersion]: VERSION_TEXT})
  const {settings} = settingsOver(storage)
  settings.writeOfflineUseEnabled(writeCase.enabled)
  deepStrictEqual(storage.entries()[StorageKey.offlineUse], writeCase.stored, `offline use write: ${writeCase.enabled}`)
}

const showDirectionCases = [
  {name: "off", entries: {[StorageKey.showDirection]: "off"}, isShown: false},
  {name: "another text", entries: {[StorageKey.showDirection]: "on"}, isShown: true},
  {name: "a missing key", entries: {}, isShown: true}
]

deepStrictEqual(StorageKey.showDirection, "gobusgo:show-direction", "the direction setting's key")

for (const showCase of showDirectionCases) {
  const {settings} = settingsOver(new MemoryStorage(showCase.entries))
  const isShown = settings.readShowDirection()
  deepStrictEqual(isShown, showCase.isShown, `direction setting read: ${showCase.name}`)
}

const showDirectionWriteCases = [
  {isShown: false, stored: "off"},
  {isShown: true, stored: undefined}
]

for (const writeCase of showDirectionWriteCases) {
  const storage = new MemoryStorage({[StorageKey.showDirection]: "off"})
  const {settings} = settingsOver(storage)
  settings.writeShowDirection(writeCase.isShown)
  deepStrictEqual(storage.entries()[StorageKey.showDirection], writeCase.stored, `direction setting write: ${writeCase.isShown}`)
}

const motionDenialCases = [
  {name: "denied", entries: {[StorageKey.motionPermission]: "denied"}, isDenied: true},
  {name: "another text", entries: {[StorageKey.motionPermission]: "granted"}, isDenied: false},
  {name: "a missing key", entries: {}, isDenied: false}
]

deepStrictEqual(StorageKey.motionPermission, "gobusgo:motion-permission", "the motion denial's key")
deepStrictEqual(StorageKey.sudoku, "gobusgo:sudoku", "the Sudoku progress's key")
deepStrictEqual(StorageKey.gamesPrompt, "gobusgo:games-prompt", "the games prompt's key")
deepStrictEqual(StorageKey.trainSnakeBest, "gobusgo:train-snake-best", "the key of Train Snake's best run")
deepStrictEqual(StorageKey.solitaire, "gobusgo:solitaire", "the key of the Solitaire game")
deepStrictEqual(StorageKey.blackjack, "gobusgo:blackjack", "the key of the Blackjack run")

for (const denialCase of motionDenialCases) {
  const {settings} = settingsOver(new MemoryStorage(denialCase.entries))
  const isDenied = settings.readMotionPermissionDenied()
  deepStrictEqual(isDenied, denialCase.isDenied, `motion denial read: ${denialCase.name}`)
}

{
  const storage = new MemoryStorage({})
  const {settings} = settingsOver(storage)
  settings.writeMotionPermissionDenied()
  deepStrictEqual(storage.entries()[StorageKey.motionPermission], "denied", "motion denial stored")
}

const sharedVehicleCases = [
  {name: "on", entries: {[StorageKey.sharedVehicles]: "on"}, shown: true},
  {name: "another text", entries: {[StorageKey.sharedVehicles]: "true"}, shown: false},
  {name: "a missing key", entries: {}, shown: false}
]

for (const sharedVehicleCase of sharedVehicleCases) {
  const {settings} = settingsOver(new MemoryStorage(sharedVehicleCase.entries))
  const shown = settings.readSharedVehiclesShown()
  deepStrictEqual(shown, sharedVehicleCase.shown, `shared vehicles read: ${sharedVehicleCase.name}`)
}

const sharedVehicleWriteCases = [
  {shown: true, stored: "on"},
  {shown: false, stored: undefined}
]

for (const writeCase of sharedVehicleWriteCases) {
  const storage = new MemoryStorage({[StorageKey.sharedVehicles]: "on"})
  const {settings} = settingsOver(storage)
  settings.writeSharedVehiclesShown(writeCase.shown)
  deepStrictEqual(storage.entries()[StorageKey.sharedVehicles], writeCase.stored, `shared vehicles write: ${writeCase.shown}`)
}

const malformedEntries = [{stopId: ""}, {stopId: 7, name: "x"}, {stopId: "1_1"}, null, "1_2", favoriteB]
const extraFieldEntry = {...favoriteA, color: "red"}
const repeatedEntry = {stopId: favoriteA.stopId, name: "Other"}

const favoriteListCases = [
  {name: "two favorites in order", text: JSON.stringify([favoriteA, favoriteB]), countMax: COUNT_MAX, favorites: [favoriteA, favoriteB]},
  {name: "a missing key", text: undefined, countMax: COUNT_MAX, favorites: []},
  {name: "text that is not JSON", text: "[{", countMax: COUNT_MAX, favorites: []},
  {name: "an object, not a list", text: JSON.stringify(favoriteA), countMax: COUNT_MAX, favorites: []},
  {name: "entries of the wrong shape", text: JSON.stringify(malformedEntries), countMax: COUNT_MAX, favorites: [favoriteB]},
  {name: "extra fields", text: JSON.stringify([extraFieldEntry]), countMax: COUNT_MAX, favorites: [favoriteA]},
  {name: "a stop twice", text: JSON.stringify([favoriteA, repeatedEntry]), countMax: COUNT_MAX, favorites: [favoriteA]},
  {name: "more than the limit", text: favoritesText(COUNT_PAST_MAX), countMax: COUNT_MAX, favorites: JSON.parse(favoritesText(COUNT_MAX))},
  {name: "a page with no panel", text: JSON.stringify([favoriteA]), countMax: 0, favorites: []}
]

for (const listCase of favoriteListCases) {
  const entries = {}

  if (listCase.text !== undefined) {
    entries[StorageKey.favoriteStops] = listCase.text
  }

  const {settings} = settingsOver(new MemoryStorage(entries))
  const favorites = settings.listFavorites(listCase.countMax)
  deepStrictEqual(favorites, listCase.favorites, `favorites list: ${listCase.name}`)
}

function storedFavoritesOf(storage) {
  const text = storage.entries()[StorageKey.favoriteStops]
  return JSON.parse(text)
}

{
  const storage = new MemoryStorage({[StorageKey.favoriteStops]: JSON.stringify([favoriteA])})
  const {settings} = settingsOver(storage)
  const added = settings.addFavorite({favorite: favoriteB, countMax: COUNT_MAX})
  deepStrictEqual(added, {kind: FavoriteChangeKind.changed, favorites: [favoriteA, favoriteB]}, "favorites add")
  deepStrictEqual(storedFavoritesOf(storage), [favoriteA, favoriteB], "favorites add stored")
}

{
  const storage = new MemoryStorage({[StorageKey.favoriteStops]: JSON.stringify([favoriteA])})
  const {settings} = settingsOver(storage)
  const added = settings.addFavorite({favorite: favoriteA, countMax: COUNT_MAX})
  deepStrictEqual(added, {kind: FavoriteChangeKind.unchanged}, "favorites add of a favorite")
}

{
  const storage = new MemoryStorage({[StorageKey.favoriteStops]: favoritesText(COUNT_MAX)})
  const {settings} = settingsOver(storage)
  const added = settings.addFavorite({favorite: favoriteA, countMax: COUNT_MAX})
  deepStrictEqual(added, {kind: FavoriteChangeKind.unchanged}, "favorites add past the limit")
  deepStrictEqual(storage.entries()[StorageKey.favoriteStops], favoritesText(COUNT_MAX), "favorites add past the limit stored")
}

{
  const storage = new MemoryStorage({[StorageKey.favoriteStops]: JSON.stringify([favoriteA, favoriteB])})
  const {settings} = settingsOver(storage)
  const removed = settings.removeFavorite({stopId: favoriteA.stopId, countMax: COUNT_MAX})
  deepStrictEqual(removed, {kind: FavoriteChangeKind.changed, favorites: [favoriteB]}, "favorites remove")
  deepStrictEqual(storedFavoritesOf(storage), [favoriteB], "favorites remove stored")
  const unchanged = settings.removeFavorite({stopId: "1_999", countMax: COUNT_MAX})
  deepStrictEqual(unchanged, {kind: FavoriteChangeKind.unchanged}, "favorites remove of no favorite")
}

const favoriteC = {stopId: "1_300", name: "Othello Station"}
const threeFavorites = [favoriteA, favoriteB, favoriteC]

// Every move of every favorite of three to every index, with the order the
// list then holds.
const moveCases = [
  {stopId: favoriteA.stopId, index: 1, favorites: [favoriteB, favoriteA, favoriteC]},
  {stopId: favoriteA.stopId, index: 2, favorites: [favoriteB, favoriteC, favoriteA]},
  {stopId: favoriteB.stopId, index: 0, favorites: [favoriteB, favoriteA, favoriteC]},
  {stopId: favoriteB.stopId, index: 2, favorites: [favoriteA, favoriteC, favoriteB]},
  {stopId: favoriteC.stopId, index: 0, favorites: [favoriteC, favoriteA, favoriteB]},
  {stopId: favoriteC.stopId, index: 1, favorites: [favoriteA, favoriteC, favoriteB]}
]

for (const moveCase of moveCases) {
  const name = `favorites move of ${moveCase.stopId} to ${moveCase.index}`
  const storage = new MemoryStorage({[StorageKey.favoriteStops]: JSON.stringify(threeFavorites)})
  const {settings} = settingsOver(storage)
  const moved = settings.moveFavorite({stopId: moveCase.stopId, index: moveCase.index, countMax: COUNT_MAX})
  deepStrictEqual(moved, {kind: FavoriteChangeKind.changed, favorites: moveCase.favorites}, name)
  deepStrictEqual(storedFavoritesOf(storage), moveCase.favorites, `${name} stored`)

  // A page loaded again opens a module of its own over the same storage.
  const {settings: reloaded} = settingsOver(storage)
  deepStrictEqual(reloaded.listFavorites(COUNT_MAX), moveCase.favorites, `${name} after a reload`)
}

const unchangedMoveCases = [
  {name: "to where it stands", stopId: favoriteB.stopId, index: 1},
  {name: "of no favorite", stopId: "1_999", index: 0}
]

for (const moveCase of unchangedMoveCases) {
  const storage = new MemoryStorage({[StorageKey.favoriteStops]: JSON.stringify(threeFavorites)})
  const {settings} = settingsOver(storage)
  const moved = settings.moveFavorite({stopId: moveCase.stopId, index: moveCase.index, countMax: COUNT_MAX})
  deepStrictEqual(moved, {kind: FavoriteChangeKind.unchanged}, `favorites move ${moveCase.name}`)
  deepStrictEqual(storage.writeCounts.get(StorageKey.favoriteStops), undefined, `favorites move ${moveCase.name} writes nothing`)
}

{
  const storage = new MemoryStorage({[StorageKey.favoriteStops]: JSON.stringify(threeFavorites)})
  const {settings} = settingsOver(storage)
  const moved = settings.moveFavorite({stopId: favoriteA.stopId, index: threeFavorites.length, countMax: COUNT_MAX})
  deepStrictEqual(moved, {kind: FavoriteChangeKind.changed, favorites: [favoriteB, favoriteC, favoriteA]}, "favorites move past the end")
}

{
  const storage = new MemoryStorage({[StorageKey.favoriteStops]: JSON.stringify(threeFavorites)})
  const {settings} = settingsOver(storage)
  settings.moveFavorite({stopId: favoriteC.stopId, index: 0, countMax: COUNT_MAX})
  const favoriteD = {stopId: "1_400", name: "Mount Baker Station"}
  const added = settings.addFavorite({favorite: favoriteD, countMax: COUNT_MAX})
  const expected = [favoriteC, favoriteA, favoriteB, favoriteD]
  deepStrictEqual(added, {kind: FavoriteChangeKind.changed, favorites: expected}, "favorites add after a move appends")
}

const NEGATIVE_INDEX = -1
const FRACTIONAL_INDEX = 0.5

for (const index of [NEGATIVE_INDEX, FRACTIONAL_INDEX, Number.NaN]) {
  const {settings} = settingsOver(new MemoryStorage({[StorageKey.favoriteStops]: JSON.stringify(threeFavorites)}))
  throws(() => settings.moveFavorite({stopId: favoriteA.stopId, index, countMax: COUNT_MAX}), AssertionError, `favorites move to ${index} asserts`)
}

// Values a browser stored before the module existed that every version
// keeps as they are.
const unversionedEntries = {
  [StorageKey.theme]: "dark",
  [StorageKey.favoriteStops]: JSON.stringify([favoriteA, favoriteB]),
  [StorageKey.vehicleFilter]: JSON.stringify(filter),
  [StorageKey.locationFollow]: "true"
}

// The stored text of every key, as the module reads it before a migration.
const unversionedValues = {...absentEntries, ...unversionedEntries}

// The version whose migration merges the two offline settings into one,
// and the version that holds the two settings it merges.
const OFFLINE_MERGE_VERSION = 2
const OFFLINE_SPLIT_VERSION = OFFLINE_MERGE_VERSION - 1
const OFFLINE_SPLIT_VERSION_TEXT = String(OFFLINE_SPLIT_VERSION)

deepStrictEqual(RetiredStorageKey.offlineSchedules, "gobusgo:offline-schedules", "the retired offline schedules key")
deepStrictEqual(StorageKey.highScores, "gobusgo:high-scores", "the high scores key")
deepStrictEqual(RetiredStorageKey.offlineBasemap, "gobusgo:offline-basemap", "the retired offline map key")

{
  const migrated = migrateValues({version: 0, values: unversionedValues})
  deepStrictEqual(migrated, unversionedValues, "migration of unversioned values")
}

{
  const migrated = migrateValues({version: SCHEMA_VERSION, values: unversionedValues})
  deepStrictEqual(migrated, unversionedValues, "migration of current values")
}

// The split version's two offline settings become one: the map's "on" turns offline
// use on, every other rider's is off, and both retired keys are removed.
const offlineMergeCases = [
  {name: "the map on", entries: {[RetiredStorageKey.offlineBasemap]: "on"}, offlineUse: "on"},
  {
    name: "the map on and schedules off",
    entries: {[RetiredStorageKey.offlineBasemap]: "on", [RetiredStorageKey.offlineSchedules]: "off"},
    offlineUse: "on"
  },
  {name: "the map off, schedules on by default", entries: {}, offlineUse: undefined},
  {name: "schedules off", entries: {[RetiredStorageKey.offlineSchedules]: "off"}, offlineUse: undefined},
  {name: "the map with another text", entries: {[RetiredStorageKey.offlineBasemap]: "true"}, offlineUse: undefined}
]

for (const mergeCase of offlineMergeCases) {
  const values = {...absentEntries, ...unversionedEntries, ...mergeCase.entries}
  const migrated = migrateValues({version: OFFLINE_SPLIT_VERSION, values})
  const expected = {...unversionedValues}

  if (mergeCase.offlineUse !== undefined) {
    expected[StorageKey.offlineUse] = mergeCase.offlineUse
  }

  deepStrictEqual(migrated, expected, `offline merge: ${mergeCase.name}`)
}

for (const mergeCase of offlineMergeCases) {
  const entries = {...unversionedEntries, ...mergeCase.entries, [StorageKey.schemaVersion]: OFFLINE_SPLIT_VERSION_TEXT}
  const storage = new MemoryStorage(entries)
  const {settings} = settingsOver(storage)
  const enabled = settings.readOfflineUseEnabled()
  const expected = {...unversionedEntries, [StorageKey.schemaVersion]: VERSION_TEXT}

  if (mergeCase.offlineUse !== undefined) {
    expected[StorageKey.offlineUse] = mergeCase.offlineUse
  }

  deepStrictEqual(enabled, mergeCase.offlineUse === "on", `offline merge read: ${mergeCase.name}`)
  deepStrictEqual(storage.entries(), expected, `offline merge stored, both retired keys gone: ${mergeCase.name}`)
}

{
  const entries = {[RetiredStorageKey.offlineBasemap]: "on", [RetiredStorageKey.offlineSchedules]: "off"}
  const storage = new MemoryStorage(entries)
  const {settings} = settingsOver(storage)
  settings.readTheme()
  const expected = {[StorageKey.offlineUse]: "on", [StorageKey.schemaVersion]: VERSION_TEXT}
  deepStrictEqual(storage.entries(), expected, "an unversioned map setting migrates through version 1 to offline use")
}

{
  const storage = new MemoryStorage(unversionedEntries)
  const {settings} = settingsOver(storage)
  settings.readTheme()
  settings.listFavorites(COUNT_MAX)
  settings.readLocationFollow()
  const expected = {...unversionedEntries, [StorageKey.schemaVersion]: VERSION_TEXT}
  deepStrictEqual(storage.entries(), expected, "first use stores the version and changes no value")
  deepStrictEqual(storage.writeCounts.get(StorageKey.schemaVersion), 1, "migration runs once")
}

{
  const storage = new MemoryStorage({})
  const {settings} = settingsOver(storage)
  settings.readOfflineUseEnabled()
  deepStrictEqual(storage.entries(), {[StorageKey.schemaVersion]: VERSION_TEXT}, "first use of empty storage stores the version only")
}

{
  const entries = {...unversionedEntries, [StorageKey.schemaVersion]: VERSION_TEXT}
  const storage = new MemoryStorage(entries)
  const {settings} = settingsOver(storage)
  settings.readTheme()
  deepStrictEqual(storage.writeCounts.size, 0, "current version writes nothing")
}

{
  const entries = {...unversionedEntries, [StorageKey.schemaVersion]: String(SCHEMA_VERSION + 1)}
  const storage = new MemoryStorage(entries)
  const {settings} = settingsOver(storage)
  const setting = settings.readTheme()
  deepStrictEqual(setting, ThemeSetting.dark, "a later version reads the values it can")
  deepStrictEqual(storage.entries(), entries, "a later version is left as it is")
}

{
  const storage = new MemoryStorage({...unversionedEntries, [StorageKey.schemaVersion]: "one"})
  const {settings} = settingsOver(storage)
  settings.readTheme()
  deepStrictEqual(storage.entries()[StorageKey.schemaVersion], VERSION_TEXT, "an unreadable version migrates as unversioned")
}

// The recent trips: each trip's two ends as the Trip tab holds them, most
// recent first, the newest added in front with an earlier copy of it
// dropped, at most the limit, and an entry of another shape left out.
const RECENT_COUNT_MAX = 3
const locationEnd = {kind: "location"}
const stopEndA = {kind: "stop", stopId: "1_100", name: "Westlake Station"}
const pointEndA = {kind: "point", name: "Pike Place Market", lat: 47.6094, lon: -122.3422}
const tripA = {from: locationEnd, to: pointEndA}
const tripB = {from: pointEndA, to: stopEndA}
const tripC = {from: stopEndA, to: pointEndA}
const malformedTrips = [
  {from: locationEnd},
  {from: locationEnd, to: {kind: "point", name: "Off the globe", lat: 91, lon: 0}},
  {from: locationEnd, to: {kind: "stop", stopId: "", name: "x"}},
  {from: {kind: "none"}, to: stopEndA},
  {from: locationEnd, to: locationEnd},
  null,
  tripB
]

const recentListCases = [
  {name: "two trips in order", text: JSON.stringify([tripA, tripB]), trips: [tripA, tripB]},
  {name: "a missing key", text: undefined, trips: []},
  {name: "text that is not JSON", text: "[{", trips: []},
  {name: "an object, not a list", text: JSON.stringify(tripA), trips: []},
  {name: "entries of the wrong shape", text: JSON.stringify(malformedTrips), trips: [tripB]},
  {name: "extra fields", text: JSON.stringify([{...tripA, at: 1, to: {...pointEndA, source: "osm"}}]), trips: [tripA]},
  {name: "a trip twice", text: JSON.stringify([tripA, tripA]), trips: [tripA]},
  {name: "more than the limit", text: JSON.stringify([tripA, tripB, tripC, {from: locationEnd, to: stopEndA}]), trips: [tripA, tripB, tripC]}
]

for (const listCase of recentListCases) {
  const entries = {}

  if (listCase.text !== undefined) {
    entries[StorageKey.recentTrips] = listCase.text
  }

  const {settings} = settingsOver(new MemoryStorage(entries))
  deepStrictEqual(settings.listRecentTrips(RECENT_COUNT_MAX), listCase.trips, `recent trips list: ${listCase.name}`)
}

{
  const storage = new MemoryStorage({[StorageKey.recentTrips]: JSON.stringify([tripA, tripB, tripC])})
  const {settings} = settingsOver(storage)
  deepStrictEqual(settings.addRecentTrip({trip: tripB, countMax: RECENT_COUNT_MAX}), [tripB, tripA, tripC], "recent trips: a trip again moves to the front")
  const tripD = {from: locationEnd, to: stopEndA}
  deepStrictEqual(settings.addRecentTrip({trip: tripD, countMax: RECENT_COUNT_MAX}), [tripD, tripB, tripA], "recent trips: the oldest leaves past the limit")
  deepStrictEqual(JSON.parse(storage.entries()[StorageKey.recentTrips]), [tripD, tripB, tripA], "recent trips: stored")
  throws(() => settings.addRecentTrip({trip: {from: locationEnd, to: {kind: "none"}}, countMax: RECENT_COUNT_MAX}), AssertionError, "recent trips: a trip with no To asserts")
}

const throwingCases = [
  {name: "storage whose calls throw", storage: () => new ThrowingStorage()},
  {name: "storage that cannot be reached", storage: unreachableStorage}
]

// The day's Sudoku. A record is a stand-in, since storing one judges nothing.
const SUDOKU_DATE = "2026-12-25"
const SUDOKU_DATE_NEXT = "2026-12-26"
const sudokuRecord = {puzzleVersion: 1, elapsedMs: 300, isSolved: false}
const sudokuEasy = {date: SUDOKU_DATE, level: "easy", record: sudokuRecord}
const sudokuHard = {date: SUDOKU_DATE, level: "hard", record: sudokuRecord}
const sudokuStored = {date: SUDOKU_DATE, levels: {easy: sudokuRecord}}

const sudokuReadCases = [
  {name: "a day's levels", text: JSON.stringify(sudokuStored), stored: sudokuStored, warningCount: 0},
  {name: "a missing key", text: null, stored: NO_PROGRESS, warningCount: 0},
  {name: "a value of another shape, which the worker refuses", text: "[1]", stored: [1], warningCount: 0},
  {name: "text that is not JSON", text: "{\"date\":", stored: NO_PROGRESS, warningCount: 1}
]

for (const {name, text, stored, warningCount} of sudokuReadCases) {
  const {settings, warnings} = settingsOver(new MemoryStorage({[StorageKey.sudoku]: text}))
  deepStrictEqual(settings.readSudokuProgress(), stored, `sudoku read: ${name}`)
  deepStrictEqual(warnings.length, warningCount, `sudoku read, warnings: ${name}`)
  settings.writeSudokuLevel(sudokuHard)
  const {levels} = settings.readSudokuProgress()
  deepStrictEqual(levels.hard, sudokuRecord, `sudoku stored over: ${name}`)
}

// Two tabs over one storage, each reading it again as it writes.
{
  const storage = new MemoryStorage({})
  const {settings: first} = settingsOver(storage)
  const {settings: second} = settingsOver(storage)
  first.writeSudokuLevel(sudokuEasy)
  strictEqual(second.writeSudokuLevel(sudokuHard), ProgressChangeKind.changed, "sudoku: a level stored says so")
  first.writeSudokuLevel(sudokuEasy)
  deepStrictEqual(second.readSudokuProgress(), {date: SUDOKU_DATE, levels: {hard: sudokuRecord, easy: sudokuRecord}}, "sudoku: each tab's level is kept")
  const solvedRecord = {...sudokuRecord, isSolved: true}
  second.writeSudokuLevel({...sudokuEasy, record: solvedRecord})
  strictEqual(first.writeSudokuLevel(sudokuEasy), ProgressChangeKind.behind, "sudoku: a level solved in another tab is ahead")
  deepStrictEqual(first.readSudokuProgress().levels.easy, solvedRecord, "sudoku: and stays solved")
  first.writeSudokuLevel({...sudokuEasy, isOverwriting: true})
  const writeCountBefore = storage.writeCounts.get(StorageKey.sudoku)
  const reopened = second.openSudokuDay(SUDOKU_DATE)
  deepStrictEqual(reopened, {date: SUDOKU_DATE, levels: {hard: sudokuRecord, easy: sudokuRecord}}, "sudoku: a day opened again is handed over as stored")
  deepStrictEqual(storage.writeCounts.get(StorageKey.sudoku), writeCountBefore, "sudoku: a day opened again writes nothing")
  const opened = second.openSudokuDay(SUDOKU_DATE_NEXT)
  deepStrictEqual(opened, {date: SUDOKU_DATE_NEXT, levels: {}}, "sudoku: a new date has no level")
  deepStrictEqual(first.readSudokuProgress(), opened, "sudoku: a new date drops the old levels")
  second.writeSudokuLevel({...sudokuEasy, date: SUDOKU_DATE_NEXT})
  const nextDay = {date: SUDOKU_DATE_NEXT, levels: {easy: sudokuRecord}}
  const writeCount = storage.writeCounts.get(StorageKey.sudoku)
  strictEqual(first.writeSudokuLevel(sudokuHard), ProgressChangeKind.unchanged, "sudoku: a session of another date is told apart")
  deepStrictEqual(first.readSudokuProgress(), nextDay, "sudoku: a session of another date changes nothing")
  deepStrictEqual(storage.writeCounts.get(StorageKey.sudoku), writeCount, "sudoku: a session of another date writes nothing")
  first.openSudokuDay(SUDOKU_DATE)
  first.writeSudokuLevel(sudokuHard)
  deepStrictEqual(second.readSudokuProgress(), {date: SUDOKU_DATE, levels: {hard: sudokuRecord}}, "sudoku: a start on an earlier date saves again")
}

// The best run of Train Snake.
const TRAIN_SNAKE_RIDERS = 12
const TRAIN_SNAKE_RIDERS_MORE = 30
const trainSnakeReadCases = [
  {name: "a count of riders", entries: {[StorageKey.trainSnakeBest]: "12"}, riderCount: TRAIN_SNAKE_RIDERS},
  {name: "no rider", entries: {[StorageKey.trainSnakeBest]: "0"}, riderCount: 0},
  {name: "a missing key", entries: {}, riderCount: 0},
  {name: "no text", entries: {[StorageKey.trainSnakeBest]: ""}, riderCount: 0},
  {name: "a word", entries: {[StorageKey.trainSnakeBest]: "best"}, riderCount: 0},
  {name: "a negative count", entries: {[StorageKey.trainSnakeBest]: "-3"}, riderCount: 0},
  {name: "a fraction", entries: {[StorageKey.trainSnakeBest]: "1.5"}, riderCount: 0},
  {name: "an exponent", entries: {[StorageKey.trainSnakeBest]: "1e3"}, riderCount: 0},
  {name: "a count past the whole numbers a double holds", entries: {[StorageKey.trainSnakeBest]: "9007199254740993"}, riderCount: 0},
  {name: "JSON", entries: {[StorageKey.trainSnakeBest]: "{\"riderCount\":12}"}, riderCount: 0}
]

for (const {name, entries, riderCount} of trainSnakeReadCases) {
  const storage = new MemoryStorage(entries)
  const {settings, warnings} = settingsOver(storage)
  deepStrictEqual(settings.readTrainSnakeBest(), riderCount, `train snake read: ${name}`)
  deepStrictEqual(settings.storeTrainSnakeBest(TRAIN_SNAKE_RIDERS_MORE), TRAIN_SNAKE_RIDERS_MORE, `train snake stored over: ${name}`)
  deepStrictEqual(storage.entries()[StorageKey.trainSnakeBest], "30", `train snake stored as text over: ${name}`)
  deepStrictEqual(warnings, [], `train snake read, warnings: ${name}`)
}

// Two tabs over one storage keep the higher of their best runs.
{
  const storage = new MemoryStorage({})
  const {settings: first} = settingsOver(storage)
  const {settings: second} = settingsOver(storage)
  first.storeTrainSnakeBest(TRAIN_SNAKE_RIDERS_MORE)
  const writeCount = storage.writeCounts.get(StorageKey.trainSnakeBest)
  strictEqual(second.storeTrainSnakeBest(TRAIN_SNAKE_RIDERS), TRAIN_SNAKE_RIDERS_MORE, "train snake: a tab behind is told the higher best run")
  strictEqual(second.storeTrainSnakeBest(TRAIN_SNAKE_RIDERS_MORE), TRAIN_SNAKE_RIDERS_MORE, "train snake: an equal run is no better")
  strictEqual(storage.writeCounts.get(StorageKey.trainSnakeBest), writeCount, "train snake: a run that is no better writes nothing")
  strictEqual(second.readTrainSnakeBest(), TRAIN_SNAKE_RIDERS_MORE, "train snake: the higher best run stays")
}

// The game of Solitaire. A record is a stand-in, since storing one judges only
// its shape.
const solitaireRecord = {version: 1, dealNumber: 3, deal: "AB", moves: "EB", revision: 1, elapsedMs: 300, isWon: false}
const solitaireValue = {record: solitaireRecord, refused: NO_STORED_GAME, agreed: NO_AGREEMENT}
const solitaireFound = {kind: StoredGameKind.found, record: solitaireRecord}
const solitaireReadCases = [
  {name: "a game", entries: {[StorageKey.solitaire]: JSON.stringify(solitaireRecord)}, stored: solitaireFound, warningCount: 0},
  {name: "a missing key", entries: {}, stored: NO_STORED_GAME, warningCount: 0},
  {name: "a value of another shape", entries: {[StorageKey.solitaire]: "[1]"}, stored: NO_STORED_GAME, warningCount: 0},
  {name: "a later deal of another version", entries: {[StorageKey.solitaire]: JSON.stringify({...solitaireRecord, version: 2, dealNumber: 9})}, stored: NO_STORED_GAME, warningCount: 0},
  {name: "text that is not JSON", entries: {[StorageKey.solitaire]: "{game"}, stored: NO_STORED_GAME, warningCount: 1}
]

for (const {name, entries, stored, warningCount} of solitaireReadCases) {
  const {settings, warnings} = settingsOver(new MemoryStorage(entries))
  deepStrictEqual(settings.readSolitaireGame(), stored, `solitaire read: ${name}`)
  strictEqual(warnings.length, warningCount, `solitaire read, warnings: ${name}`)
  strictEqual(settings.writeSolitaireGame(solitaireValue), GameWriteKind.stored, `solitaire stored over: ${name}`)
  deepStrictEqual(settings.readSolitaireGame(), solitaireFound, `solitaire stored over, read back: ${name}`)
}

// Two tabs over one storage keep the game that is ahead.
{
  const storage = new MemoryStorage({})
  const {settings: first} = settingsOver(storage)
  const {settings: second} = settingsOver(storage)
  const later = {...solitaireRecord, dealNumber: 4, revision: 0}
  second.writeSolitaireGame({...solitaireValue, record: later})
  const writeCount = storage.writeCounts.get(StorageKey.solitaire)
  strictEqual(first.writeSolitaireGame(solitaireValue), GameWriteKind.behind, "solitaire: a tab on an earlier deal is behind")
  strictEqual(storage.writeCounts.get(StorageKey.solitaire), writeCount, "solitaire: and writes nothing")
  strictEqual(first.writeSolitaireGame({...solitaireValue, refused: {kind: StoredGameKind.found, record: later}}), GameWriteKind.stored, "solitaire: a stored game the rules refused is written over")
  deepStrictEqual(second.readSolitaireGame(), solitaireFound, "solitaire: with the game")
}

// The run of Blackjack. A record is a stand-in, since storing one judges only
// its shape.
const blackjackRecord = {version: 1, runId: "run", handNumber: 2, chipsBefore: 120, hand: {bet: 20, cards: "SECRET", actions: "A"}}
const blackjackValue = {record: blackjackRecord, madeFrom: NO_STORED_RUN}
const blackjackFound = {kind: StoredRunKind.found, record: blackjackRecord}
const blackjackText = JSON.stringify(blackjackRecord)
const blackjackReadCases = [
  {name: "a run", text: blackjackText, stored: blackjackFound, messages: []},
  {name: "a run before its first deal", text: JSON.stringify({...blackjackRecord, hand: null}), stored: {kind: StoredRunKind.found, record: {...blackjackRecord, hand: null}}, messages: []},
  {name: "a missing key", text: null, stored: NO_STORED_RUN, messages: []},
  {name: "a value of another shape", text: "[1]", stored: NO_STORED_RUN, messages: []},
  {name: "a run of another version", text: JSON.stringify({...blackjackRecord, version: 2}), stored: NO_STORED_RUN, messages: []},
  {name: "text that is not JSON", text: blackjackText.replace("\"SECRET\"", "SECRET"), stored: NO_STORED_RUN, messages: ["the stored text is not JSON"]}
]

for (const {name, text, stored, messages} of blackjackReadCases) {
  const errorMessages = []
  const storage = new MemoryStorage({[StorageKey.blackjack]: text})
  const settings = openStoredSettings({storage: () => storage, warn: (_description, error) => { errorMessages.push(error.message) }})
  deepStrictEqual(settings.readBlackjackRun(), stored, `blackjack read: ${name}`)
  deepStrictEqual(errorMessages, messages, `blackjack read, warnings that quote nothing: ${name}`)
}

// Two tabs over one storage keep the run stored first.
{
  const storage = new MemoryStorage({})
  const {settings: first} = settingsOver(storage)
  const {settings: second} = settingsOver(storage)
  strictEqual(second.writeBlackjackRun(blackjackValue), RunWriteKind.stored, "blackjack: a run is stored where there is none")
  const writeCount = storage.writeCounts.get(StorageKey.blackjack)
  const other = {...blackjackRecord, runId: "other"}
  strictEqual(first.writeBlackjackRun({record: other, madeFrom: NO_STORED_RUN}), RunWriteKind.behind, "blackjack: another tab's run made from none is behind")
  strictEqual(storage.writeCounts.get(StorageKey.blackjack), writeCount, "blackjack: and writes nothing")
  strictEqual(first.writeBlackjackRun({record: other, madeFrom: second.readBlackjackRun()}), RunWriteKind.stored, "blackjack: one made from the stored record is written over it")
  deepStrictEqual(second.readBlackjackRun(), {kind: StoredRunKind.found, record: other}, "blackjack: with the run")
}

// A write that storage refuses, and one that does not hold, leave no run.
for (const Storage of [FullStorage, ForgetfulStorage]) {
  const storage = new Storage({[StorageKey.blackjack]: blackjackText, [StorageKey.schemaVersion]: VERSION_TEXT})
  const {settings} = settingsOver(storage)
  const next = {...blackjackRecord, handNumber: 3}
  strictEqual(settings.writeBlackjackRun({record: next, madeFrom: blackjackFound}), RunWriteKind.failed, "blackjack: a write that is not kept says so")
  deepStrictEqual(settings.readBlackjackRun(), NO_STORED_RUN, "blackjack: and leaves no earlier hand")
}

// The prompt about the games: its key is stored before it is shown, and by
// an opening of the Games tab.
const gamesPromptReadCases = [
  {name: "shown", entries: {[StorageKey.gamesPrompt]: "shown"}, wasShown: true},
  {name: "another text", entries: {[StorageKey.gamesPrompt]: "true"}, wasShown: false},
  {name: "a missing key", entries: {}, wasShown: false}
]

for (const {name, entries, wasShown} of gamesPromptReadCases) {
  const {settings} = settingsOver(new MemoryStorage(entries))
  deepStrictEqual(settings.readGamesPromptShown(), wasShown, `games prompt read: ${name}`)
}

{
  const storage = new MemoryStorage({})
  const {settings: first} = settingsOver(storage)
  const {settings: second} = settingsOver(storage)
  deepStrictEqual(second.readGamesPromptShown(), false, "games prompt: not shown before the first tab stores it")
  deepStrictEqual(first.storeGamesPromptShown(), true, "games prompt: a write that holds")
  deepStrictEqual(storage.entries()[StorageKey.gamesPrompt], "shown", "games prompt: stored")
  deepStrictEqual(second.readGamesPromptShown(), true, "games prompt: a second tab reads what the first stored")
}

const unheldGamesPromptCases = [
  {name: "a write a full storage refuses", storage: new FullStorage({[StorageKey.schemaVersion]: VERSION_TEXT}), refusals: ["Games prompt not stored"]},
  {name: "a write that does not hold", storage: new ForgetfulStorage({[StorageKey.schemaVersion]: VERSION_TEXT}), refusals: []}
]

for (const {name, storage, refusals} of unheldGamesPromptCases) {
  const {settings, warnings} = settingsOver(storage)
  deepStrictEqual(settings.storeGamesPromptShown(), false, `games prompt: ${name}`)
  deepStrictEqual(warnings, refusals, `games prompt, warnings: ${name}`)
}

// A change of the high scores that notes one finish.
const notedScores = {...NO_SCORES, noted: {...NO_SCORES.noted, solitaire: ["won"]}}

function noting() {
  return {scores: notedScores, outcome: "noted"}
}

// A full storage.
{
  const {settings, warnings} = settingsOver(new FullStorage({[StorageKey.sudoku]: JSON.stringify(sudokuStored), [StorageKey.schemaVersion]: VERSION_TEXT}))
  strictEqual(settings.isHighScoresStored(), true, "high scores: none has been refused before a change")
  settings.writeSudokuLevel(sudokuHard)
  deepStrictEqual(settings.readSudokuProgress(), sudokuStored, "sudoku: a full storage keeps what it held")
  deepStrictEqual(warnings, ["Sudoku progress not stored"], "sudoku: a write a full storage refuses is warned of")
  strictEqual(settings.storeTrainSnakeBest(TRAIN_SNAKE_RIDERS), TRAIN_SNAKE_RIDERS, "train snake: a full storage leaves the run the best the page knows")
  deepStrictEqual(warnings, ["Sudoku progress not stored", "Best run of Train Snake not stored"], "train snake: a write a full storage refuses is warned of")
  strictEqual(settings.writeSolitaireGame(solitaireValue), GameWriteKind.failed, "solitaire: a write a full storage refuses says so")
  strictEqual(warnings.pop(), "Solitaire game not stored", "solitaire: and is warned of")
  strictEqual(settings.writeBlackjackRun(blackjackValue), RunWriteKind.failed, "blackjack: a write a full storage refuses says so")
  strictEqual(warnings.pop(), "Blackjack run not stored", "blackjack: and is warned of")
  strictEqual(settings.changeHighScores(noting), "noted", "high scores: a change a full storage refuses is made all the same")
  strictEqual(settings.isHighScoresStored(), false, "high scores: and is known to end with the page")
  strictEqual(warnings.pop(), "High scores not stored", "high scores: and is warned of")
  deepStrictEqual(settings.readHighScores(), notedScores, "high scores: and the page goes on with it")
}

for (const throwingCase of throwingCases) {
  const warnings = []
  const settings = openStoredSettings({storage: throwingCase.storage, warn: (description) => { warnings.push(description) }})
  const theme = settings.readTheme()
  const read = settings.readVehicleFilter()
  const followed = settings.readLocationFollow()
  const enabled = settings.readOfflineUseEnabled()
  const favorites = settings.listFavorites(COUNT_MAX)
  const isShown = settings.readShowDirection()
  const isDenied = settings.readMotionPermissionDenied()
  settings.writeTheme(ThemeSetting.dark)
  settings.writeVehicleFilter(filter)
  settings.removeVehicleFilter()
  settings.writeLocationFollow(true)
  settings.writeOfflineUseEnabled(true)
  settings.writeShowDirection(false)
  settings.writeMotionPermissionDenied()
  const added = settings.addFavorite({favorite: favoriteA, countMax: COUNT_MAX})
  const sudokuRead = settings.readSudokuProgress()
  settings.writeSudokuLevel(sudokuEasy)
  const sudokuOpened = settings.openSudokuDay(SUDOKU_DATE)
  const trainSnakeRead = settings.readTrainSnakeBest()
  const trainSnakeStored = settings.storeTrainSnakeBest(TRAIN_SNAKE_RIDERS)
  const solitaireRead = settings.readSolitaireGame()
  const solitaireWritten = settings.writeSolitaireGame(solitaireValue)
  const blackjackRead = settings.readBlackjackRun()
  const blackjackWritten = settings.writeBlackjackRun(blackjackValue)
  const scoresRead = settings.readHighScores()
  const scoresChanged = settings.changeHighScores(noting)
  const isScoresStored = settings.isHighScoresStored()
  const wasPromptShown = settings.readGamesPromptShown()
  const isPromptStored = settings.storeGamesPromptShown()
  const removed = settings.removeFavorite({stopId: favoriteA.stopId, countMax: COUNT_MAX})
  const recents = settings.listRecentTrips(COUNT_MAX)
  const recentAdded = settings.addRecentTrip({trip: tripA, countMax: COUNT_MAX})

  deepStrictEqual(recents, [], `${throwingCase.name}: recent trips`)
  deepStrictEqual(sudokuRead, NO_PROGRESS, `${throwingCase.name}: sudoku`)
  deepStrictEqual(sudokuOpened, {date: SUDOKU_DATE, levels: {}}, `${throwingCase.name}: sudoku opened`)
  deepStrictEqual(trainSnakeRead, 0, `${throwingCase.name}: train snake`)
  deepStrictEqual(trainSnakeStored, TRAIN_SNAKE_RIDERS, `${throwingCase.name}: train snake stored`)
  deepStrictEqual(solitaireRead, NO_STORED_GAME, `${throwingCase.name}: solitaire`)
  strictEqual(solitaireWritten, GameWriteKind.failed, `${throwingCase.name}: solitaire not stored`)
  deepStrictEqual(blackjackRead, NO_STORED_RUN, `${throwingCase.name}: blackjack`)
  strictEqual(blackjackWritten, RunWriteKind.failed, `${throwingCase.name}: blackjack not stored`)
  deepStrictEqual(scoresRead, NO_SCORES, `${throwingCase.name}: high scores`)
  strictEqual(scoresChanged, "noted", `${throwingCase.name}: high scores changed`)
  strictEqual(isScoresStored, false, `${throwingCase.name}: high scores not stored`)
  deepStrictEqual(recentAdded, [tripA], `${throwingCase.name}: recent trip added`)
  deepStrictEqual(wasPromptShown, true, `${throwingCase.name}: games prompt reads as shown`)
  deepStrictEqual(isPromptStored, false, `${throwingCase.name}: games prompt not stored`)
  deepStrictEqual(theme, ThemeSetting.system, `${throwingCase.name}: theme`)
  deepStrictEqual(read, {kind: FilterKind.none}, `${throwingCase.name}: filter`)
  deepStrictEqual(followed, false, `${throwingCase.name}: location button`)
  deepStrictEqual(enabled, false, `${throwingCase.name}: offline use`)
  deepStrictEqual(favorites, [], `${throwingCase.name}: favorites`)
  deepStrictEqual(isShown, true, `${throwingCase.name}: direction setting`)
  deepStrictEqual(isDenied, false, `${throwingCase.name}: motion denial`)
  deepStrictEqual(added, {kind: FavoriteChangeKind.changed, favorites: [favoriteA]}, `${throwingCase.name}: add`)
  deepStrictEqual(removed, {kind: FavoriteChangeKind.unchanged}, `${throwingCase.name}: remove`)
  deepStrictEqual(warnings.length, THROWING_WARNING_COUNT, `${throwingCase.name}: warnings`)
}

// The theme script of the offline screen, run against a storage double, a
// document double whose one theme-color meta element records its content,
// and a system that prefers light or dark.
const scriptMatch = OFFLINE_SCREEN.match(/<script>([\s\S]*?)<\/script>/)
const offlineThemeScript = new Function("localStorage", "document", "matchMedia", scriptMatch[1])
const THEME_COLOR_SELECTOR = "meta[name=\"theme-color\"]"

class ThemeColorMeta {
  constructor() {
    this.attributes = {}
  }

  setAttribute(name, value) {
    this.attributes[name] = value
  }
}

function offlineScreenRun({storage, systemDark}) {
  const meta = new ThemeColorMeta()

  function querySelector(selector) {
    deepStrictEqual(selector, THEME_COLOR_SELECTOR, "offline screen: the element the script looks up")
    return meta
  }

  function matchMedia(query) {
    deepStrictEqual(query, "(prefers-color-scheme: dark)", "offline screen: the media query")
    return {matches: systemDark}
  }

  const document = {documentElement: {dataset: {}}, querySelector}
  offlineThemeScript(storage, document, matchMedia)
  return {theme: document.documentElement.dataset.theme, themeColor: meta.attributes.content}
}

function offlineScreenTheme(storage) {
  const run = offlineScreenRun({storage, systemDark: false})
  return run.theme
}

deepStrictEqual(
  OFFLINE_SCREEN.match(/<meta name="theme-color"[^>]*>/g),
  [`<meta name="theme-color" content="${themeColor(Theme.light)}">`],
  "offline screen: one theme-color meta element, light until the script runs"
)

for (const themeCase of themeCases) {
  for (const systemDark of [false, true]) {
    const storage = new MemoryStorage(themeCase.entries)
    const run = offlineScreenRun({storage, systemDark})
    const theme = resolveTheme({setting: themeCase.setting, systemDark})
    deepStrictEqual(run.themeColor, themeColor(theme), `offline screen theme color: ${themeCase.name}, system dark: ${systemDark}`)
  }
}

for (const systemDark of [false, true]) {
  const run = offlineScreenRun({storage: new ThrowingStorage(), systemDark})
  const theme = resolveTheme({setting: ThemeSetting.system, systemDark})
  deepStrictEqual(run.themeColor, themeColor(theme), `offline screen theme color: storage that throws, system dark: ${systemDark}`)
}

deepStrictEqual(STORED_THEMES, [ThemeSetting.light, ThemeSetting.dark], "stored themes")

for (const themeCase of themeCases) {
  const {settings} = settingsOver(new MemoryStorage(themeCase.entries))
  const setting = settings.readTheme()
  let expected = undefined

  if (STORED_THEMES.includes(setting)) {
    expected = setting
  }

  const storage = new MemoryStorage(themeCase.entries)
  const theme = offlineScreenTheme(storage)
  deepStrictEqual(theme, expected, `offline screen theme: ${themeCase.name}`)
}

{
  const storage = new ThrowingStorage()
  const theme = offlineScreenTheme(storage)
  deepStrictEqual(theme, undefined, "offline screen theme: storage that throws")
}

console.log("stored settings check passed")
