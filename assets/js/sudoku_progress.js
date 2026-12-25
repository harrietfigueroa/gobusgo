// What this browser keeps of a day's Sudoku: one value, `{date, levels}`, the
// rider's date and the record of each level started on it, under the level's
// name. Everything here is pure: what storage holds and the time are handed
// in. Nothing here judges a game, so a record passes through as it is, and
// only whether it says it is solved is read.

import {assertCondition} from "#core/assert.js"
import {SudokuLevel} from "./games_messages.js"

/** The value of a browser that keeps no Sudoku. */
export const NO_PROGRESS = Object.freeze({})

/** The kinds of what storing a level's record does to the stored value. */
export const ProgressChangeKind = Object.freeze({changed: "changed", unchanged: "unchanged"})

/** How far a level is on a date: not started, started, or solved. */
export const LevelProgress = Object.freeze({none: "none", started: "started", solved: "solved"})

const DayKind = Object.freeze({readable: "readable", unreadable: "unreadable"})
const UNREADABLE = Object.freeze({kind: DayKind.unreadable})
const UNCHANGED = Object.freeze({kind: ProgressChangeKind.unchanged})
const DATE_PATTERN = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/
const YEAR_LENGTH = 4
const MONTH_LENGTH = 2
const DAY_LENGTH = 2
const levelNames = Object.values(SudokuLevel)

function isDate(value) {
  return typeof value === "string" && DATE_PATTERN.test(value)
}

function isObject(value) {
  return typeof value === "object" && value !== null
}

function isRecord(value) {
  return isObject(value) && !Array.isArray(value)
}

// The date and levels of `stored`, whatever storage held.
function dayOf(stored) {
  if (!isRecord(stored)) {
    return UNREADABLE
  }

  const {date, levels} = stored
  const isReadable = isDate(date) && isRecord(levels)

  if (isReadable) {
    return {kind: DayKind.readable, date, levels}
  }

  return UNREADABLE
}

// Another writer's value can hold any names, and only the levels there are
// bound what a change writes back.
function knownLevels(levels) {
  const known = {}

  for (const name of levelNames) {
    if (Object.hasOwn(levels, name)) {
      known[name] = levels[name]
    }
  }

  return known
}

/**
 * The change that storing `value`, `{date, level, record}`, makes to `stored`,
 * what storage holds at that moment, as a `ProgressChangeKind` member, with
 * the `progress` to store where it changes. The other levels of that date are
 * kept, those of an earlier date are dropped, and a value of an earlier date
 * than the stored one changes nothing. A stored value of another shape is
 * replaced.
 */
export function progressAfter({stored, value}) {
  const {date, level, record} = value
  assertCondition(isDate(date), `sudoku progress: a record of the date ${String(date)}`)
  assertCondition(levelNames.includes(level), `sudoku progress: a record of the level ${String(level)}`)
  const day = dayOf(stored)
  const isReadable = day.kind === DayKind.readable

  // Dates written year first, each part at a fixed length, sort as text.
  const isLaterStored = isReadable && day.date > date

  if (isLaterStored) {
    return UNCHANGED
  }

  const isSameDate = isReadable && day.date === date
  let levels = {[level]: record}

  if (isSameDate) {
    const kept = knownLevels(day.levels)
    levels = {...kept, [level]: record}
  }

  return {kind: ProgressChangeKind.changed, progress: {date, levels}}
}

function levelProgressOf(record) {
  if (!isRecord(record)) {
    return LevelProgress.none
  }

  if (record.isSolved === true) {
    return LevelProgress.solved
  }

  return LevelProgress.started
}

/**
 * How far each level is on `date` by `stored`, what storage holds: a
 * `LevelProgress` under each level's name. It is what the records say of
 * themselves, and the games' worker can still refuse one.
 */
export function progressOn({stored, date}) {
  assertCondition(isDate(date), `sudoku progress: the progress on the date ${String(date)}`)
  const day = dayOf(stored)
  const isOnDate = day.kind === DayKind.readable && day.date === date
  const progress = {}

  for (const name of levelNames) {
    if (isOnDate) {
      progress[name] = levelProgressOf(day.levels[name])
    } else {
      progress[name] = LevelProgress.none
    }
  }

  return progress
}

/** The date, `YYYY-MM-DD`, the device's calendar shows at `time`, a `Date`. */
export function dateOf(time) {
  const year = String(time.getFullYear()).padStart(YEAR_LENGTH, "0")
  const month = String(time.getMonth() + 1).padStart(MONTH_LENGTH, "0")
  const day = String(time.getDate()).padStart(DAY_LENGTH, "0")
  const date = `${year}-${month}-${day}`
  assertCondition(isDate(date), `sudoku progress: the time gives no date: ${date}`)
  return date
}
