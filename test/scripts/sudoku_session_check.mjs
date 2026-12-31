// Checks a Sudoku session as the games' worker plays it, over the rules of
// the core through the games' WebAssembly binding: each step is handed what
// the rider did or that its wake is due, with a time written out by hand, and
// the check compares what it sends to draw and to store and when it next
// wakes. The puzzles and boards are those of `test/fixtures/games/`. Run it
// after `mix gobusgo.assets.core` with `node test/scripts/sudoku_session_check.mjs`;
// it exits non-zero on the first case that differs.

import {deepStrictEqual, fail, ok, strictEqual, throws} from "node:assert/strict"
import {readFileSync} from "node:fs"
import {AnswerKind, FinishKind, HighScoreList, SudokuActionKind, SudokuLevel, SudokuPhase, SudokuStateKind} from "../../assets/js/games_messages.js"
import {WakeKind} from "../../assets/js/games_worker_sessions.js"
import {sudokuGame} from "../../assets/js/sudoku_session.js"
import * as binding from "../../priv/static/assets/games/gobusgo_games.js"

const MODULE_URL = new URL("../../priv/static/assets/games/gobusgo_games_bg.wasm", import.meta.url)
const FIXTURES_URL = new URL("../fixtures/games/", import.meta.url)
const DATE = "2026-12-25"
const NEXT_DATE = "2026-12-26"
const CELL_COUNT = 81
// The one attempt more than a search makes bounds the runs below.
const WAKE_COUNT_MAX = 61
// The hard puzzle of this date is found on this attempt.
const SEARCHED_DATE = "2026-12-28"
const SEARCHED_ATTEMPT_COUNT = 7
// Cell 0 of the easy puzzle takes a digit that two givens hold, the one beside
// it and one further down its column.
const REPEATED_DIGIT = 8
const COLUMN_GIVEN = 27
const REPEATED_CELLS = Object.freeze([0, 1, COLUMN_GIVEN])
// The bit of a note of the digit 3.
const NOTE_OF_THREE = 4
const NEARLY_SOLVED_MS = 60_400
const STORE_EVERY_MS = 10_000
const SECOND_MS = 1000
const WAKE_LATE_MS = 3

const module = readFileSync(MODULE_URL)
binding.initSync({module})
const AssertionError = binding.assertionErrorClass()
const sudoku = sudokuGame(binding)
const {puzzles, version: puzzleVersion} = fixture("sudoku_puzzles.json")
const {starts} = fixture("sudoku_play.json")

function fixture(name) {
  const url = new URL(name, FIXTURES_URL)
  const text = readFileSync(url, "utf8")
  return JSON.parse(text)
}

function isStateAnswer({kind}) {
  return kind === AnswerKind.state
}

function isStoreAnswer({kind}) {
  return kind === AnswerKind.store
}

function kindOf({kind}) {
  return kind
}

function cellsOf(rows) {
  return Array.from(rows.join(""), Number)
}

function givensOf({date, level}) {
  const puzzle = puzzles.find((candidate) => candidate.date === date && candidate.level === level)
  return cellsOf(puzzle.givens)
}

function recordOf({givens, digits, elapsedMs, changeCount = 0}) {
  return {puzzleVersion, givens, digits, notes: new Array(CELL_COUNT).fill(0), history: [], changeCount, elapsedMs}
}

// The record of the board that lacks one digit, a 1 in the first cell.
const nearlySolved = recordOf({givens: cellsOf(starts.oneCellLeft.givens), digits: cellsOf(starts.oneCellLeft.digits), elapsedMs: NEARLY_SOLVED_MS})

function start({date = DATE, level = SudokuLevel.easy, stored = null, nowMs = 0} = {}) {
  return sudoku.start({options: {date, level, stored}, nowMs})
}

function act({step, action, nowMs}) {
  return sudoku.act({session: step.session, action, nowMs})
}

// Wakes `step` at once until it is no longer due at once, as a worker with
// nothing else to do does, and gives the last step.
function settled({step, nowMs}) {
  let next = step

  for (let wake = 0; wake < WAKE_COUNT_MAX; wake += 1) {
    const isDue = next.wake.kind === WakeKind.due && next.wake.atMs <= nowMs

    if (!isDue) {
      return next
    }

    next = sudoku.wake({session: next.session, nowMs})
  }

  return fail("the session went on waking past its bound")
}

function boardOf(step) {
  const answer = step.answers.find(isStateAnswer)
  strictEqual(answer.state.kind, SudokuStateKind.board, "the state is a board")
  return answer.state
}

function kindsOf(step) {
  return Array.from(step.answers, kindOf)
}

function storeOf(step) {
  return step.answers.find(isStoreAnswer).value
}

// The step of the wake that stores a running clock, each wake `lateMs` after
// the time it is due.
function ranToStore({step, lateMs}) {
  let ran = step

  for (let wakeCount = 0; wakeCount < WAKE_COUNT_MAX; wakeCount += 1) {
    ran = sudoku.wake({session: ran.session, nowMs: ran.wake.atMs + lateMs})

    if (ran.answers.some(isStoreAnswer)) {
      return ran
    }
  }

  return ran
}

function isFilled(digit) {
  return digit !== 0
}

function emptyCellsOf(digits) {
  const cells = []

  for (const [cell, digit] of digits.entries()) {
    if (!isFilled(digit)) {
      cells.push(cell)
    }
  }

  return cells
}

function pickOf({isTaken, taken, kept}) {
  if (isTaken) {
    return taken
  }

  return kept
}

function openEasy() {
  return settled({step: start(), nowMs: 0})
}

function startOutsideCalendar() {
  start({date: "2026-12-32"})
}

function startUnknownLevel() {
  start({level: "expert"})
}

function running({nowMs}) {
  return act({step: openEasy(), action: {kind: SudokuActionKind.resume}, nowMs})
}

// The page's names are the core's.
deepStrictEqual({...binding.sudokuLevelNames()}, {...SudokuLevel}, "the levels are the core's")
deepStrictEqual({...binding.sudokuPhaseNames()}, {...SudokuPhase}, "the phases are the core's")

// A first start prepares the level and then draws its puzzle, paused.
{
  const first = start()
  deepStrictEqual(first.answers, [{kind: AnswerKind.state, state: {kind: SudokuStateKind.preparing, date: DATE, level: SudokuLevel.easy}}], "a start sends a preparing state at once")
  deepStrictEqual(first.wake, {kind: WakeKind.due, atMs: 0}, "a level being made is due at once")
  const board = settled({step: first, nowMs: 0})
  const givens = givensOf({date: DATE, level: SudokuLevel.easy})
  const expected = {
    kind: SudokuStateKind.board,
    date: DATE,
    level: SudokuLevel.easy,
    phase: SudokuPhase.paused,
    givens,
    digits: givens,
    notes: new Array(CELL_COUNT).fill(0),
    repeatedCells: [],
    elapsedMs: 0,
    canUndo: false
  }
  deepStrictEqual(board.answers, [{kind: AnswerKind.state, state: expected}], "the puzzle is drawn paused, and nothing is stored of it")
  deepStrictEqual(board.wake, {kind: WakeKind.none}, "a paused game wakes for nothing")
}

// One attempt a wake.
{
  const first = start({date: SEARCHED_DATE, level: SudokuLevel.hard})
  let step = first
  let wakeCount = 0

  while (step.wake.kind === WakeKind.due) {
    ok(wakeCount < WAKE_COUNT_MAX, "a search ends within its bound")
    step = sudoku.wake({session: step.session, nowMs: 0})
    wakeCount += 1
  }

  strictEqual(wakeCount, SEARCHED_ATTEMPT_COUNT, "each wake makes one attempt")
  deepStrictEqual(boardOf(step).givens, givensOf({date: SEARCHED_DATE, level: SudokuLevel.hard}), "the search comes to the date's puzzle")
}

// A level left while it is made gives no answer, and goes on once it is open again.
{
  const first = start({date: SEARCHED_DATE, level: SudokuLevel.hard})
  const missed = sudoku.wake({session: first.session, nowMs: 0})
  deepStrictEqual(missed.answers, [], "a missed attempt draws nothing")
  const left = act({step: missed, action: {kind: SudokuActionKind.openLevel, level: SudokuLevel.easy}, nowMs: 5})
  deepStrictEqual(kindsOf(left), [AnswerKind.state], "a level left while it is made stores nothing")
  const easy = settled({step: left, nowMs: 5})
  strictEqual(boardOf(easy).level, SudokuLevel.easy, "the level opened is the one drawn")
  deepStrictEqual(easy.wake, {kind: WakeKind.none}, "the level left is made no further")
  const again = act({step: easy, action: {kind: SudokuActionKind.openLevel, level: SudokuLevel.hard}, nowMs: 9})
  strictEqual(again.answers[0].state.kind, SudokuStateKind.preparing, "the level left is prepared again")
  strictEqual(boardOf(settled({step: again, nowMs: 9})).level, SudokuLevel.hard, "and drawn once made")
}

// The rider's calls that reach a level being made change nothing.
{
  const first = start()

  for (const kind of [SudokuActionKind.resume, SudokuActionKind.pause, SudokuActionKind.undo]) {
    const step = act({step: first, action: {kind}, nowMs: 0})
    deepStrictEqual(step, {...first, answers: []}, `a ${kind} before the board leaves the session as it was`)
  }
}

// The clock.
{
  const tickedMs = 1003
  const pausedMs = 1500
  const step = running({nowMs: 1000.7})
  strictEqual(boardOf(step).phase, SudokuPhase.running, "a resume starts the clock")
  deepStrictEqual(kindsOf(step), [AnswerKind.state], "a resume stores nothing")
  deepStrictEqual(step.wake, {kind: WakeKind.due, atMs: 2000}, "a running game wakes at its next whole second")
  const ticked = sudoku.wake({session: step.session, nowMs: 2003.2})
  strictEqual(boardOf(ticked).elapsedMs, tickedMs, "a wake moves the clock")
  deepStrictEqual(kindsOf(ticked), [AnswerKind.state], "a tick stores nothing")
  deepStrictEqual(ticked.wake, {kind: WakeKind.due, atMs: 3000}, "a late wake is made up at the next one")
  const again = act({step: ticked, action: {kind: SudokuActionKind.resume}, nowMs: 2100})
  deepStrictEqual(again, {...ticked, answers: []}, "a second resume changes nothing")
  const paused = act({step: ticked, action: {kind: SudokuActionKind.pause}, nowMs: 2500})
  deepStrictEqual(kindsOf(paused), [AnswerKind.state, AnswerKind.store], "a pause is drawn and stored")
  strictEqual(storeOf(paused).record.elapsedMs, pausedMs, "the time played is stored")
  deepStrictEqual(paused.wake, {kind: WakeKind.none}, "a paused game wakes for nothing")
  const pausedAgain = act({step: paused, action: {kind: SudokuActionKind.pause}, nowMs: 2600})
  deepStrictEqual(pausedAgain.answers, [], "a pause of a stopped clock stores nothing")
}

// Entries.
{
  const givens = givensOf({date: DATE, level: SudokuLevel.easy})
  const step = running({nowMs: 0})
  const entered = act({step, action: {kind: SudokuActionKind.enterDigit, cell: 0, digit: REPEATED_DIGIT}, nowMs: 300})
  const board = boardOf(entered)
  const digits = givens.with(0, REPEATED_DIGIT)
  deepStrictEqual(board.digits, digits, "a digit is drawn")
  deepStrictEqual(board.repeatedCells, REPEATED_CELLS, "the cells of a repeat are named, a given in the row and one in the column")
  strictEqual(board.canUndo, true, "a change can be undone")
  const record = {puzzleVersion, givens, digits, notes: new Array(CELL_COUNT).fill(0), history: [0, 0, 0], changeCount: 1, elapsedMs: 300, isSolved: false}
  deepStrictEqual(storeOf(entered), {date: DATE, level: SudokuLevel.easy, record, isOverwriting: false}, "a change is stored, in plain arrays")
  deepStrictEqual(entered.wake, {kind: WakeKind.due, atMs: 1000}, "an entry leaves the next wake at the whole second")
  const erased = act({step: entered, action: {kind: SudokuActionKind.erase, cell: 0}, nowMs: 400})
  deepStrictEqual(boardOf(erased).digits, givens, "an erase takes the digit out")
  const noted = act({step: erased, action: {kind: SudokuActionKind.toggleNote, cell: 0, digit: 3}, nowMs: 500})
  strictEqual(boardOf(noted).notes[0], NOTE_OF_THREE, "a note is drawn")
  const undone = act({step: noted, action: {kind: SudokuActionKind.undo}, nowMs: 600})
  strictEqual(boardOf(undone).notes[0], 0, "an undo takes the note back")
  strictEqual(storeOf(undone).record.changeCount, storeOf(noted).record.changeCount + 1, "an undo is one more change")
  const refused = act({step: undone, action: {kind: SudokuActionKind.enterDigit, cell: 1, digit: 3}, nowMs: 700})
  deepStrictEqual(refused, {...undone, answers: []}, "an entry in a given changes nothing")
}

// A switch of levels stops the clock of the one left and keeps its game.
{
  const playedMs = 700
  const step = running({nowMs: 0})
  const switched = act({step, action: {kind: SudokuActionKind.openLevel, level: SudokuLevel.medium}, nowMs: playedMs})
  strictEqual(storeOf(switched).level, SudokuLevel.easy, "the level left is stored")
  strictEqual(storeOf(switched).record.elapsedMs, playedMs, "with its time")
  const states = switched.answers.filter(isStateAnswer)
  deepStrictEqual(states, [{kind: AnswerKind.state, state: {kind: SudokuStateKind.preparing, date: DATE, level: SudokuLevel.medium}}], "only the level opened is drawn")
  const medium = settled({step: switched, nowMs: 700})
  const back = act({step: medium, action: {kind: SudokuActionKind.openLevel, level: SudokuLevel.easy}, nowMs: 900})
  deepStrictEqual(kindsOf(back), [AnswerKind.state], "a level left paused stores nothing")
  strictEqual(boardOf(back).elapsedMs, playedMs, "the game left is kept")
  strictEqual(boardOf(back).phase, SudokuPhase.paused, "and is paused")
  const same = act({step: back, action: {kind: SudokuActionKind.openLevel, level: SudokuLevel.easy}, nowMs: 950})
  deepStrictEqual(same.answers, [], "the open level opened again changes nothing")
}

// Stored progress.
{
  const stored = {date: DATE, levels: {easy: nearlySolved}}
  const step = start({stored})
  strictEqual(boardOf(step).elapsedMs, NEARLY_SOLVED_MS, "a stored level is drawn at once")
  deepStrictEqual(boardOf(step).digits, nearlySolved.digits, "with its digits")
  const resumed = act({step, action: {kind: SudokuActionKind.resume}, nowMs: 0})
  deepStrictEqual(resumed.wake, {kind: WakeKind.due, atMs: 600}, "its clock goes on from the time played")
  const solved = act({step: resumed, action: {kind: SudokuActionKind.enterDigit, cell: 0, digit: 1}, nowMs: 500})
  strictEqual(boardOf(solved).phase, SudokuPhase.solved, "the last digit solves it")
  strictEqual(storeOf(solved).record.isSolved, true, "and is stored as solved")
  deepStrictEqual(solved.answers.find(isStoreAnswer).finish, {kind: FinishKind.finished, finishId: `${DATE} easy`, list: HighScoreList.sudokuEasy, score: 60}, "with its finish, in the whole seconds its clock shows")
  deepStrictEqual(solved.wake, {kind: WakeKind.none}, "a solved game's clock stands")
  const older = {date: DATE, levels: {easy: {...nearlySolved, puzzleVersion: 0}}}
  const goneOn = act({step: start({stored: older}), action: {kind: SudokuActionKind.resume}, nowMs: 0})
  const paused = act({step: goneOn, action: {kind: SudokuActionKind.pause}, nowMs: 10})
  strictEqual(storeOf(paused).record.puzzleVersion, 0, "a game of another version goes on, and keeps its version")
  deepStrictEqual(paused.answers.find(isStoreAnswer).finish, {kind: FinishKind.none}, "and a pause has no finish")
  const solvedDigits = nearlySolved.digits.with(0, 1)
  const solvedStart = start({stored: {date: DATE, levels: {easy: {...nearlySolved, digits: solvedDigits}}}})
  strictEqual(boardOf(solvedStart).phase, SudokuPhase.solved, "a stored solved game is drawn solved")
  const claimed = start({stored: {date: DATE, levels: {easy: {...nearlySolved, isSolved: true}}}})
  strictEqual(boardOf(claimed).phase, SudokuPhase.paused, "a record that says it is solved and lacks a digit is not")
}

const unreadValues = [
  {name: "null", stored: null},
  {name: "text", stored: "progress"},
  {name: "a list", stored: []},
  {name: "another date's", stored: {date: NEXT_DATE, levels: {easy: nearlySolved}}},
  {name: "no levels", stored: {date: DATE}},
  {name: "levels that are null", stored: {date: DATE, levels: null}},
  {name: "another level's", stored: {date: DATE, levels: {hard: nearlySolved}}},
  {name: "a null record", stored: {date: DATE, levels: {easy: null}}},
  {name: "a record with no version", stored: {date: DATE, levels: {easy: {...nearlySolved, puzzleVersion: undefined}}}},
  {name: "a record whose version is text", stored: {date: DATE, levels: {easy: {...nearlySolved, puzzleVersion: "1"}}}},
  {name: "a record whose digit differs from a given", stored: {date: DATE, levels: {easy: {...nearlySolved, digits: nearlySolved.digits.with(1, 1)}}}}
]

for (const {name, stored} of unreadValues) {
  const step = start({stored})
  strictEqual(step.answers[0].state.kind, SudokuStateKind.preparing, `a stored value reads as no progress: ${name}`)
}

// The window opened again, on the same date and past midnight.
{
  const playedMs = 800
  const step = act({step: running({nowMs: 0}), action: {kind: SudokuActionKind.pause}, nowMs: playedMs})
  const sameDay = act({step, action: {kind: SudokuActionKind.reopen, date: DATE, stored: null}, nowMs: 5000})
  deepStrictEqual(kindsOf(sameDay), [AnswerKind.state], "the same date draws the game again")
  strictEqual(boardOf(sameDay).elapsedMs, playedMs, "as it was left")
  const nextDay = act({step, action: {kind: SudokuActionKind.reopen, date: NEXT_DATE, stored: {date: DATE, levels: {easy: storeOf(step).record}}}, nowMs: 5000})
  deepStrictEqual(nextDay.answers, [{kind: AnswerKind.state, state: {kind: SudokuStateKind.preparing, date: NEXT_DATE, level: SudokuLevel.easy}}], "another date starts that date's puzzle, with nothing stored of the old")
  strictEqual(boardOf(settled({step: nextDay, nowMs: 5000})).date, NEXT_DATE, "and draws it")
}

// What another tab stored since this session read it. The record of a level
// that is solved, has more changes, or, at as many, more time played is taken
// over the game held here, and any other is not.
{
  const givens = givensOf({date: DATE, level: SudokuLevel.easy})
  const [firstEmpty, secondEmpty, thirdEmpty] = emptyCellsOf(givens)
  const oneIn = givens.with(firstEmpty, 1)
  const twoIn = oneIn.with(secondEmpty, 1)
  const threeIn = twoIn.with(thirdEmpty, 1)
  const firstGiven = givens.findIndex(isFilled)
  const held = {date: DATE, levels: {easy: recordOf({givens, digits: twoIn, elapsedMs: 5000, changeCount: 2})}}
  const unborneOut = [
    {name: "a record that says it is solved and is not", record: {...recordOf({givens, digits: givens, elapsedMs: 1000}), isSolved: true}, isTaken: false},
    {name: "a record the rules refuse", record: recordOf({givens, digits: threeIn.with(firstGiven, 0), elapsedMs: 9000, changeCount: 9}), isTaken: false}
  ]
  const others = [
    ...unborneOut,
    {name: "more changes in less time", record: recordOf({givens, digits: threeIn, elapsedMs: 4000, changeCount: 3}), isTaken: true},
    {name: "as many changes and more time", record: recordOf({givens, digits: twoIn, elapsedMs: 6000, changeCount: 2}), isTaken: true},
    {name: "as many changes in as much time", record: recordOf({givens, digits: threeIn, elapsedMs: 5000, changeCount: 2}), isTaken: false},
    {name: "fewer changes and more time", record: recordOf({givens, digits: givens, elapsedMs: 9000, changeCount: 1}), isTaken: false},
    {name: "a solve with fewer changes in less time", record: {...nearlySolved, digits: nearlySolved.digits.with(0, 1), elapsedMs: 1000, isSolved: true}, isTaken: true},
    {name: "a record that is null", record: null, isTaken: false}
  ]

  for (const {name, record, isTaken} of others) {
    const stored = {date: DATE, levels: {easy: record}}
    const paused = start({stored: held})
    const elsewhere = act({step: paused, action: {kind: SudokuActionKind.openLevel, level: SudokuLevel.medium, stored: held}, nowMs: 0})
    const expected = pickOf({isTaken, taken: record, kept: held.levels.easy})
    const calls = [
      {call: "a reopen", step: act({step: paused, action: {kind: SudokuActionKind.reopen, date: DATE, stored}, nowMs: 0})},
      {call: "a level opened again", step: act({step: elsewhere, action: {kind: SudokuActionKind.openLevel, level: SudokuLevel.easy, stored}, nowMs: 0})},
      {call: "a resume", step: act({step: paused, action: {kind: SudokuActionKind.resume, stored}, nowMs: 0})}
    ]

    for (const {call, step} of calls) {
      deepStrictEqual(boardOf(step).digits, expected.digits, `${call} over ${name}`)
      strictEqual(boardOf(step).elapsedMs, expected.elapsedMs, `${call} over ${name}, its time`)
    }
  }

  const aheadRecord = recordOf({givens, digits: threeIn, elapsedMs: 4000, changeCount: 3})
  const ahead = {date: DATE, levels: {easy: aheadRecord}}
  const runs = act({step: start({stored: held}), action: {kind: SudokuActionKind.resume, stored: held}, nowMs: 0})
  const caughtUp = act({step: runs, action: {kind: SudokuActionKind.reopen, date: DATE, stored: ahead}, nowMs: 700})
  strictEqual(boardOf(caughtUp).phase, SudokuPhase.running, "a game taken over a running one runs")
  deepStrictEqual(caughtUp.wake, {kind: WakeKind.due, atMs: 1700}, "from the time it holds")
  const entered = act({step: caughtUp, action: {kind: SudokuActionKind.erase, cell: thirdEmpty}, nowMs: 800})
  strictEqual(storeOf(entered).record.changeCount, aheadRecord.changeCount + 1, "a change counts on from the game taken")

  const searching = act({step: start({level: SudokuLevel.easy}), action: {kind: SudokuActionKind.reopen, date: DATE, stored: ahead}, nowMs: 0})
  deepStrictEqual(boardOf(searching).digits, threeIn, "a level still being made takes a stored game")
  const fresh = act({step: openEasy(), action: {kind: SudokuActionKind.openLevel, level: SudokuLevel.hard, stored: {date: DATE, levels: {hard: nearlySolved}}}, nowMs: 0})
  deepStrictEqual(boardOf(fresh).digits, nearlySolved.digits, "a level opened first is read from what storage holds then")
  const solvedElsewhere = {date: DATE, levels: {easy: {...nearlySolved, digits: nearlySolved.digits.with(0, 1), isSolved: true}}}
  const solvedStep = act({step: start({stored: held}), action: {kind: SudokuActionKind.resume, stored: solvedElsewhere}, nowMs: 0})
  strictEqual(boardOf(solvedStep).phase, SudokuPhase.solved, "a resume of a level solved elsewhere draws it solved")

  for (const {name, record} of unborneOut) {
    const stored = {date: DATE, levels: {easy: record}}
    const opened = start({stored})
    const drawn = settled({step: opened, nowMs: 0})
    const begun = act({step: drawn, action: {kind: SudokuActionKind.resume, stored}, nowMs: 0})
    const first = act({step: begun, action: {kind: SudokuActionKind.enterDigit, cell: firstEmpty, digit: 1}, nowMs: 10})
    strictEqual(storeOf(first).isOverwriting, true, `a first change is stored over ${name}`)
    const second = act({step: first, action: {kind: SudokuActionKind.erase, cell: firstEmpty}, nowMs: 20})
    strictEqual(storeOf(second).isOverwriting, false, `and the next as any other: ${name}`)
  }
}

// A running clock is stored at the tenth whole second after the one it was
// stored in last, whether its wakes come on time or late.
{
  const first = ranToStore({step: running({nowMs: 0}), lateMs: 0})
  strictEqual(storeOf(first).record.elapsedMs, STORE_EVERY_MS, "a clock that runs alone is stored")
  const secondLater = sudoku.wake({session: first.session, nowMs: first.wake.atMs})
  const entered = act({step: secondLater, action: {kind: SudokuActionKind.enterDigit, cell: 0, digit: 1}, nowMs: STORE_EVERY_MS + SECOND_MS})
  const next = ranToStore({step: entered, lateMs: 0})
  const aloneMs = storeOf(next).record.elapsedMs - storeOf(entered).record.elapsedMs
  strictEqual(aloneMs, STORE_EVERY_MS, "a change stored puts the next one off")

  const late = ranToStore({step: running({nowMs: 0}), lateMs: WAKE_LATE_MS})
  strictEqual(storeOf(late).record.elapsedMs, STORE_EVERY_MS + WAKE_LATE_MS, "a clock whose wakes are late is stored in its tenth second")
  const onTime = ranToStore({step: late, lateMs: 0})
  strictEqual(storeOf(onTime).record.elapsedMs, STORE_EVERY_MS + STORE_EVERY_MS, "a store that was late does not put the next one off")
}

// A search that ends with no puzzle, which the rules are made to answer here.
{
  const exhausting = {...binding, sudokuAttemptPuzzle: () => ({kind: binding.sudokuAttemptKindNames().exhausted})}
  const game = sudokuGame(exhausting)
  const first = game.start({options: {date: DATE, level: SudokuLevel.hard, stored: null}, nowMs: 0})
  const step = game.wake({session: first.session, nowMs: 0})
  deepStrictEqual(step.answers, [{kind: AnswerKind.state, state: {kind: SudokuStateKind.unavailable, date: DATE, level: SudokuLevel.hard}}], "a search with no attempt left says so")
  deepStrictEqual(step.wake, {kind: WakeKind.none}, "and is made no further")
}

// Calls no page makes.
{
  const paused = openEasy()
  const sessionFailure = {name: "Error", message: /sudoku session/}
  throws(startOutsideCalendar, AssertionError, "a date outside the calendar")
  throws(startUnknownLevel, AssertionError, "an unknown level")
  throws(() => act({step: paused, action: {kind: "shuffle"}, nowMs: 0}), sessionFailure, "an unknown action")
  throws(() => sudoku.wake({session: paused.session, nowMs: 0}), sessionFailure, "a wake of a paused game")
}

console.log("sudoku session: all cases pass")
