// The rules of the Sudoku view: which screen it shows, which cell and entry
// mode the rider chose, whether the rider wants the clock running, and what
// to send the games' worker. Everything here is pure. Nothing here judges
// the game: what the rider enters is sent, and what the worker sends back is
// what is drawn.
//
// A pause covers the board at once, before the worker answers it, so
// whether the board is covered follows from what the rider asked for last
// and not from the phase of the last board. A level opens with its clock
// stopped, and the view asks for the clock once the first board of the level
// is drawn.

import {assertCondition, unreachable} from "#core/assert.js"
import {SudokuActionKind, SudokuLevel, SudokuPhase, SudokuStateKind} from "./games_messages.js"
import {NO_TEXT, SIDE_COUNT, changeText, solvedLevelsOn} from "./sudoku_view_text.js"

/**
 * What the view shows: the wait for a puzzle, a board, and, each with its
 * `message`, a level with no puzzle and a worker that failed.
 */
export const ScreenKind = Object.freeze({preparing: "preparing", board: "board", unavailable: "unavailable", failed: "failed"})

/** What a digit writes: itself, or a note. */
export const EntryMode = Object.freeze({numbers: "numbers", notes: "notes"})

/**
 * What reaches the view:
 *
 * - `{kind: reopened, date, stored}`: the window is open again on the rider's
 *   `date`, with what storage holds.
 * - `{kind: paused}` and `{kind: resumed}`: by the rider or the window.
 * - `{kind: received, state}`: a state of the worker's, a `SudokuStateKind`.
 * - `{kind: failed}` and `{kind: retried}`: the worker was given up, and the
 *   rider asks for another try.
 * - `{kind: levelPicked, level}`, `{kind: cellPicked, cell}`,
 *   `{kind: entryModePicked, entryMode}`, `{kind: digitPicked, digit}`,
 *   `{kind: erasePicked}`, and `{kind: undoPicked}`.
 * - `{kind: keyPressed, key}`: a key by its DOM name: an arrow pressed on the
 *   board, or any other key pressed anywhere in the game.
 */
export const ViewEventKind = Object.freeze({
  reopened: "reopened",
  paused: "paused",
  resumed: "resumed",
  received: "received",
  failed: "failed",
  retried: "retried",
  levelPicked: "levelPicked",
  cellPicked: "cellPicked",
  entryModePicked: "entryModePicked",
  digitPicked: "digitPicked",
  erasePicked: "erasePicked",
  undoPicked: "undoPicked",
  keyPressed: "keyPressed"
})

/**
 * What an event asks for, once its state is drawn:
 *
 * - `{kind: start, date, level}`: a session, from what storage holds.
 * - `{kind: reopen, date}`: the session's reopen, with what storage holds.
 * - `{kind: act, action}`: an action of a `SudokuActionKind` for the worker.
 * - `{kind: announce, text}`: words for a screen reader.
 * - `{kind: focus}`: focus on the target `focusTargetOf` gives.
 */
export const ViewEffectKind = Object.freeze({start: "start", reopen: "reopen", act: "act", announce: "announce", focus: "focus"})

/** Where focus belongs: the chosen cell, the button that goes on, the button that tries again, or the message in the board's place. */
export const FocusTarget = Object.freeze({cell: "cell", resume: "resume", retry: "retry", cover: "cover"})

const NO_EFFECTS = Object.freeze([])
const FOCUS_EFFECT = Object.freeze({kind: ViewEffectKind.focus})
const PREPARING = Object.freeze({kind: ScreenKind.preparing})
const UNAVAILABLE = Object.freeze({
  kind: ScreenKind.unavailable,
  message: Object.freeze({headline: "No puzzle today", caption: "This level has no puzzle for this date. Choose another level."})
})
const FAILED_START = Object.freeze({
  kind: ScreenKind.failed,
  message: Object.freeze({headline: "The game could not start", caption: "Try again, or reload the page."})
})
const FAILED_PLAY = Object.freeze({
  kind: ScreenKind.failed,
  message: Object.freeze({headline: "The game stopped", caption: "Try again to go on from your last change."})
})
const CELL_COUNT = SIDE_COUNT * SIDE_COUNT
const CELL_STEP = 1
const CELL_FIRST = 0
const ENTRY_MODE_KEY = "n"
const ERASE_KEYS = Object.freeze(["Backspace", "Delete"])
const DIGIT_KEY_PATTERN = /^[1-9]$/

// The cells each arrow key moves by. Past the end of a row is the next row,
// and past the end of a column its other end.
const arrowSteps = new Map([["ArrowLeft", -CELL_STEP], ["ArrowRight", CELL_STEP], ["ArrowUp", -SIDE_COUNT], ["ArrowDown", SIDE_COUNT]])

/** The first step of the view on `date`, from `stored`, what storage holds: the easy level, being made. */
export function openedView({date, stored}) {
  const state = {
    date,
    level: SudokuLevel.easy,
    solvedLevels: solvedLevelsOn({stored, date}),
    screen: PREPARING,
    isClockWanted: true,
    isClockAsked: false,
    cell: CELL_FIRST,
    entryMode: EntryMode.numbers
  }
  return started(state)
}

/** Whether the board is covered by a pause. */
export function isPaused(state) {
  return hasUnsolvedBoard(state) && !state.isClockWanted
}

/** Whether the board takes entries. */
export function isPlaying(state) {
  const isClockOn = state.isClockWanted && state.isClockAsked
  return hasUnsolvedBoard(state) && isClockOn
}

/** Whether the board shown is solved. */
export function isSolved(state) {
  return state.screen.kind === ScreenKind.board && state.screen.board.phase === SudokuPhase.solved
}

/** The `FocusTarget` of what the view shows. */
export function focusTargetOf(state) {
  if (isPaused(state)) {
    return FocusTarget.resume
  }

  switch (state.screen.kind) {
    case ScreenKind.board:
      return FocusTarget.cell
    case ScreenKind.failed:
      return FocusTarget.retry
    case ScreenKind.preparing:
    case ScreenKind.unavailable:
      return FocusTarget.cover
    default:
      return unreachable(state.screen.kind, "sudoku view: a screen of unknown kind")
  }
}

/** The state after `event`, and the effects it asks for, in order. */
export function transition({state, event}) {
  switch (event.kind) {
    case ViewEventKind.reopened:
      return onReopened({state, date: event.date, stored: event.stored})
    case ViewEventKind.paused:
      return onPaused(state)
    case ViewEventKind.resumed:
      return onResumed(state)
    case ViewEventKind.received:
      return onReceived({state, received: event.state})
    case ViewEventKind.failed:
      return onFailed(state)
    case ViewEventKind.retried:
      return started({...state, isClockWanted: true})
    case ViewEventKind.levelPicked:
      return onLevelPicked({state, level: event.level})
    case ViewEventKind.cellPicked:
      return onCell({state, cell: event.cell})
    case ViewEventKind.entryModePicked:
      return {state: {...state, entryMode: event.entryMode}, effects: NO_EFFECTS}
    case ViewEventKind.digitPicked:
      return onDigit({state, digit: event.digit})
    case ViewEventKind.erasePicked:
      return sentWhilePlaying({state, action: {kind: SudokuActionKind.erase, cell: state.cell}})
    case ViewEventKind.undoPicked:
      return sentWhilePlaying({state, action: {kind: SudokuActionKind.undo}})
    case ViewEventKind.keyPressed:
      return onKey({state, key: event.key})
    default:
      return unreachable(event.kind, "sudoku view: an event of unknown kind")
  }
}

/**
 * Whether `key`, a DOM name, is one the view acts on: an arrow, a digit, a
 * key that erases, or the one that switches the entry mode.
 */
export function isViewKey(key) {
  const isMoving = arrowSteps.has(key)
  const isEntering = DIGIT_KEY_PATTERN.test(key) || ERASE_KEYS.includes(key)
  const isWriting = isEntering || key === ENTRY_MODE_KEY
  return isMoving || isWriting
}

function hasUnsolvedBoard(state) {
  return state.screen.kind === ScreenKind.board && !isSolved(state)
}

function acting(action) {
  return {kind: ViewEffectKind.act, action}
}

function announcing(text) {
  return {kind: ViewEffectKind.announce, text}
}

function unchanged(state) {
  return {state, effects: NO_EFFECTS}
}

// `state` on a screen that is a message, which is announced.
function withMessage({state, screen}) {
  return {state: {...state, screen}, effects: [announcing(screen.message.headline)]}
}

function onFailed(state) {
  const stopped = {...state, isClockAsked: false}

  if (state.screen.kind === ScreenKind.board) {
    return withMessage({state: stopped, screen: FAILED_PLAY})
  }

  return withMessage({state: stopped, screen: FAILED_START})
}

function started(state) {
  const {date, level} = state
  return {state: {...state, screen: PREPARING, isClockAsked: false}, effects: [{kind: ViewEffectKind.start, date, level}, FOCUS_EFFECT]}
}

// The board of the same date stands until the worker answers, so a window
// opened again shows it at once, and a level solved on that date stays solved
// where the browser refuses storage.
function onReopened({state, date, stored}) {
  const storedLevels = solvedLevelsOn({stored, date})
  const isSameDate = date === state.date
  const reopened = {...state, date, isClockWanted: true, isClockAsked: false}
  let solvedLevels = storedLevels

  if (isSameDate) {
    solvedLevels = bothOf({levels: state.solvedLevels, others: storedLevels})
  }

  if (state.screen.kind === ScreenKind.failed) {
    return started({...reopened, solvedLevels})
  }

  const effects = [{kind: ViewEffectKind.reopen, date}, FOCUS_EFFECT]

  if (isSameDate) {
    return {state: {...reopened, solvedLevels}, effects}
  }

  return {state: {...reopened, solvedLevels, screen: PREPARING}, effects}
}

// The levels in either list, each once.
function bothOf({levels, others}) {
  const both = new Set([...levels, ...others])
  return Array.from(both)
}

// The window pauses a game on every close and each time the page is hidden.
function onPaused(state) {
  if (!state.isClockWanted) {
    return unchanged(state)
  }

  const effects = []

  if (state.isClockAsked) {
    effects.push(acting({kind: SudokuActionKind.pause}))
  }

  effects.push(FOCUS_EFFECT)
  return {state: {...state, isClockWanted: false, isClockAsked: false}, effects}
}

function onResumed(state) {
  if (!isPaused(state)) {
    return unchanged(state)
  }

  return {state: {...state, isClockWanted: true, isClockAsked: true}, effects: [acting({kind: SudokuActionKind.resume}), FOCUS_EFFECT]}
}

// A state of a date or a level the rider has left can still be under way.
function onReceived({state, received}) {
  const isOfDate = received.date === state.date
  const isExpected = isOfDate && received.level === state.level

  if (!isExpected) {
    return unchanged(state)
  }

  switch (received.kind) {
    case SudokuStateKind.preparing:
      return unchanged({...state, screen: PREPARING})
    case SudokuStateKind.unavailable:
      return withMessage({state, screen: UNAVAILABLE})
    case SudokuStateKind.board:
      return onBoard({state, board: received})
    default:
      return unreachable(received.kind, "sudoku view: a state of unknown kind")
  }
}

function onBoard({state, board}) {
  const next = {...state, screen: {kind: ScreenKind.board, board}, solvedLevels: solvedLevelsAfter({state, board})}
  const effects = []

  if (state.screen.kind === ScreenKind.board) {
    const text = changeText({before: state.screen.board, after: board})

    if (text !== NO_TEXT) {
      effects.push(announcing(text))
    }
  }

  const isClockDue = next.isClockWanted && !next.isClockAsked
  const isClockStarted = isClockDue && board.phase === SudokuPhase.paused

  if (!isClockStarted) {
    return {state: next, effects}
  }

  effects.push(acting({kind: SudokuActionKind.resume}))
  return {state: {...next, isClockAsked: true}, effects}
}

function solvedLevelsAfter({state, board}) {
  const {level, solvedLevels} = state

  if (board.phase === SudokuPhase.solved) {
    return bothOf({levels: solvedLevels, others: [level]})
  }

  return solvedLevels
}

// The worker stops the clock of the level left. Focus stays on the button
// the rider pressed.
function onLevelPicked({state, level}) {
  if (level === state.level) {
    return unchanged(state)
  }

  const picked = {...state, level, screen: PREPARING, isClockWanted: true, isClockAsked: false}

  if (state.screen.kind === ScreenKind.failed) {
    return {state: picked, effects: [{kind: ViewEffectKind.start, date: state.date, level}]}
  }

  return {state: picked, effects: [acting({kind: SudokuActionKind.openLevel, level})]}
}

function onCell({state, cell}) {
  assertCondition(Number.isSafeInteger(cell), `sudoku view: the cell ${String(cell)}`)
  assertCondition(cell >= 0, `sudoku view: the cell ${cell} is on the board`)
  assertCondition(cell < CELL_COUNT, `sudoku view: the cell ${cell} is on the board`)
  return {state: {...state, cell}, effects: [FOCUS_EFFECT]}
}

function onDigit({state, digit}) {
  const {cell, entryMode} = state

  if (entryMode === EntryMode.notes) {
    return sentWhilePlaying({state, action: {kind: SudokuActionKind.toggleNote, cell, digit}})
  }

  return sentWhilePlaying({state, action: {kind: SudokuActionKind.enterDigit, cell, digit}})
}

function sentWhilePlaying({state, action}) {
  if (isPlaying(state)) {
    return {state, effects: [acting(action)]}
  }

  return unchanged(state)
}

function otherEntryMode(entryMode) {
  if (entryMode === EntryMode.notes) {
    return EntryMode.numbers
  }

  return EntryMode.notes
}

function onKey({state, key}) {
  if (arrowSteps.has(key)) {
    const cell = (state.cell + arrowSteps.get(key) + CELL_COUNT) % CELL_COUNT
    return onCell({state, cell})
  }

  if (DIGIT_KEY_PATTERN.test(key)) {
    return onDigit({state, digit: Number(key)})
  }

  if (ERASE_KEYS.includes(key)) {
    return sentWhilePlaying({state, action: {kind: SudokuActionKind.erase, cell: state.cell}})
  }

  if (key === ENTRY_MODE_KEY) {
    return unchanged({...state, entryMode: otherEntryMode(state.entryMode)})
  }

  return unchanged(state)
}
