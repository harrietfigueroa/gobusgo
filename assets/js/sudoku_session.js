// A Sudoku session as the games' worker holds it: the levels opened on one
// date, and which of them is open. The rules are the core's, handed in as the
// games' binding. Everything here is pure: a call takes the session, what
// happened, and the time in milliseconds of a clock that never goes back, and
// returns a step, `{session, answers, wake}`: the next session, what to send
// the page in order, and when to call `wake`, if at all.
//
// A level's puzzle is made one attempt per wake, so whatever the rider does
// between two attempts is heard, and a level left while it is made waits as it
// is. Only the open level wakes.

import {assertCondition, unreachable} from "#core/assert.js"
import {AnswerKind, SudokuActionKind, SudokuStateKind} from "./games_messages.js"
import {WakeKind} from "./games_worker_sessions.js"

const LevelKind = Object.freeze({searching: "searching", playing: "playing", exhausted: "exhausted"})
const RecordKind = Object.freeze({found: "found", missing: "missing"})
const SECOND_MS = 1000
const NO_WAKE = Object.freeze({kind: WakeKind.none})
const NO_RECORD = Object.freeze({kind: RecordKind.missing})

function isObject(value) {
  return typeof value === "object" && value !== null
}

// The record of `level` in the value read from storage, `{date, levels}`,
// where that value is of `date`. The value is whatever storage held.
function storedRecord({stored, date, level}) {
  if (!isObject(stored)) {
    return NO_RECORD
  }

  const {date: storedDate, levels} = stored
  const isReadable = storedDate === date && isObject(levels)

  if (!isReadable) {
    return NO_RECORD
  }

  if (!Object.hasOwn(levels, level)) {
    return NO_RECORD
  }

  const record = levels[level]
  const isVersioned = isObject(record) && Number.isSafeInteger(record.puzzleVersion)

  if (!isVersioned) {
    return NO_RECORD
  }

  return {kind: RecordKind.found, record}
}

// A game leaves the binding as typed arrays, and storage and the binding's
// reading of a stored game take plain ones, so every game leaves the worker
// through here.
function recordOf({game, puzzleVersion}) {
  return {
    puzzleVersion,
    givens: Array.from(game.givens),
    digits: Array.from(game.digits),
    notes: Array.from(game.notes),
    history: Array.from(game.history),
    elapsedMs: game.elapsedMs
  }
}

function openLevelOf(session) {
  return session.levels[session.level]
}

function withOpenLevel({session, entry}) {
  const levels = {...session.levels, [session.level]: entry}
  return {...session, levels}
}

/** Sudoku for the games' worker, over the rules of `binding`, the games' loaded WebAssembly binding. */
export function sudokuGame(binding) {
  const AttemptKind = binding.sudokuAttemptKindNames()
  const OutcomeKind = binding.sudokuOutcomeKindNames()
  const Phase = binding.sudokuPhaseNames()
  const puzzleVersionNow = binding.sudokuPuzzleVersion()
  const tickMsMax = binding.sudokuTickMsMax()
  assertCondition(SECOND_MS <= tickMsMax, `sudoku session: a wake a second is within the most a clock moves: ${tickMsMax}`)

  function stateOf(session) {
    const {date, level} = session
    const entry = openLevelOf(session)

    switch (entry.kind) {
      case LevelKind.searching:
        return {kind: SudokuStateKind.preparing, date, level}
      case LevelKind.exhausted:
        return {kind: SudokuStateKind.unavailable, date, level}
      case LevelKind.playing:
        return boardOf({date, level, entry})
      default:
        return unreachable(entry.kind, "sudoku session: a level of unknown kind")
    }
  }

  function boardOf({date, level, entry}) {
    const {game} = entry
    const {givens, digits, notes, history, elapsedMs} = recordOf(entry)
    const repeated = binding.sudokuRepeatedCells(game)
    return {
      kind: SudokuStateKind.board,
      date,
      level,
      phase: binding.sudokuPhase(game),
      givens,
      digits,
      notes,
      repeatedCells: Array.from(repeated),
      elapsedMs,
      canUndo: history.length > 0
    }
  }

  function stateAnswer(session) {
    const state = stateOf(session)
    return {kind: AnswerKind.state, state}
  }

  function storeAnswer(session) {
    const {date, level} = session
    const entry = openLevelOf(session)
    const isSolved = binding.sudokuPhase(entry.game) === Phase.solved
    const record = {...recordOf(entry), isSolved}
    return {kind: AnswerKind.store, value: {date, level, record}}
  }

  // A running game wakes at the next whole second of its time played, reckoned
  // from the last time its clock moved, so a call that moves no clock leaves
  // the wake where it was.
  function wakeOf({session, nowMs}) {
    const entry = openLevelOf(session)

    switch (entry.kind) {
      case LevelKind.searching:
        return {kind: WakeKind.due, atMs: nowMs}
      case LevelKind.exhausted:
        return NO_WAKE
      case LevelKind.playing:
        return wakeOfGame(entry.game)
      default:
        return unreachable(entry.kind, "sudoku session: a level of unknown kind")
    }
  }

  function wakeOfGame(game) {
    if (binding.sudokuPhase(game) !== Phase.running) {
      return NO_WAKE
    }

    const secondPlayedMs = game.elapsedMs % SECOND_MS
    return {kind: WakeKind.due, atMs: game.tickedAtMs + SECOND_MS - secondPlayedMs}
  }

  function stepOf({session, answers, nowMs}) {
    const wake = wakeOf({session, nowMs})
    return {session, answers, wake}
  }

  // A level's stored game where the rules read one, and the search for its
  // puzzle otherwise. The search is started either way, since that is what
  // refuses a date or a level that is none.
  function firstEntryOf({date, level, stored}) {
    const search = binding.sudokuStartSearch({date, level})
    const searching = {kind: LevelKind.searching, search}
    const read = storedRecord({stored, date, level})

    if (read.kind === RecordKind.missing) {
      return searching
    }

    const outcome = binding.sudokuReadStored(read.record)

    if (outcome.kind === OutcomeKind.refused) {
      return searching
    }

    return {kind: LevelKind.playing, game: outcome.game, puzzleVersion: read.record.puzzleVersion}
  }

  function withLevelOpen({session, level}) {
    const opened = {...session, level}

    if (Object.hasOwn(session.levels, level)) {
      return opened
    }

    const entry = firstEntryOf(opened)
    return withOpenLevel({session: opened, entry})
  }

  function start({options, nowMs}) {
    const {date, level, stored} = options
    const session = withLevelOpen({session: {date, stored, level, levels: {}}, level})
    return stepOf({session, answers: [stateAnswer(session)], nowMs})
  }

  function reopen({session, action, nowMs}) {
    const {date, stored} = action

    if (date === session.date) {
      return stepOf({session, answers: [stateAnswer(session)], nowMs})
    }

    return start({options: {date, level: session.level, stored}, nowMs})
  }

  function openLevel({session, level, nowMs}) {
    if (level === session.level) {
      return stepOf({session, answers: [], nowMs})
    }

    const {session: left, isAccepted: isStopped} = ruled({session, rule: pausing(nowMs)})
    const opened = withLevelOpen({session: left, level})
    const answers = [stateAnswer(opened)]

    if (isStopped) {
      answers.push(storeAnswer(left))
    }

    return stepOf({session: opened, answers, nowMs})
  }

  function pausing(nowMs) {
    return (game) => binding.sudokuPause(game, nowMs)
  }

  // The session after `rule` on its open game, and whether the rule was
  // accepted. A level with no game yet has nothing to rule on.
  function ruled({session, rule}) {
    const entry = openLevelOf(session)

    if (entry.kind !== LevelKind.playing) {
      return {session, isAccepted: false}
    }

    const outcome = rule(entry.game)

    if (outcome.kind === OutcomeKind.refused) {
      return {session, isAccepted: false}
    }

    const next = withOpenLevel({session, entry: {...entry, game: outcome.game}})
    return {session: next, isAccepted: true}
  }

  function drawn({session, rule, nowMs}) {
    const {session: next, isAccepted} = ruled({session, rule})
    const answers = []

    if (isAccepted) {
      answers.push(stateAnswer(next))
    }

    return stepOf({session: next, answers, nowMs})
  }

  function drawnAndStored({session, rule, nowMs}) {
    const {session: next, isAccepted} = ruled({session, rule})
    const answers = []

    if (isAccepted) {
      answers.push(stateAnswer(next), storeAnswer(next))
    }

    return stepOf({session: next, answers, nowMs})
  }

  function act({session, action, nowMs}) {
    const {cell, digit} = action

    switch (action.kind) {
      case SudokuActionKind.reopen:
        return reopen({session, action, nowMs})
      case SudokuActionKind.openLevel:
        return openLevel({session, level: action.level, nowMs})
      case SudokuActionKind.resume:
        return drawn({session, rule: (game) => binding.sudokuResume(game, nowMs), nowMs})
      case SudokuActionKind.pause:
        return drawnAndStored({session, rule: pausing(nowMs), nowMs})
      case SudokuActionKind.enterDigit:
        return drawnAndStored({session, rule: (game) => binding.sudokuEnterDigit(game, {cell, digit, nowMs}), nowMs})
      case SudokuActionKind.toggleNote:
        return drawnAndStored({session, rule: (game) => binding.sudokuToggleNote(game, {cell, digit, nowMs}), nowMs})
      case SudokuActionKind.erase:
        return drawnAndStored({session, rule: (game) => binding.sudokuErase(game, {cell, nowMs}), nowMs})
      case SudokuActionKind.undo:
        return drawnAndStored({session, rule: (game) => binding.sudokuUndo(game, nowMs), nowMs})
      default:
        return unreachable(action.kind, "sudoku session: an action of unknown kind")
    }
  }

  function attempted({session, search, nowMs}) {
    const outcome = binding.sudokuAttemptPuzzle(search)

    switch (outcome.kind) {
      case AttemptKind.missed: {
        const next = withOpenLevel({session, entry: {kind: LevelKind.searching, search: outcome.search}})
        return stepOf({session: next, answers: [], nowMs})
      }
      case AttemptKind.found: {
        const game = binding.sudokuNewGame(outcome.puzzle.givens)
        const next = withOpenLevel({session, entry: {kind: LevelKind.playing, game, puzzleVersion: puzzleVersionNow}})
        return stepOf({session: next, answers: [stateAnswer(next)], nowMs})
      }
      case AttemptKind.exhausted: {
        const next = withOpenLevel({session, entry: {kind: LevelKind.exhausted}})
        return stepOf({session: next, answers: [stateAnswer(next)], nowMs})
      }
      default:
        return unreachable(outcome.kind, "sudoku session: an attempt of unknown kind")
    }
  }

  function wake({session, nowMs}) {
    const entry = openLevelOf(session)

    if (entry.kind === LevelKind.searching) {
      return attempted({session, search: entry.search, nowMs})
    }

    const step = drawn({session, rule: (game) => binding.sudokuTick(game, nowMs), nowMs})
    assertCondition(step.answers.length === 1, "sudoku session: a wake finds a search or a running clock")
    return step
  }

  return Object.freeze({
    /** The first step of a session of `options`, `{date, level, stored}`. */
    start,
    /** The step of what the rider did, an `action` of a `SudokuActionKind`. */
    act,
    /** The step of a wake that is due: one attempt at the puzzle, or a move of the clock. */
    wake
  })
}
