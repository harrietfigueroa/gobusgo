// Checks what the Sudoku view does next: its state and the effects it asks
// for after each thing the rider, the window of the games, or the games'
// worker does. The worker's states are written out by hand. Run it with
// `node test/scripts/sudoku_view_state_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual, ok, strictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {SudokuActionKind, SudokuLevel, SudokuPhase, SudokuStateKind} from "../../assets/js/games_messages.js"
import {NO_PROGRESS} from "../../assets/js/sudoku_progress.js"
import {
  EntryMode,
  FocusTarget,
  ScreenKind,
  ViewEffectKind,
  ViewEventKind,
  focusTargetOf,
  isPaused,
  isPlaying,
  isViewKey,
  openedView,
  transition
} from "../../assets/js/sudoku_view_state.js"

const DATE = "2026-12-25"
const DATE_NEXT = "2026-12-26"
const {easy, medium, hard} = SudokuLevel
const FOCUS = {kind: ViewEffectKind.focus}
const CELL_COUNT = 81
const CELL = 30
const DIGIT = 5
const EMPTY_COLUMN = Array(CELL_COUNT).fill(0)

function acting(action) {
  return {kind: ViewEffectKind.act, action}
}

function starting({date = DATE, level = easy} = {}) {
  return {kind: ViewEffectKind.start, date, level}
}

const RESUME = acting({kind: SudokuActionKind.resume})
const PAUSE = acting({kind: SudokuActionKind.pause})

function boardState({date = DATE, level = easy, phase = SudokuPhase.paused, digits = EMPTY_COLUMN, elapsedMs = 0} = {}) {
  return {kind: SudokuStateKind.board, date, level, phase, givens: EMPTY_COLUMN, digits, notes: EMPTY_COLUMN, repeatedCells: [], elapsedMs, canUndo: false}
}

const RUNNING = boardState({phase: SudokuPhase.running})
const SOLVED = boardState({phase: SudokuPhase.solved, elapsedMs: 5000})

function received(state) {
  return {kind: ViewEventKind.received, state}
}

// The last step of `events`, in order, over `state`.
function after({state, events}) {
  let step = {state, effects: []}

  for (const event of events) {
    step = transition({state: step.state, event})
  }

  return step
}

const opened = openedView({date: DATE, stored: NO_PROGRESS})
const playing = after({state: opened.state, events: [received(boardState()), received(RUNNING)]}).state
const paused = after({state: playing, events: [{kind: ViewEventKind.paused}]}).state
const failed = after({state: playing, events: [{kind: ViewEventKind.failed}]}).state
const solved = after({state: playing, events: [received(SOLVED)]}).state

// The first open.
{
  const {state, effects} = opened
  deepStrictEqual(effects, [starting(), FOCUS], "an open starts the easy level and takes focus")
  strictEqual(state.screen.kind, ScreenKind.preparing, "an open shows that the puzzle is being made")
  strictEqual(focusTargetOf(state), FocusTarget.cover, "focus stands on the message meanwhile")
  deepStrictEqual(state.solvedLevels, [], "no level is solved where nothing is stored")

  const preparing = after({state, events: [received({kind: SudokuStateKind.preparing, date: DATE, level: easy})]})
  deepStrictEqual(preparing.effects, [], "a puzzle being made starts no clock")

  const drawn = after({state, events: [received(boardState())]})
  deepStrictEqual(drawn.effects, [RESUME], "the clock starts once the board is drawn")
  ok(isPlaying(drawn.state), "the drawn board takes entries")
  strictEqual(focusTargetOf(drawn.state), FocusTarget.cell, "focus belongs on the board")

  const again = after({state: drawn.state, events: [received(boardState())]})
  deepStrictEqual(again.effects, [], "the clock is asked to start once")
}

{
  const stored = {date: DATE, levels: {hard: {isSolved: true}, easy: {isSolved: false}}}
  deepStrictEqual(openedView({date: DATE, stored}).state.solvedLevels, [hard], "a stored level that is solved is known at the open")
}

// A pause, and the way back.
{
  ok(isPaused(paused), "a pause covers the board at once")
  ok(!isPlaying(paused), "a covered board takes no entry")
  strictEqual(focusTargetOf(paused), FocusTarget.resume, "focus belongs on the button that goes on")
  deepStrictEqual(after({state: playing, events: [{kind: ViewEventKind.paused}]}).effects, [PAUSE, FOCUS], "a pause stops the clock")
  deepStrictEqual(after({state: paused, events: [{kind: ViewEventKind.paused}]}).effects, [], "a second pause does nothing")
  ok(isPaused(after({state: paused, events: [received(RUNNING)]}).state), "a tick under way when the rider paused shows no board")

  const resumed = after({state: paused, events: [{kind: ViewEventKind.resumed}]})
  deepStrictEqual(resumed.effects, [RESUME, FOCUS], "a resume starts the clock")
  ok(isPlaying(resumed.state), "a resumed board takes entries")
  deepStrictEqual(after({state: resumed.state, events: [received(boardState())]}).effects, [], "the state of the pause just before asks for no second start")

  const early = after({state: opened.state, events: [{kind: ViewEventKind.paused}]})
  deepStrictEqual(early.effects, [FOCUS], "a pause before the board has no clock to stop")
  const late = after({state: early.state, events: [received(boardState())]})
  deepStrictEqual(late.effects, [], "a board that comes after a pause starts no clock")
  ok(isPaused(late.state), "a board that comes after a pause is covered")
}

// The window opened again.
{
  const reopened = {kind: ViewEventKind.reopened, date: DATE, stored: NO_PROGRESS}
  const same = after({state: paused, events: [reopened]})
  deepStrictEqual(same.effects, [{kind: ViewEffectKind.reopen, date: DATE}, FOCUS], "a window opened again asks for the state")
  strictEqual(same.state.screen.kind, ScreenKind.board, "the board stands meanwhile")
  deepStrictEqual(after({state: same.state, events: [received(boardState())]}).effects, [RESUME], "the clock starts with the state")

  const elsewhere = {date: DATE, levels: {hard: {isSolved: true}, easy: {isSolved: true}}}
  const marked = after({state: solved, events: [{...reopened, stored: elsewhere}]})
  deepStrictEqual(marked.state.solvedLevels, [easy, hard], "a level solved in another tab is known at a reopen")
  const unstored = after({state: solved, events: [reopened]})
  deepStrictEqual(unstored.state.solvedLevels, [easy], "a level solved with nothing stored stays solved")

  const stored = {date: DATE_NEXT, levels: {}}
  const onMedium = after({state: solved, events: [{kind: ViewEventKind.levelPicked, level: medium}, received(boardState({level: medium}))]}).state
  const next = after({state: onMedium, events: [{kind: ViewEventKind.reopened, date: DATE_NEXT, stored}]})
  deepStrictEqual(next.effects, [{kind: ViewEffectKind.reopen, date: DATE_NEXT}, FOCUS], "a new date is asked for")
  strictEqual(next.state.date, DATE_NEXT, "the view is of the new date")
  strictEqual(next.state.level, medium, "the level stays open")
  strictEqual(next.state.screen.kind, ScreenKind.preparing, "the old date's board is gone")
  deepStrictEqual(next.state.solvedLevels, [], "no level of the new date is solved")
  deepStrictEqual(after({state: next.state, events: [received(boardState({level: medium}))]}), {state: next.state, effects: []}, "a state of the old date is dropped")

  const retried = after({state: failed, events: [{kind: ViewEventKind.reopened, date: DATE_NEXT, stored}]})
  deepStrictEqual(retried.effects, [starting({date: DATE_NEXT}), FOCUS], "a game that failed starts again")
}

// Levels.
{
  const picked = after({state: playing, events: [{kind: ViewEventKind.levelPicked, level: hard}]})
  deepStrictEqual(picked.effects, [acting({kind: SudokuActionKind.openLevel, level: hard})], "another level is asked for, and focus stays")
  strictEqual(picked.state.screen.kind, ScreenKind.preparing, "the level left is no longer drawn")
  deepStrictEqual(after({state: picked.state, events: [received(RUNNING)]}), {state: picked.state, effects: []}, "a state of the level left is dropped")
  deepStrictEqual(after({state: picked.state, events: [received(boardState({level: hard}))]}).effects, [RESUME], "the clock of the level opened starts")
  deepStrictEqual(after({state: playing, events: [{kind: ViewEventKind.levelPicked, level: easy}]}), {state: playing, effects: []}, "the open level picked again does nothing")

  const uncovered = after({state: paused, events: [{kind: ViewEventKind.levelPicked, level: hard}, received(boardState({level: hard}))]})
  ok(isPlaying(uncovered.state), "a level picked while paused is played")

  const afterFailure = after({state: failed, events: [{kind: ViewEventKind.levelPicked, level: hard}]})
  deepStrictEqual(afterFailure.effects, [starting({level: hard})], "a level picked after a failure starts anew")
}

// The board: the chosen cell, and what is entered in it.
{
  const moves = [
    {key: "ArrowRight", from: 0, to: 1},
    {key: "ArrowLeft", from: 1, to: 0},
    {key: "ArrowDown", from: 1, to: 10},
    {key: "ArrowUp", from: 10, to: 1},
    {key: "ArrowRight", from: 8, to: 9},
    {key: "ArrowLeft", from: 0, to: 80},
    {key: "ArrowUp", from: 4, to: 76},
    {key: "ArrowDown", from: 76, to: 4}
  ]

  for (const {key, from, to} of moves) {
    const step = after({state: {...playing, cell: from}, events: [{kind: ViewEventKind.keyPressed, key}]})
    strictEqual(step.state.cell, to, `${key} from cell ${from}`)
    deepStrictEqual(step.effects, [FOCUS], `${key} from cell ${from} takes focus along`)
  }

  const chosen = after({state: playing, events: [{kind: ViewEventKind.cellPicked, cell: CELL}]})
  strictEqual(chosen.state.cell, CELL, "a cell picked is chosen")
  deepStrictEqual(chosen.effects, [FOCUS], "a cell picked takes focus")

  const noting = after({state: chosen.state, events: [{kind: ViewEventKind.entryModePicked, entryMode: EntryMode.notes}]}).state
  const entries = [
    {name: "a digit of the pad", state: chosen.state, event: {kind: ViewEventKind.digitPicked, digit: 5}, action: {kind: SudokuActionKind.enterDigit, cell: 30, digit: 5}},
    {name: "a digit of the pad in notes", state: noting, event: {kind: ViewEventKind.digitPicked, digit: 5}, action: {kind: SudokuActionKind.toggleNote, cell: 30, digit: 5}},
    {name: "a digit key", state: chosen.state, event: {kind: ViewEventKind.keyPressed, key: "7"}, action: {kind: SudokuActionKind.enterDigit, cell: 30, digit: 7}},
    {name: "a digit key in notes", state: noting, event: {kind: ViewEventKind.keyPressed, key: "7"}, action: {kind: SudokuActionKind.toggleNote, cell: 30, digit: 7}},
    {name: "Backspace", state: chosen.state, event: {kind: ViewEventKind.keyPressed, key: "Backspace"}, action: {kind: SudokuActionKind.erase, cell: 30}},
    {name: "Delete", state: chosen.state, event: {kind: ViewEventKind.keyPressed, key: "Delete"}, action: {kind: SudokuActionKind.erase, cell: 30}},
    {name: "Erase", state: chosen.state, event: {kind: ViewEventKind.erasePicked}, action: {kind: SudokuActionKind.erase, cell: 30}},
    {name: "Undo", state: chosen.state, event: {kind: ViewEventKind.undoPicked}, action: {kind: SudokuActionKind.undo}}
  ]

  for (const {name, state, event, action} of entries) {
    deepStrictEqual(transition({state, event}), {state, effects: [acting(action)]}, `${name} is sent`)

    for (const idle of [opened.state, paused, solved, failed]) {
      const held = {...idle, cell: 30, entryMode: state.entryMode}
      deepStrictEqual(transition({state: held, event}), {state: held, effects: []}, `${name} is not sent where no board is played`)
    }
  }

  const toggled = after({state: playing, events: [{kind: ViewEventKind.keyPressed, key: "n"}]})
  strictEqual(toggled.state.entryMode, EntryMode.notes, "n turns notes on")
  strictEqual(after({state: toggled.state, events: [{kind: ViewEventKind.keyPressed, key: "n"}]}).state.entryMode, EntryMode.numbers, "n turns notes off")

  for (const key of ["1", "9", "Backspace", "Delete", "n", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
    ok(isViewKey(key), `${key} is a key of the view`)
  }

  for (const key of ["0", "a", "Escape", "Tab", "Enter", " "]) {
    ok(!isViewKey(key), `${key} is left to the browser`)
    deepStrictEqual(after({state: playing, events: [{kind: ViewEventKind.keyPressed, key}]}), {state: playing, effects: []}, `${key} is no key of the board`)
  }
}

// What the worker's states announce.
{
  const digits = [DIGIT, ...EMPTY_COLUMN.slice(1)]
  const entered = after({state: playing, events: [received({...RUNNING, digits})]})
  deepStrictEqual(entered.effects, [{kind: ViewEffectKind.announce, text: "Row 1, column 1, 5"}], "an entry is announced")
  deepStrictEqual(after({state: playing, events: [received({...RUNNING, elapsedMs: 1000})]}).effects, [], "a tick is not announced")

  const end = after({state: playing, events: [received(SOLVED)]})
  deepStrictEqual(end.effects, [{kind: ViewEffectKind.announce, text: "Solved in 0:05"}], "a solve is announced")
  deepStrictEqual(end.state.solvedLevels, [easy], "the level is solved")
  ok(!isPlaying(end.state), "a solved board takes no entry")
  strictEqual(focusTargetOf(end.state), FocusTarget.cell, "focus belongs on the solved board")

  const covered = after({state: solved, events: [{kind: ViewEventKind.paused}]})
  ok(!isPaused(covered.state), "a solved board is never covered")
  deepStrictEqual(covered.effects, [PAUSE, FOCUS], "a pause of a solved board is the worker's to refuse")
  const back = after({state: covered.state, events: [{kind: ViewEventKind.reopened, date: DATE, stored: NO_PROGRESS}, received(SOLVED)]})
  deepStrictEqual(back.effects, [], "a solved board starts no clock")

  const unavailable = after({state: opened.state, events: [received({kind: SudokuStateKind.unavailable, date: DATE, level: easy})]})
  strictEqual(unavailable.state.screen.kind, ScreenKind.unavailable, "a level with no puzzle says so")
  strictEqual(unavailable.effects[0].kind, ViewEffectKind.announce, "a level with no puzzle is announced")
}

// A worker that failed.
{
  const step = after({state: playing, events: [{kind: ViewEventKind.failed}]})
  strictEqual(step.state.screen.kind, ScreenKind.failed, "a failure replaces the board")
  deepStrictEqual(step.effects, [{kind: ViewEffectKind.announce, text: "The game stopped"}], "a failure in play is announced")
  const start = after({state: opened.state, events: [{kind: ViewEventKind.failed}]})
  deepStrictEqual(start.effects, [{kind: ViewEffectKind.announce, text: "The game could not start"}], "a failure before any board is announced")
  strictEqual(start.state.screen.message.caption, "Try again, or reload the page.", "a game whose files are gone needs the page anew")
  strictEqual(focusTargetOf(step.state), FocusTarget.retry, "focus belongs on the button that tries again")
  deepStrictEqual(after({state: failed, events: [{kind: ViewEventKind.paused}]}).effects, [FOCUS], "a failed game has no clock to stop")

  const pausedFailure = after({state: failed, events: [{kind: ViewEventKind.paused}]}).state
  const retried = after({state: pausedFailure, events: [{kind: ViewEventKind.retried}]})
  deepStrictEqual(retried.effects, [starting(), FOCUS], "a retry starts the same date and level")
  strictEqual(retried.state.screen.kind, ScreenKind.preparing, "a retry shows that the puzzle is being made")
  deepStrictEqual(after({state: retried.state, events: [received(boardState())]}).effects, [RESUME], "the clock starts after a retry")
}

function unknownEvent() {
  transition({state: playing, event: {kind: "shaken"}})
}

throws(unknownEvent, AssertionError, "an event of unknown kind")

console.log("sudoku view state: all cases pass")
