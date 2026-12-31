// The rider's settings and favorites this browser keeps, and the one module
// that reads and writes them. Every key lives in local storage as text, and
// every read is synchronous, so the stored filter is offered before the map
// asks for markers and the favorites are read whenever a hook needs them.
// The key names, the schema version, and the stored themes come from the
// imported contract data, a JSON file that code outside the bundle can read
// as well. Nothing here reads the document; storage is the one dependency,
// and it is passed in.
//
// The contract, which a native app reimplements in its own store:
//
// - `gobusgo:theme`: the rider's theme, the text "light" or "dark". No key
//   is Match system, the default, and any other text reads as Match system.
//   Losing it draws the page in the system's theme.
// - `gobusgo:favorite-stops`: the rider's favorite stops as a JSON list in
//   the rider's order, at most the six of
//   `GobusgoWeb.VehicleLive.OpenStops.favorite_count_max/0`, for example
//   `[{"stopId":"1_100","name":"Pine St & 3rd Ave"}]`. A new favorite is
//   added at the end, and a move puts one favorite at another index; the
//   first entry is the one the rider puts first. An entry needs a
//   non-empty string `stopId` and a string `name`; an entry of another
//   shape, a stop listed again, and the entries past the limit are left out.
//   No key, text that is not JSON, and a value that is not a list read as
//   no favorite. Losing it loses every favorite, the one value the rider
//   wrote by hand.
// - `gobusgo:recent-trips`: the trips the rider planned last, as a JSON
//   list, the most recent first, at most the count each read and write
//   names, eight on the vehicle page, for example
//   `[{"from":{"kind":"location"},"to":{"kind":"point","name":"Pike Place Market","lat":47.6094,"lon":-122.3422}}]`.
//   Each trip holds its `from` and `to` ends, each `{"kind":"location"}`
//   (a From end alone), `{"kind":"stop","stopId","name"}` with a non-empty
//   string `stopId` and a string `name`, or `{"kind":"point","name","lat",
//   "lon"}` with a string `name` and a position in degrees on the globe;
//   the rider's own position is never stored, only that the trip started
//   from it. A trip planned again moves to the front. An entry of another
//   shape, a trip listed again, and the entries past the limit are left
//   out; no key, text that is not JSON, and a value that is not a list read
//   as no trip. Losing it empties the Recent group of the Trip tab's search.
// - `gobusgo:vehicle-filter`: the vehicle page's last accepted filter as
//   JSON, for example `{"agency":["1"],"route":["1_100479"]}`. Any JSON
//   value but null is offered to the page, which judges it again and has a
//   refused one removed. No key, null, and text that is not JSON read as no
//   filter. Losing it shows every vehicle.
// - `gobusgo:snap-to-location`: the text "true" while the rider left the
//   location button on, Following or Located, or in the resume a restore
//   falls back to, never a position; turning the button off and a denial
//   remove the key. Any other text, and no key, read as off. Losing it ends
//   the follow on load.
// - `gobusgo:offline-use`: the text "on" while the rider keeps Save for
//   offline use turned on, which saves the schedules and, where the basemap
//   has an offline extract, the map. No key is off, the default, and any
//   other text reads as off. Losing it stops saving, and the next page that
//   connects removes what was saved.
// - `gobusgo:shared-vehicles`: the text "on" while the rider keeps the shared
//   scooter and bike layer on. No key is off, the default, and any other
//   text reads as off. Losing it turns the layer off.
// - `gobusgo:show-direction`: the text "off" while the rider keeps Show my
//   direction turned off, never a heading. No key is on, the default, and
//   any other text reads as on. Losing it draws the cone on the dot again.
// - `gobusgo:motion-permission`: the text "denied" once the browser's
//   motion permission prompt was answered with a denial, so the page never
//   asks again. Any other text, and no key, read as never denied. Losing it
//   asks once more on the next click that starts following.
// - `gobusgo:sudoku`: the day's Sudoku as JSON, `{"date":"2026-12-25",
//   "levels":{"easy":{...}}}`: the rider's date by the device's calendar and
//   the record of each level started on it, under `easy`, `medium`, or
//   `hard`. A record is `{puzzleVersion, givens, digits, notes, history,
//   changeCount, elapsedMs, isSolved}`: the version of the puzzles that made
//   it, a whole number; the given digit, the digit, and the notes of each of
//   the 81 cells, with 0 for none and bit n of the notes for the digit n + 1;
//   each change that can be undone, at most 500, as three numbers, its cell
//   and the digit and notes the cell held before; how many changes made it,
//   with 0 for no such number; the milliseconds played; and whether it is
//   solved, which the rules work out anew. A start or a
//   reopen of the game on another date than the stored one, earlier or later,
//   stores its date with no level. A level is stored over the value read at
//   that moment: the other levels of its date are kept, and a level of
//   another date than the stored one is not stored, nor one whose stored
//   record is ahead of it: solved where it is not, or of more changes, or of
//   as many and more time played. A stored record that the rules refuse, or
//   that says it is solved and is not, is written over. No key, text
//   that is not JSON, a value of another shape, and one of another date read
//   as no progress, and a record the rules refuse as a level not started.
//   Losing it starts the day's puzzles over.
// - `gobusgo:games-prompt`: the text "shown" once this browser has shown the
//   prompt that says games are available, or opened the Games tab, so the
//   prompt does not come again. It is stored before the prompt appears. Any
//   other text, and no key, read as not shown, and storage that throws reads
//   as shown. Losing it shows the prompt once more, through its last date.
// - `gobusgo:train-snake-best`: how many riders the best run of Train Snake
//   picked up, as decimal text, for example "24". It is written only over a
//   lower one, read at that moment, so of two tabs the higher count stays. No
//   key, and any text that is not a whole number, read as none, which is the
//   same as 0 riders. Losing it loses the best run.
// - `gobusgo:solitaire`: the latest deal of Solitaire stored and how far it is
//   played, as JSON, `{"version":1,"dealNumber":3,"deal":"…","moves":"…",
//   "revision":12,"elapsedMs":48000,"isWon":false}`: the version of this
//   shape; the deal's number, one more than that of the deal before it; the 52
//   cards in the order they were dealt, a character each; the moves from the
//   deal on, the oldest first, two characters each; how many moves and undos
//   made it; the milliseconds played; and whether it is won, which the rules
//   work out anew. The characters are the 64 digits of base 64, `A` for 0. A
//   card is its suit, of spades, hearts, clubs, and diamonds, times 13 plus its
//   rank from 0, and a move is the core's code of it. A write reads the key
//   again and stores nothing over a record that is ahead: of a later deal, or
//   won where it is not, or of a higher revision, or of as high a one and more
//   time played. Nor does it store a deal not begun over a started game that is
//   not won and that the rider has not agreed to end. A record that the rules
//   refuse, or whose `isWon` they do not bear out, is written over whatever its
//   numbers are. A won game stays until the next deal. No key, text that is not
//   JSON, and a value of another shape or version read as no game, which deals a
//   new one, and so does a record the rules refuse. Losing it loses the game in
//   play.
// - `gobusgo:blackjack`: the run of Blackjack and the hand dealt last, as JSON,
//   `{"version":1,"runId":"…","handNumber":7,"chipsBefore":140,"hand":
//   {"bet":20,"cards":"…","actions":"AB"}}`: the version of this shape; a text
//   drawn at random that no other run has; the hand's number, from 1; the chips
//   before its bet; and its bet, its first 43 cards in the order they are dealt,
//   and the actions made, a character each. Before the first deal `hand` is null.
//   The characters are those of Solitaire's record, a card is the number it is
//   there, and an action is the core's code of it. The cards hold the dealer's
//   hidden one and those not drawn yet, so neither the record nor a part of its
//   text is shown or logged. A write names the record it was made from, reads the
//   key again, and stores nothing over any other record but an earlier one of its
//   own run: one of fewer hands, or of as many and fewer actions. A write that
//   storage refuses, or does not hold, removes the key, so no reload goes back to
//   an earlier hand. A run that is over stays until the next one. No key, text
//   that is not JSON, and a value of another shape or version read as no run,
//   which begins a new one, and so does a record the rules refuse. Losing it
//   loses the run in play.
// - `gobusgo:high-scores`: the scores that are in no high score list yet, and the
//   ends of games already noted, as JSON, `{"version":1,"unsent":{"solitaire":
//   {"open":{"finishId":"…","entryId":"…","score":312},"given":null}},"noted":
//   {"solitaire":["…"]}}`: the version of this shape, and under the name of each
//   list its two scores and its noted ids. `open` waits for the rider's initials,
//   and `given` holds them as `initials`, three letters from A to Z, and waits for
//   the server's answer; each is null for none. A `finishId`, 1 to 64 characters,
//   tells one game's end from another; an `entryId`, 32 lowercase hexadecimal
//   digits drawn at random, is the score's to the server; and a `score` is a whole
//   number from 1 to 360000, of seconds, riders, or chips. The last 20 ids of a
//   list are kept, the oldest first. A score or an id of another shape is left
//   out. No key, text that is not JSON or is longer than 65536 characters, and a
//   value of another shape read as nothing kept, and so does one of a later
//   version, which is not written over. A write reads the key again and changes
//   what it holds then, in one task. Where the key is blocked, or refuses a write,
//   the page goes on with a value of its own, and stores it at a later change
//   where the key still holds what it did. Losing it loses the scores not sent.
// - `gobusgo:stored-settings-version`: the schema version of the keys
//   above, as decimal text, now "2". A key added whose absence reads as its
//   default, as the recent trips and the last nine are, leaves the stored
//   values as they are and needs no migration, so it keeps the version.
//
// The retired keys, which only a migration reads, and which it removes:
//
// - `gobusgo:offline-schedules`: version 1's "off" while saving schedules
//   was turned off, on by default.
// - `gobusgo:offline-basemap`: version 1's "on" while saving the map was
//   turned on, off by default.
//
// The migration rule: on its first use in a page, the module reads the
// version, runs the migration from each earlier version to the next in
// order, and stores the current version. No version key is version 0, the
// keys stored before this module existed, whose shapes are version 1's, so
// its migration is the identity; text that is not a version reads as 0.
// Version 1 to 2 merges the two offline settings: `gobusgo:offline-use` is
// "on" where `gobusgo:offline-basemap` was "on" and absent otherwise, and
// both retired keys are removed. A version later than this module's,
// stored by a later release, is left as it is, and each value is read with
// the checks above.
//
// Storage that throws, as in a private window, reads as each key's default,
// the games prompt's key apart, and writes nothing, and every call that
// throws is logged through `warn`.

import contract from "./stored_settings.json" with {type: "json"}
import {assertCondition} from "#core/assert.js"
import {NO_STORED_RUN, RunWriteKind, isWriteBehind, storedRunOf} from "./blackjack_progress.js"
import {NO_SCORES, storedScoresOf, textOfScores} from "./high_scores_progress.js"
import {GameWriteKind, NO_STORED_GAME, isBehind, storedGameOf} from "./solitaire_progress.js"
import {NO_PROGRESS, ProgressChangeKind, progressAfter, progressOpened} from "./sudoku_progress.js"
import {Theme, ThemeSetting, parseSetting} from "./theme.js"

/** The schema version of the stored keys. */
export const SCHEMA_VERSION = contract.schemaVersion

/** The local storage key of each stored value. */
export const StorageKey = Object.freeze({...contract.keys})

/** The local storage key of each value an earlier version stored, which only a migration reads. */
export const RetiredStorageKey = Object.freeze({...contract.retiredKeys})

/** The texts of `gobusgo:theme` that name a theme; anything else is Match system. */
export const STORED_THEMES = Object.freeze([...contract.storedThemes])

/** The kinds of a read of the stored vehicle filter. */
export const FilterKind = Object.freeze({found: "found", none: "none"})

/** The kinds of the outcome of adding, removing, or moving a favorite. */
export const FavoriteChangeKind = Object.freeze({changed: "changed", unchanged: "unchanged"})

const LOCATION_FOLLOW_STORED = "true"
const OFFLINE_USE_ON = "on"
const OFFLINE_BASEMAP_ON = "on"
const SHOW_DIRECTION_OFF = "off"
const MOTION_PERMISSION_DENIED = "denied"
const SHARED_VEHICLES_SHOWN = "on"
const GAMES_PROMPT_SHOWN = "shown"
const UNVERSIONED = 0
const NO_RIDERS = 0

// Whether a page goes on with high scores of its own, which storage did not take.
const OwnScoresKind = Object.freeze({none: "none", kept: "kept"})
const NO_OWN_SCORES = Object.freeze({kind: OwnScoresKind.none})
const UNREADABLE_SCORES = Object.freeze({scores: NO_SCORES, isWritable: false, text: null})

// The kinds of a stored entry read back as a favorite, a recent trip, or an
// end of one.
const EntryKind = Object.freeze({favorite: "favorite", trip: "trip", end: "end", malformed: "malformed"})

// The kinds of a stored end of a recent trip, as the Trip tab's ends name
// them.
const StoredEndKind = Object.freeze({location: "location", stop: "stop", point: "point"})
const LATITUDE_DEGREES_MAX = 90
const LONGITUDE_DEGREES_MAX = 180

const themes = Object.values(Theme)
assertCondition(Number.isSafeInteger(SCHEMA_VERSION), "the schema version must be an integer, got: " + String(SCHEMA_VERSION))
const isEveryStoredTheme = STORED_THEMES.every(isTheme)
assertCondition(isEveryStoredTheme, "every stored theme must be a theme, got: " + STORED_THEMES.join(", "))

// The migration from each version to the next, at the index of the version
// it starts from. Each takes and returns the stored text of every key.
const migrations = Object.freeze([migrateUnversioned, mergeOfflineSettings])
assertCondition(migrations.length === SCHEMA_VERSION, `there must be one migration per version, got ${migrations.length} for version ${SCHEMA_VERSION}`)

function isTheme(value) {
  return themes.includes(value)
}

function migrateUnversioned(values) {
  return values
}

// Version 1 to 2: the rider who saved the map keeps offline use on, and
// every other rider, the schedules setting's default included, has it off.
function mergeOfflineSettings(values) {
  const merged = {...values, [RetiredStorageKey.offlineSchedules]: null, [RetiredStorageKey.offlineBasemap]: null}
  const isMapSaved = values[RetiredStorageKey.offlineBasemap] === OFFLINE_BASEMAP_ON

  if (isMapSaved) {
    merged[StorageKey.offlineUse] = OFFLINE_USE_ON
  } else {
    merged[StorageKey.offlineUse] = null
  }

  return merged
}

/**
 * The stored text of every key, `values`, keyed by key, as version
 * `version` holds it, migrated to the current version. A version later
 * than the current one is returned as it is.
 */
export function migrateValues({version, values}) {
  assertCondition(Number.isSafeInteger(version), "version must be an integer, got: " + String(version))
  assertCondition(version >= UNVERSIONED, "version must not be negative, got: " + String(version))
  let migrated = values

  for (let index = version; index < migrations.length; index += 1) {
    migrated = migrations[index](migrated)
  }

  return migrated
}

/**
 * The stored settings over the storage `storage` returns, a function so
 * that a browser which throws on reaching local storage throws inside the
 * fallback. `warn` receives a description and the error of every storage
 * call that throws, and is the one place a failure is logged.
 */
export function openStoredSettings({storage, warn}) {
  let isMigrated = false
  // The high scores that a write did not store, with the text storage held then.
  let ownScores = NO_OWN_SCORES

  // Runs `operation` on the storage, after the migration on first use, and
  // returns `fallback` when storage or the parse of what it holds throws.
  function guarded({description, fallback, operation}) {
    migrateOnce()

    try {
      const reached = storage()
      return operation(reached)
    } catch (error) {
      warn(description, error)
      return fallback
    }
  }

  // The migration runs at most once per page, so storage that throws warns
  // of it once.
  function migrateOnce() {
    if (isMigrated) {
      return
    }

    isMigrated = true

    try {
      const reached = storage()
      migrateStorage(reached)
    } catch (error) {
      warn("Stored settings not migrated", error)
    }
  }

  function listFavorites(countMax) {
    return guarded({
      description: "Stored favorite stops not readable",
      fallback: [],
      operation: (reached) => listFavoritesFrom({reached, countMax})
    })
  }

  function listRecentTrips(countMax) {
    return guarded({
      description: "Stored recent trips not readable",
      fallback: [],
      operation: (reached) => recentTripsTextOf({text: reached.getItem(StorageKey.recentTrips), countMax})
    })
  }

  function readSudokuProgress() {
    return guarded({description: "Sudoku progress not readable", fallback: NO_PROGRESS, operation: readSudokuProgressFrom})
  }

  // Stores the progress of `change` where it is changed, and returns the
  // value the page goes on with, which is `stored` where it is not.
  function storeSudokuChange({stored, change}) {
    if (change.kind !== ProgressChangeKind.changed) {
      return stored
    }

    guarded({
      description: "Sudoku progress not stored",
      fallback: undefined,
      operation: (reached) => { writeSudokuProgressTo({reached, progress: change.progress}) }
    })
    return change.progress
  }

  function readTrainSnakeBest() {
    return guarded({description: "Best run of Train Snake not readable", fallback: NO_RIDERS, operation: readTrainSnakeBestFrom})
  }

  function readSolitaireGame() {
    return guarded({description: "Solitaire game not readable", fallback: NO_STORED_GAME, operation: readSolitaireGameFrom})
  }

  function readBlackjackRun() {
    return guarded({description: "Blackjack run not readable", fallback: NO_STORED_RUN, operation: readBlackjackRunFrom})
  }

  // The high scores the page goes on with, and whether they can be written: over
  // another window's, which is any text but the one a write was refused over, a
  // page writes none of its own.
  function highScoresNow() {
    const read = guarded({description: "High scores not readable", fallback: UNREADABLE_SCORES, operation: readHighScoresFrom})

    if (ownScores.kind === OwnScoresKind.none) {
      return read
    }

    return {...read, scores: ownScores.scores, isWritable: read.isWritable && read.text === ownScores.text}
  }

  function writeHighScores({scores, isWritable}) {
    if (!isWritable) {
      return false
    }

    return guarded({
      description: "High scores not stored",
      fallback: false,
      operation: (reached) => writeHighScoresTo({reached, scores})
    })
  }

  // Stores the favorites of `change` when it changed them, and returns it.
  function storeChange(change) {
    if (change.kind === FavoriteChangeKind.changed) {
      guarded({
        description: "Favorite stops not stored",
        fallback: undefined,
        operation: (reached) => { writeFavoritesTo({reached, favorites: change.favorites}) }
      })
    }

    return change
  }

  return Object.freeze({
    /** The rider's theme setting, Match system when none is stored. */
    readTheme() {
      return guarded({description: "Theme setting not readable", fallback: ThemeSetting.system, operation: readThemeFrom})
    },

    /** Stores the theme setting `setting`; Match system is stored as no key. */
    writeTheme(setting) {
      guarded({
        description: "Theme setting not stored",
        fallback: undefined,
        operation: (reached) => { writeThemeTo({reached, setting}) }
      })
    },

    /** The stored vehicle filter, as a `FilterKind` member. */
    readVehicleFilter() {
      return guarded({description: "Stored vehicle filter not readable", fallback: {kind: FilterKind.none}, operation: readVehicleFilterFrom})
    },

    /** Stores the vehicle filter `filter`, a value JSON encodes. */
    writeVehicleFilter(filter) {
      guarded({
        description: "Vehicle filter not stored",
        fallback: undefined,
        operation: (reached) => { writeVehicleFilterTo({reached, filter}) }
      })
    },

    /** Removes the stored vehicle filter. */
    removeVehicleFilter() {
      guarded({description: "Stored vehicle filter not removed", fallback: undefined, operation: removeVehicleFilterFrom})
    },

    /** Whether the rider left the location button on, in Following or Located. */
    readLocationFollow() {
      return guarded({description: "Stored location button not readable", fallback: false, operation: readLocationFollowFrom})
    },

    /** Stores whether the rider left the location button on; off is stored as no key. */
    writeLocationFollow(isOn) {
      guarded({
        description: "Location button not stored",
        fallback: undefined,
        operation: (reached) => { writeLocationFollowTo({reached, isOn}) }
      })
    },

    /** Whether Save for offline use is on; off is the default. */
    readOfflineUseEnabled() {
      return guarded({description: "Offline use setting not readable", fallback: false, operation: readOfflineUseEnabledFrom})
    },

    /** Stores whether Save for offline use is on; off is stored as no key. */
    writeOfflineUseEnabled(enabled) {
      guarded({
        description: "Offline use setting not stored",
        fallback: undefined,
        operation: (reached) => { writeOfflineUseEnabledTo({reached, enabled}) }
      })
    },

    /** Whether Show my direction is on, the default. */
    readShowDirection() {
      return guarded({description: "Direction setting not readable", fallback: true, operation: readShowDirectionFrom})
    },

    /** Stores whether Show my direction is on; on is stored as no key. */
    writeShowDirection(isShown) {
      guarded({
        description: "Direction setting not stored",
        fallback: undefined,
        operation: (reached) => { writeShowDirectionTo({reached, isShown}) }
      })
    },

    /** Whether the browser's motion permission prompt was answered with a denial. */
    readMotionPermissionDenied() {
      return guarded({description: "Motion permission denial not readable", fallback: false, operation: readMotionPermissionDeniedFrom})
    },

    /** Stores that the motion permission prompt was answered with a denial. */
    writeMotionPermissionDenied() {
      guarded({description: "Motion permission denial not stored", fallback: undefined, operation: writeMotionPermissionDeniedTo})
    },

    /** Whether the rider keeps the shared scooter and bike layer on; off is the default. */
    readSharedVehiclesShown() {
      return guarded({description: "Shared vehicles setting not readable", fallback: false, operation: readSharedVehiclesShownFrom})
    },

    /** Stores whether the shared scooter and bike layer is on; off is stored as no key. */
    writeSharedVehiclesShown(shown) {
      guarded({
        description: "Shared vehicles setting not stored",
        fallback: undefined,
        operation: (reached) => { writeSharedVehiclesShownTo({reached, shown}) }
      })
    },

    /** Whether this browser has shown the prompt about the games or opened their tab; storage that cannot say reads as shown. */
    readGamesPromptShown() {
      return guarded({description: "Games prompt not readable", fallback: true, operation: readGamesPromptShownFrom})
    },

    /** Stores that the prompt about the games was shown, and returns whether storage holds it now. */
    storeGamesPromptShown() {
      return guarded({description: "Games prompt not stored", fallback: false, operation: storeGamesPromptShownIn})
    },

    /** What this browser keeps of the day's Sudoku, whatever it holds, or `NO_PROGRESS`. */
    readSudokuProgress,

    /**
     * What this browser keeps of the Sudoku of `date`, for a start or a reopen
     * on it. What is kept of any other date, earlier or later, is dropped.
     */
    openSudokuDay(date) {
      const stored = readSudokuProgress()
      const change = progressOpened({stored, date})
      return storeSudokuChange({stored, change})
    },

    /**
     * Stores the record of one level, `{date, level, record, isOverwriting}`,
     * beside the other levels of its date as storage holds them now, and
     * returns the `ProgressChangeKind` of what that does. It is not stored
     * where storage holds another date, nor, unless `isOverwriting`, where
     * the record storage holds of that level is ahead, which is `behind`.
     */
    writeSudokuLevel(value) {
      const stored = readSudokuProgress()
      const change = progressAfter({stored, value})
      storeSudokuChange({stored, change})
      return change.kind
    },

    /** How many riders the best run of Train Snake this browser keeps picked up, 0 for none. */
    readTrainSnakeBest,

    /**
     * Stores a run of Train Snake with `riderCount` riders where it beats the
     * best run storage holds now, and returns the riders of the better of the
     * two, which are more than `riderCount` where another tab's run is ahead.
     */
    storeTrainSnakeBest(riderCount) {
      assertCondition(Number.isSafeInteger(riderCount), "a run's riders must be a whole number, got: " + String(riderCount))
      const bestRiderCount = readTrainSnakeBest()

      if (riderCount <= bestRiderCount) {
        return bestRiderCount
      }

      guarded({
        description: "Best run of Train Snake not stored",
        fallback: undefined,
        operation: (reached) => { reached.setItem(StorageKey.trainSnakeBest, String(riderCount)) }
      })
      return riderCount
    },

    /** What this browser keeps of Solitaire, of a `StoredGameKind`: the record of its latest deal, or none. */
    readSolitaireGame,

    /**
     * Stores the record of `value`, `{record, refused, agreed}`, a value to
     * store of a Solitaire session, and returns the `GameWriteKind` of what
     * became of it. It is `behind`, and not stored, where `isBehind` says that
     * the record storage holds now is to be gone on with.
     */
    writeSolitaireGame(value) {
      const stored = readSolitaireGame()

      if (isBehind({stored, value})) {
        return GameWriteKind.behind
      }

      return guarded({
        description: "Solitaire game not stored",
        fallback: GameWriteKind.failed,
        operation: (reached) => writeSolitaireGameTo({reached, record: value.record})
      })
    },

    /** What this browser keeps of Blackjack, of a `StoredRunKind`: the record of its run, or none. */
    readBlackjackRun,

    /**
     * Stores the record of `value`, `{record, madeFrom}`, a value to store of a
     * Blackjack session, and returns the `RunWriteKind` of what became of it. It
     * is `behind`, and not stored, where `isWriteBehind` says that storage holds
     * a record of another window. Where it is `failed`, no record is kept.
     */
    writeBlackjackRun(value) {
      const stored = readBlackjackRun()

      if (isWriteBehind({stored, value})) {
        return RunWriteKind.behind
      }

      const written = guarded({
        description: "Blackjack run not stored",
        fallback: RunWriteKind.failed,
        operation: (reached) => writeBlackjackRunTo({reached, record: value.record})
      })

      if (written === RunWriteKind.failed) {
        guarded({description: "Stored Blackjack run not removed", fallback: undefined, operation: removeBlackjackRunFrom})
      }

      return written
    },

    /** The high scores this browser keeps, `{unsent, noted}`, each by the name of a list. */
    readHighScores() {
      return highScoresNow().scores
    },

    /** Whether storage holds the last change of the high scores, which otherwise ends with the page. */
    isHighScoresStored() {
      return ownScores.kind === OwnScoresKind.none
    },

    /**
     * Changes the high scores by `rule`, which takes them as they are now and
     * returns `{scores, outcome}`, and returns the outcome. A change that storage
     * does not take is kept for as long as the page is.
     */
    changeHighScores(rule) {
      const {scores: before, isWritable, text} = highScoresNow()
      const {scores, outcome} = rule(before)

      if (scores === before) {
        return outcome
      }

      if (writeHighScores({scores, isWritable})) {
        ownScores = NO_OWN_SCORES
      } else {
        ownScores = {kind: OwnScoresKind.kept, scores, text}
      }

      return outcome
    },

    /** The stored favorites, each once, at most `countMax` of them. */
    listFavorites,

    /** The stored recent trips, most recent first, each once, at most `countMax` of them. */
    listRecentTrips,

    /**
     * Stores `trip`, its `from` and `to` ends, as the most recent trip, in
     * front of an earlier copy of it, which leaves, and of the others, at
     * most `countMax` kept, and returns the trips stored.
     */
    addRecentTrip({trip, countMax}) {
      const read = tripOf(trip)
      assertCondition(read.kind === EntryKind.trip, "a recent trip must have two ends of a stored shape")
      const recents = listRecentTrips(countMax)
      const key = tripKey(read.trip)
      const others = recents.filter((kept) => tripKey(kept) !== key)
      const changed = [read.trip, ...others].slice(0, countMax)

      guarded({
        description: "Recent trips not stored",
        fallback: undefined,
        operation: (reached) => { reached.setItem(StorageKey.recentTrips, JSON.stringify(changed)) }
      })

      return changed
    },

    /**
     * Adds `favorite`, a stop's `stopId` and `name`, after the other
     * favorites, as a `FavoriteChangeKind` member. A stop that is a favorite
     * already, and a favorite past `countMax`, leave the favorites unchanged.
     */
    addFavorite({favorite, countMax}) {
      const favorites = listFavorites(countMax)
      const change = favoritesAdded({favorites, favorite, countMax})
      return storeChange(change)
    },

    /**
     * Removes the favorite of the stop `stopId`, of at most `countMax`
     * favorites, as a `FavoriteChangeKind` member.
     */
    removeFavorite({stopId, countMax}) {
      const favorites = listFavorites(countMax)
      const change = favoritesRemoved({favorites, stopId})
      return storeChange(change)
    },

    /**
     * Moves the favorite of the stop `stopId`, of at most `countMax`
     * favorites, to `index` among them, as a `FavoriteChangeKind` member;
     * an index past the end moves it to the end. A stop that is no
     * favorite, and a move to where it stands, leave the favorites
     * unchanged.
     */
    moveFavorite({stopId, index, countMax}) {
      assertCondition(Number.isSafeInteger(index), "a favorite's index must be an integer, got: " + String(index))
      assertCondition(index >= 0, "a favorite's index must not be negative, got: " + String(index))
      const favorites = listFavorites(countMax)
      const change = favoritesMoved({favorites, stopId, index})
      return storeChange(change)
    }
  })
}

function browserStorage() {
  return window.localStorage
}

function warnInConsole(description, error) {
  console.warn(description, error)
}

/** The stored settings of this browser's local storage. */
export const storedSettings = openStoredSettings({storage: browserStorage, warn: warnInConsole})

// The operations over a reached storage. Each runs inside the fallback of
// `openStoredSettings`, so a call that throws reads as the key's default.

function readThemeFrom(reached) {
  const text = reached.getItem(StorageKey.theme)
  return parseSetting(text)
}

function writeThemeTo({reached, setting}) {
  if (setting === ThemeSetting.system) {
    reached.removeItem(StorageKey.theme)
  } else {
    reached.setItem(StorageKey.theme, setting)
  }
}

function readVehicleFilterFrom(reached) {
  const text = reached.getItem(StorageKey.vehicleFilter)
  return filterOf(text)
}

function writeVehicleFilterTo({reached, filter}) {
  const text = JSON.stringify(filter)
  reached.setItem(StorageKey.vehicleFilter, text)
}

function removeVehicleFilterFrom(reached) {
  reached.removeItem(StorageKey.vehicleFilter)
}

function readLocationFollowFrom(reached) {
  return reached.getItem(StorageKey.locationFollow) === LOCATION_FOLLOW_STORED
}

function writeLocationFollowTo({reached, isOn}) {
  if (isOn) {
    reached.setItem(StorageKey.locationFollow, LOCATION_FOLLOW_STORED)
  } else {
    reached.removeItem(StorageKey.locationFollow)
  }
}

function readOfflineUseEnabledFrom(reached) {
  return reached.getItem(StorageKey.offlineUse) === OFFLINE_USE_ON
}

function writeOfflineUseEnabledTo({reached, enabled}) {
  if (enabled) {
    reached.setItem(StorageKey.offlineUse, OFFLINE_USE_ON)
  } else {
    reached.removeItem(StorageKey.offlineUse)
  }
}

function readShowDirectionFrom(reached) {
  return reached.getItem(StorageKey.showDirection) !== SHOW_DIRECTION_OFF
}

function writeShowDirectionTo({reached, isShown}) {
  if (isShown) {
    reached.removeItem(StorageKey.showDirection)
  } else {
    reached.setItem(StorageKey.showDirection, SHOW_DIRECTION_OFF)
  }
}

function readMotionPermissionDeniedFrom(reached) {
  return reached.getItem(StorageKey.motionPermission) === MOTION_PERMISSION_DENIED
}

function writeMotionPermissionDeniedTo(reached) {
  reached.setItem(StorageKey.motionPermission, MOTION_PERMISSION_DENIED)
}

function readSharedVehiclesShownFrom(reached) {
  return reached.getItem(StorageKey.sharedVehicles) === SHARED_VEHICLES_SHOWN
}

function writeSharedVehiclesShownTo({reached, shown}) {
  if (shown) {
    reached.setItem(StorageKey.sharedVehicles, SHARED_VEHICLES_SHOWN)
  } else {
    reached.removeItem(StorageKey.sharedVehicles)
  }
}

function readGamesPromptShownFrom(reached) {
  return reached.getItem(StorageKey.gamesPrompt) === GAMES_PROMPT_SHOWN
}

function storeGamesPromptShownIn(reached) {
  reached.setItem(StorageKey.gamesPrompt, GAMES_PROMPT_SHOWN)
  return readGamesPromptShownFrom(reached)
}

function listFavoritesFrom({reached, countMax}) {
  const text = reached.getItem(StorageKey.favoriteStops)
  return favoritesTextOf({text, countMax})
}

function writeFavoritesTo({reached, favorites}) {
  const text = JSON.stringify(favorites)
  reached.setItem(StorageKey.favoriteStops, text)
}

function readSudokuProgressFrom(reached) {
  const text = reached.getItem(StorageKey.sudoku)

  if (text === null) {
    return NO_PROGRESS
  }

  return JSON.parse(text)
}

function writeSudokuProgressTo({reached, progress}) {
  const text = JSON.stringify(progress)
  reached.setItem(StorageKey.sudoku, text)
}

function readTrainSnakeBestFrom(reached) {
  const text = reached.getItem(StorageKey.trainSnakeBest)
  return wholeNumberOf({text, fallback: NO_RIDERS})
}

// No key is null, which parses as the null it is and reads as no game.
function readSolitaireGameFrom(reached) {
  const text = reached.getItem(StorageKey.solitaire)
  const value = JSON.parse(text)
  return storedGameOf(value)
}

function writeSolitaireGameTo({reached, record}) {
  const text = JSON.stringify(record)
  reached.setItem(StorageKey.solitaire, text)
  return GameWriteKind.stored
}

// No key is null, which parses as the null it is and reads as no run.
function readBlackjackRunFrom(reached) {
  const text = reached.getItem(StorageKey.blackjack)
  const value = blackjackValueOf(text)
  return storedRunOf(value)
}

// A browser's own parse error can quote the text, which names the dealer's
// hidden card, so the error that is logged is one that says nothing of it.
function blackjackValueOf(text) {
  try {
    return JSON.parse(text)
  } catch {
    throw new SyntaxError("the stored text is not JSON")
  }
}

function writeBlackjackRunTo({reached, record}) {
  const text = JSON.stringify(record)
  reached.setItem(StorageKey.blackjack, text)

  if (reached.getItem(StorageKey.blackjack) === text) {
    return RunWriteKind.stored
  }

  return RunWriteKind.failed
}

function removeBlackjackRunFrom(reached) {
  reached.removeItem(StorageKey.blackjack)
}

function readHighScoresFrom(reached) {
  const text = reached.getItem(StorageKey.highScores)
  return {...storedScoresOf(text), text}
}

function writeHighScoresTo({reached, scores}) {
  const text = textOfScores(scores)
  reached.setItem(StorageKey.highScores, text)
  return reached.getItem(StorageKey.highScores) === text
}

function migrateStorage(reached) {
  const versionText = reached.getItem(StorageKey.schemaVersion)
  const version = wholeNumberOf({text: versionText, fallback: UNVERSIONED})

  if (version >= SCHEMA_VERSION) {
    return
  }

  const values = storedValues(reached)
  const migrated = migrateValues({version, values})
  writeChangedValues({reached, values, migrated})
  reached.setItem(StorageKey.schemaVersion, String(SCHEMA_VERSION))
}

// Every key a migration reads or writes: the current ones and the retired
// ones it removes.
function migratedKeys() {
  return [...Object.values(StorageKey), ...Object.values(RetiredStorageKey)]
}

function storedValues(reached) {
  const values = {}

  for (const key of migratedKeys()) {
    values[key] = reached.getItem(key)
  }

  return values
}

function writeChangedValues({reached, values, migrated}) {
  for (const key of migratedKeys()) {
    const isChanged = migrated[key] !== values[key]
    const isRemoved = isChanged && migrated[key] === null

    if (isRemoved) {
      reached.removeItem(key)
    } else if (isChanged) {
      reached.setItem(key, migrated[key])
    }
  }
}

// The whole number `text` writes in decimal digits, or `fallback` for no text
// and for any other.
function wholeNumberOf({text, fallback}) {
  const isDigits = text !== null && /^\d+$/.test(text)
  const number = Number(text)
  const isWholeNumber = isDigits && Number.isSafeInteger(number)

  if (isWholeNumber) {
    return number
  } else {
    return fallback
  }
}

function filterOf(text) {
  if (text === null) {
    return {kind: FilterKind.none}
  }

  const filter = JSON.parse(text)

  if (filter === null) {
    return {kind: FilterKind.none}
  } else {
    return {kind: FilterKind.found, filter}
  }
}

function favoritesTextOf({text, countMax}) {
  if (text === null) {
    return []
  }

  const value = JSON.parse(text)
  return favoritesOf({value, countMax})
}

function favoritesOf({value, countMax}) {
  const favorites = []

  if (Array.isArray(value) === false) {
    return favorites
  }

  for (const entry of value.slice(0, countMax)) {
    const read = favoriteOf(entry)

    if (read.kind === EntryKind.favorite) {
      const isNew = favorites.every((kept) => kept.stopId !== read.favorite.stopId)

      if (isNew) {
        favorites.push(read.favorite)
      }
    }
  }

  return favorites
}

function favoriteOf(value) {
  const isObject = typeof value === "object" && value !== null
  const hasStopIdText = isObject && typeof value.stopId === "string"
  const hasStopId = hasStopIdText && value.stopId !== ""
  const isFavorite = hasStopId && typeof value.name === "string"

  if (isFavorite) {
    return {kind: EntryKind.favorite, favorite: {stopId: value.stopId, name: value.name}}
  } else {
    return {kind: EntryKind.malformed}
  }
}

function recentTripsTextOf({text, countMax}) {
  if (text === null) {
    return []
  }

  const value = JSON.parse(text)
  const trips = []

  if (Array.isArray(value) === false) {
    return trips
  }

  for (const entry of value) {
    const read = tripOf(entry)
    const isTrip = read.kind === EntryKind.trip
    const isNew = isTrip && trips.every((kept) => tripKey(kept) !== tripKey(read.trip))
    const isKept = isNew && trips.length < countMax

    if (isKept) {
      trips.push(read.trip)
    }
  }

  return trips
}

// A stored trip read back with only the fields of its two ends, or
// malformed: its To end a stop or a point, and its From end any end.
function tripOf(value) {
  const isObject = typeof value === "object" && value !== null

  if (!isObject) {
    return {kind: EntryKind.malformed}
  }

  const from = endOf(value.from)
  const to = endOf(value.to)
  const isPair = from.kind === EntryKind.end && to.kind === EntryKind.end
  const isToPlaced = isPair && to.end.kind !== StoredEndKind.location

  if (isToPlaced) {
    return {kind: EntryKind.trip, trip: {from: from.end, to: to.end}}
  }

  return {kind: EntryKind.malformed}
}

function endOf(value) {
  const isObject = typeof value === "object" && value !== null

  if (!isObject) {
    return {kind: EntryKind.malformed}
  }

  switch (value.kind) {
    case StoredEndKind.location:
      return {kind: EntryKind.end, end: {kind: StoredEndKind.location}}
    case StoredEndKind.stop:
      return stopEndOf(value)
    case StoredEndKind.point:
      return pointEndOf(value)
    default:
      return {kind: EntryKind.malformed}
  }
}

function stopEndOf(value) {
  const read = favoriteOf(value)

  if (read.kind === EntryKind.favorite) {
    return {kind: EntryKind.end, end: {kind: StoredEndKind.stop, stopId: read.favorite.stopId, name: read.favorite.name}}
  }

  return {kind: EntryKind.malformed}
}

function isCoordinate({value, max}) {
  return Number.isFinite(value) && Math.abs(value) <= max
}

function pointEndOf(value) {
  const isNamed = typeof value.name === "string"
  const isLatitude = isCoordinate({value: value.lat, max: LATITUDE_DEGREES_MAX})
  const isLongitude = isCoordinate({value: value.lon, max: LONGITUDE_DEGREES_MAX})
  const isPlaced = isLatitude && isLongitude
  const isPoint = isNamed && isPlaced

  if (isPoint) {
    return {kind: EntryKind.end, end: {kind: StoredEndKind.point, name: value.name, lat: value.lat, lon: value.lon}}
  }

  return {kind: EntryKind.malformed}
}

// The text that tells one trip from another: each end's stop, its
// position, or the rider's location, and never a name.
function tripKey(trip) {
  return `${endKey(trip.from)}>${endKey(trip.to)}`
}

function endKey(end) {
  switch (end.kind) {
    case StoredEndKind.location:
      return StoredEndKind.location
    case StoredEndKind.stop:
      return `${StoredEndKind.stop}:${end.stopId}`
    case StoredEndKind.point:
      return `${StoredEndKind.point}:${end.lat},${end.lon}`
    default:
      return assertCondition(false, "a stored end of unknown kind: " + end.kind)
  }
}

// The favorites `favorites` with `favorite` after them, or unchanged for a
// stop that is a favorite already and for favorites that hold `countMax`.
function favoritesAdded({favorites, favorite, countMax}) {
  const isNew = favorites.every((kept) => kept.stopId !== favorite.stopId)
  const hasRoom = favorites.length < countMax
  const isAddable = isNew && hasRoom

  if (isAddable) {
    const changed = [...favorites, {stopId: favorite.stopId, name: favorite.name}]
    return {kind: FavoriteChangeKind.changed, favorites: changed}
  } else {
    return {kind: FavoriteChangeKind.unchanged}
  }
}

function favoritesRemoved({favorites, stopId}) {
  const kept = favorites.filter((favorite) => favorite.stopId !== stopId)

  if (kept.length < favorites.length) {
    return {kind: FavoriteChangeKind.changed, favorites: kept}
  } else {
    return {kind: FavoriteChangeKind.unchanged}
  }
}

// The favorites `favorites` with that of `stopId` at `index`, the end for
// an index past it, or unchanged for a stop that is no favorite and for a
// favorite that stands at `index` already.
function favoritesMoved({favorites, stopId, index}) {
  const fromIndex = favorites.findIndex((favorite) => favorite.stopId === stopId)
  const isFavorite = fromIndex >= 0
  const lastIndex = favorites.length - 1
  const toIndex = Math.min(index, lastIndex)
  const isMoved = isFavorite && toIndex !== fromIndex

  if (isMoved) {
    const others = favorites.filter((favorite) => favorite.stopId !== stopId)
    const moved = favorites[fromIndex]
    const changed = [...others.slice(0, toIndex), moved, ...others.slice(toIndex)]
    return {kind: FavoriteChangeKind.changed, favorites: changed}
  } else {
    return {kind: FavoriteChangeKind.unchanged}
  }
}
