// What this browser keeps of a day's Sudoku: one value, `{date, levels}`, the
// rider's date and the record of each level started on it, under the level's
// name. Everything here is pure: what storage holds and the time are handed
// in. Nothing here judges a game, so a record passes through as it is, and
// only whether it says it is solved is read.
//
// A start and a reopen put the rider on a date, which drops what is kept of
// any other. A session already open stores over no other date, so a tab left
// open past midnight and one on the new date leave each other's day alone.
// A date is opened even with no level, since it is the date itself that
// refuses the tab left on another.

import {assertCondition} from "#core/assert.js"
import {SudokuLevel} from "./games_messages.js"

/** The value of a browser that keeps no Sudoku. */
export const NO_PROGRESS = Object.freeze({})

/** The kinds of what opening a date or storing a level's record does to the stored value. */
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
 * The change that a start or a reopen on `date` makes to `stored`, what
 * storage holds at that moment, as a `ProgressChangeKind` member, with the
 * `progress` to store where it changes: the value of that date stands, and
 * one of any other date or of another shape gives way to the date with no
 * level.
 */
export function progressOpened({stored, date}) {
  assertCondition(isDate(date), `sudoku progress: an open on the date ${String(date)}`)
  const day = dayOf(stored)
  const isOnDate = day.kind === DayKind.readable && day.date === date

  if (isOnDate) {
    return UNCHANGED
  }

  return {kind: ProgressChangeKind.changed, progress: {date, levels: {}}}
}

/**
 * The change that storing `value`, `{date, level, record}`, makes to `stored`,
 * what storage holds at that moment, as a `ProgressChangeKind` member, with
 * the `progress` to store where it changes. The other levels of that date are
 * kept, a stored value of another date is left as it is, and one of another
 * shape is replaced.
 */
export function progressAfter({stored, value}) {
  const {date, level, record} = value
  assertCondition(isDate(date), `sudoku progress: a record of the date ${String(date)}`)
  assertCondition(levelNames.includes(level), `sudoku progress: a record of the level ${String(level)}`)
  const day = dayOf(stored)

  if (day.kind === DayKind.unreadable) {
    return {kind: ProgressChangeKind.changed, progress: {date, levels: {[level]: record}}}
  }

  if (day.date !== date) {
    return UNCHANGED
  }

  const kept = knownLevels(day.levels)
  return {kind: ProgressChangeKind.changed, progress: {date, levels: {...kept, [level]: record}}}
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
