// Checks what the browser keeps of a day's Sudoku: the value after a start
// or a reopen on a date and after a level's record is stored, each over
// whatever storage holds, for two tabs, for a date change in each direction,
// and for a value that is damaged; each level's
// progress as a row shows it; and the rider's date. Records are stand-ins, as
// these rules read nothing of a record but whether it is solved. Run it with
// `node test/scripts/sudoku_progress_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual, strictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {SudokuLevel} from "../../assets/js/games_messages.js"
import {LevelProgress, NO_PROGRESS, ProgressChangeKind, dateOf, progressAfter, progressOn, progressOpened} from "../../assets/js/sudoku_progress.js"

const YESTERDAY = "2026-12-31"
const TODAY = "2027-01-01"
const TOMORROW = "2027-01-02"
const started = {puzzleVersion: 1, elapsedMs: 300, isSolved: false}
const goneOn = {puzzleVersion: 1, elapsedMs: 900, isSolved: false}
const solved = {puzzleVersion: 1, elapsedMs: 5000, isSolved: true}
const {easy, medium, hard} = SudokuLevel
const NONE_STARTED = {easy: LevelProgress.none, medium: LevelProgress.none, hard: LevelProgress.none}

function changedTo(progress) {
  return {kind: ProgressChangeKind.changed, progress}
}

const unchanged = {kind: ProgressChangeKind.unchanged}
const easyToday = {date: TODAY, level: easy, record: goneOn}
const easyAlone = changedTo({date: TODAY, levels: {easy: goneOn}})

const changeCases = [
  {name: "nothing stored", stored: NO_PROGRESS, value: easyToday, change: easyAlone},
  {name: "the level's earlier record", stored: {date: TODAY, levels: {easy: started}}, value: easyToday, change: easyAlone},
  {name: "a level another tab stored", stored: {date: TODAY, levels: {hard: solved}}, value: easyToday, change: changedTo({date: TODAY, levels: {hard: solved, easy: goneOn}})},
  {name: "the levels of the day before", stored: {date: YESTERDAY, levels: {easy: solved, hard: solved}}, value: easyToday, change: unchanged},
  {name: "the day before with no level", stored: {date: YESTERDAY, levels: {}}, value: easyToday, change: unchanged},
  {name: "a day opened with no level", stored: {date: TODAY, levels: {}}, value: easyToday, change: easyAlone},
  {name: "the levels of a later day", stored: {date: TODAY, levels: {hard: started}}, value: {...easyToday, date: YESTERDAY}, change: unchanged},
  {name: "a later day with no level", stored: {date: TOMORROW, levels: {}}, value: easyToday, change: unchanged},
  {name: "a record that is damaged, which the worker judges", stored: {date: TODAY, levels: {hard: "x"}}, value: easyToday, change: changedTo({date: TODAY, levels: {hard: "x", easy: goneOn}})},
  {name: "a level of no known name", stored: {date: TODAY, levels: {expert: started}}, value: easyToday, change: easyAlone},
  {name: "null", stored: null, value: easyToday, change: easyAlone},
  {name: "text", stored: "progress", value: easyToday, change: easyAlone},
  {name: "a list", stored: [], value: easyToday, change: easyAlone},
  {name: "no date", stored: {levels: {hard: started}}, value: easyToday, change: easyAlone},
  {name: "a date that is a number", stored: {date: 99_991_231, levels: {hard: started}}, value: easyToday, change: easyAlone},
  {name: "text for a date, past every date", stored: {date: "tomorrow", levels: {hard: started}}, value: easyToday, change: easyAlone},
  {name: "a month past the twelfth", stored: {date: "2027-13-01", levels: {hard: started}}, value: easyToday, change: easyAlone},
  {name: "a later date with no levels", stored: {date: TOMORROW}, value: easyToday, change: easyAlone},
  {name: "a later date whose levels are null", stored: {date: TOMORROW, levels: null}, value: easyToday, change: easyAlone},
  {name: "a later date whose levels are a list", stored: {date: TOMORROW, levels: [started]}, value: easyToday, change: easyAlone}
]

for (const {name, stored, value, change} of changeCases) {
  const before = structuredClone(stored)
  deepStrictEqual(progressAfter({stored, value}), change, `stored over: ${name}`)
  deepStrictEqual(stored, before, `what was read is left as it is: ${name}`)
}

const dayToday = changedTo({date: TODAY, levels: {}})

const openCases = [
  {name: "nothing stored", stored: NO_PROGRESS, change: dayToday},
  {name: "the same date", stored: {date: TODAY, levels: {easy: started}}, change: unchanged},
  {name: "the day before", stored: {date: YESTERDAY, levels: {easy: solved}}, change: dayToday},
  {name: "a later day, as a clock that ran ahead leaves", stored: {date: TOMORROW, levels: {easy: solved}}, change: dayToday},
  {name: "null", stored: null, change: dayToday},
  {name: "a date that is none", stored: {date: "tomorrow", levels: {}}, change: dayToday},
  {name: "levels that are a list", stored: {date: TODAY, levels: [started]}, change: dayToday}
]

for (const {name, stored, change} of openCases) {
  const before = structuredClone(stored)
  deepStrictEqual(progressOpened({stored, date: TODAY}), change, `opened over: ${name}`)
  deepStrictEqual(stored, before, `what was read is left as it is: ${name}`)
}

function openedOnNoDate() {
  progressOpened({stored: NO_PROGRESS, date: "today"})
}

throws(openedOnNoDate, AssertionError, "refused to open: a date that is none")

// Storage as the tabs of one browser leave it: an `open` is a start or a
// reopen on that date, and a `value` a write of a session already open.
function changeOf({stored, open, value}) {
  if (open === undefined) {
    return progressAfter({stored, value})
  }

  return progressOpened({stored, date: open})
}

function storedAfter(steps) {
  let stored = NO_PROGRESS

  for (const {open, value} of steps) {
    const change = changeOf({stored, open, value})

    if (change.kind === ProgressChangeKind.changed) {
      stored = change.progress
    }
  }

  return stored
}

const tabCases = [
  {
    name: "two tabs on one date, and one left on the day before",
    steps: [
      {open: YESTERDAY},
      {value: {date: YESTERDAY, level: medium, record: started}},
      {open: TODAY},
      {value: {date: YESTERDAY, level: medium, record: goneOn}},
      {value: {date: TODAY, level: easy, record: started}},
      {open: TODAY},
      {value: {date: TODAY, level: hard, record: started}},
      {value: {date: TODAY, level: easy, record: solved}},
      {value: {date: YESTERDAY, level: medium, record: goneOn}},
      {value: {date: TODAY, level: hard, record: goneOn}}
    ],
    stored: {date: TODAY, levels: {easy: solved, hard: goneOn}}
  },
  {
    name: "a clock that ran ahead and was corrected",
    steps: [
      {open: TOMORROW},
      {value: {date: TOMORROW, level: easy, record: solved}},
      {open: TODAY},
      {value: {date: TOMORROW, level: easy, record: solved}},
      {value: {date: TODAY, level: easy, record: started}}
    ],
    stored: {date: TODAY, levels: {easy: started}}
  }
]

for (const {name, steps, stored} of tabCases) {
  deepStrictEqual(storedAfter(steps), stored, name)
}

const refusedValues = [
  {name: "a level of no known name", value: {...easyToday, level: "expert"}},
  {name: "a date with a time", value: {...easyToday, date: "2027-01-01T00:00"}},
  {name: "no date", value: {level: easy, record: started}}
]

for (const {name, value} of refusedValues) {
  throws(() => progressAfter({stored: NO_PROGRESS, value}), AssertionError, `refused to store: ${name}`)
}

const progressCases = [
  {name: "nothing stored", stored: NO_PROGRESS, progress: NONE_STARTED},
  {name: "one started and one solved", stored: {date: TODAY, levels: {hard: solved, easy: started}}, progress: {easy: LevelProgress.started, medium: LevelProgress.none, hard: LevelProgress.solved}},
  {name: "the day before", stored: {date: YESTERDAY, levels: {easy: solved}}, progress: NONE_STARTED},
  {name: "a later day", stored: {date: TOMORROW, levels: {easy: solved}}, progress: NONE_STARTED},
  {name: "null", stored: null, progress: NONE_STARTED},
  {name: "levels that are text", stored: {date: TODAY, levels: "easy"}, progress: NONE_STARTED},
  {name: "a null record and one that is text", stored: {date: TODAY, levels: {easy: null, hard: "x"}}, progress: NONE_STARTED},
  {name: "a solved flag that is text", stored: {date: TODAY, levels: {easy: {...started, isSolved: "false"}}}, progress: {...NONE_STARTED, easy: LevelProgress.started}}
]

for (const {name, stored, progress} of progressCases) {
  deepStrictEqual(progressOn({stored, date: TODAY}), progress, `each level's progress: ${name}`)
}

function progressOnNoDate() {
  progressOn({stored: NO_PROGRESS, date: "today"})
}

throws(progressOnNoDate, AssertionError, "the progress on a date that is none")

// The rider's date is the one the device's clock shows, whatever the date in
// UTC. A text with a time and no offset is read as the device's own time.
const dateCases = [
  {name: "the first moment of a year", time: "2027-01-01T00:00:00", date: TODAY},
  {name: "the last moment of a year", time: "2026-12-31T23:59:59", date: YESTERDAY},
  {name: "a day and a month of one digit", time: "2027-03-04T12:00:00", date: "2027-03-04"}
]

for (const {name, time, date} of dateCases) {
  const shown = new Date(time)
  strictEqual(dateOf(shown), date, `the rider's date: ${name}`)
}

function dateOfNoTime() {
  dateOf(new Date("no time"))
}

throws(dateOfNoTime, AssertionError, "a time that is none")

console.log("sudoku progress: all cases pass")
