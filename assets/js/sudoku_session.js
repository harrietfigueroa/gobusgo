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
//
// Storage can hold a later point of a level than the session does, from
// another tab, so a level that is opened, and one whose clock is started, is
// caught up with what storage holds at that moment. The game held here goes on
// where storage has none of it, or one that is not ahead.

import {assertCondition, unreachable} from "#core/assert.js"
import {NO_FINISH, timedFinishOf} from "./game_finish.js"
import {AnswerKind, HighScoreList, SudokuActionKind, SudokuLevel, SudokuStateKind} from "./games_messages.js"
import {WakeKind} from "./games_worker_sessions.js"
import {changeCountOf, isRecordAhead} from "./sudoku_progress.js"

const LevelKind = Object.freeze({searching: "searching", playing: "playing", exhausted: "exhausted"})
const RecordKind = Object.freeze({found: "found", missing: "missing", refused: "refused"})
const SECOND_MS = 1000
// A running clock is stored at the tenth whole second after the one it was
// stored in last, so a wake a few milliseconds late still stores in its
// second.
const STORE_GAP_SECONDS = 10
const NO_WAKE = Object.freeze({kind: WakeKind.none})
const NO_RECORD = Object.freeze({kind: RecordKind.missing})
const listOfLevel = Object.freeze({
  [SudokuLevel.easy]: HighScoreList.sudokuEasy,
  [SudokuLevel.medium]: HighScoreList.sudokuMedium,
  [SudokuLevel.hard]: HighScoreList.sudokuHard
})

function finishKeyOf({date, level}) {
  return {list: listOfLevel[level], finishId: `${date} ${level}`}
}

function wholeSecondsOf(elapsedMs) {
  return Math.floor(elapsedMs / SECOND_MS)
}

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

  // A game leaves the binding as typed arrays, and storage and the binding's
  // reading of a stored game take plain ones, so every game leaves the worker
  // through here.
  function recordOf({game, puzzleVersion, changeCount}) {
    return {
      puzzleVersion,
      givens: Array.from(game.givens),
      digits: Array.from(game.digits),
      notes: Array.from(game.notes),
      history: Array.from(game.history),
      changeCount,
      elapsedMs: game.elapsedMs,
      isSolved: binding.sudokuPhase(game) === Phase.solved
    }
  }

  function boardOf({date, level, entry}) {
    const {game} = entry
    const {givens, digits, notes, history, elapsedMs} = recordOf(entry)
    const repeated = binding.sudokuRepeatedCells(game)
    const phase = binding.sudokuPhase(game)
    const board = {
      kind: SudokuStateKind.board,
      date,
      level,
      phase,
      givens,
      digits,
      notes,
      repeatedCells: Array.from(repeated),
      elapsedMs,
      canUndo: history.length > 0
    }

    if (phase === Phase.solved) {
      return {...board, finishKey: finishKeyOf({date, level})}
    }

    return board
  }

  function stateAnswer(session) {
    const state = stateOf(session)
    return {kind: AnswerKind.state, state}
  }

  // The answer that stores the open level, and the session once it is sent.
  function storing(session) {
    const {date, level} = session
    const entry = openLevelOf(session)
    const {isOverwriting, game, finish} = entry
    const answer = {kind: AnswerKind.store, value: {date, level, record: recordOf(entry), isOverwriting}, finish}
    const next = withOpenLevel({session, entry: {...entry, storedMs: game.elapsedMs, isOverwriting: false}})
    return {session: next, answer}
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

  // The game stored of a level, with its clock stopped, where the rules read
  // one, and whether what is stored is to be written over: a record the rules
  // refuse, and one that says it is solved while its digits are not.
  function readLevel({stored, date, level}) {
    const read = storedRecord({stored, date, level})

    if (read.kind === RecordKind.missing) {
      return {kind: RecordKind.missing, isOverwriting: false}
    }

    const {record} = read
    const outcome = binding.sudokuReadStored(record)

    if (outcome.kind === OutcomeKind.refused) {
      return {kind: RecordKind.refused, isOverwriting: true}
    }

    const {game} = outcome
    const isOverwriting = record.isSolved === true && binding.sudokuPhase(game) !== Phase.solved
    const entry = {
      kind: LevelKind.playing,
      game,
      puzzleVersion: record.puzzleVersion,
      changeCount: changeCountOf(record),
      storedMs: game.elapsedMs,
      isOverwriting,
      finish: NO_FINISH
    }
    return {kind: RecordKind.found, entry, isOverwriting}
  }

  // A level's stored game where the rules read one, and the search for its
  // puzzle otherwise. The search is started either way, since that is what
  // refuses a date or a level that is none.
  function firstEntryOf({date, level, stored}) {
    const search = binding.sudokuStartSearch({date, level})
    const read = readLevel({stored, date, level})

    if (read.kind === RecordKind.found) {
      return read.entry
    }

    return {kind: LevelKind.searching, search, isOverwriting: read.isOverwriting}
  }

  function isEntryAhead({entry, held}) {
    if (held.kind !== LevelKind.playing) {
      return true
    }

    return isRecordAhead({record: recordOf(entry), other: recordOf(held)})
  }

  // The session with its open level as far as `stored` has it, where that is
  // ahead of the game held here, and whether that game was taken. The clock
  // goes on over a game taken as it did over the one held.
  function caughtUp({session, stored, nowMs}) {
    const {date, level} = session
    const held = openLevelOf(session)
    const read = readLevel({stored, date, level})
    const isTaken = read.kind === RecordKind.found && isEntryAhead({entry: read.entry, held})

    if (!isTaken) {
      const kept = withOpenLevel({session, entry: {...held, isOverwriting: read.isOverwriting}})
      return {session: kept, isTaken}
    }

    const taken = withOpenLevel({session, entry: read.entry})
    const isRunning = held.kind === LevelKind.playing && binding.sudokuPhase(held.game) === Phase.running

    if (!isRunning) {
      return {session: taken, isTaken}
    }

    const {session: resumed} = ruled({session: taken, rule: resuming(nowMs)})
    return {session: resumed, isTaken}
  }

  function withLevelOpen({session, level, stored, nowMs}) {
    const opened = {...session, level}

    if (Object.hasOwn(session.levels, level)) {
      const {session: next} = caughtUp({session: opened, stored, nowMs})
      return next
    }

    const entry = firstEntryOf({date: session.date, level, stored})
    return withOpenLevel({session: opened, entry})
  }

  function start({options, nowMs}) {
    const {date, level, stored} = options
    const session = withLevelOpen({session: {date, level, levels: {}}, level, stored, nowMs})
    return stepOf({session, answers: [stateAnswer(session)], nowMs})
  }

  function reopen({session, action, nowMs}) {
    const {date, stored} = action

    if (date !== session.date) {
      return start({options: {date, level: session.level, stored}, nowMs})
    }

    const {session: next} = caughtUp({session, stored, nowMs})
    return stepOf({session: next, answers: [stateAnswer(next)], nowMs})
  }

  function openLevel({session, action, nowMs}) {
    const {level, stored} = action

    if (level === session.level) {
      return stepOf({session, answers: [], nowMs})
    }

    const {session: stopped, isAccepted: isStopped} = ruled({session, rule: pausing(nowMs)})

    if (!isStopped) {
      const opened = withLevelOpen({session: stopped, level, stored, nowMs})
      return stepOf({session: opened, answers: [stateAnswer(opened)], nowMs})
    }

    const {session: left, answer} = storing(stopped)
    const opened = withLevelOpen({session: left, level, stored, nowMs})
    return stepOf({session: opened, answers: [stateAnswer(opened), answer], nowMs})
  }

  // A level solved in another tab is drawn, though its clock cannot start.
  function resume({session, action, nowMs}) {
    const {session: current, isTaken} = caughtUp({session, stored: action.stored, nowMs})
    const {session: next, isAccepted} = ruled({session: current, rule: resuming(nowMs)})
    const isNews = isTaken || isAccepted
    const answers = []

    if (isNews) {
      answers.push(stateAnswer(next))
    }

    return stepOf({session: next, answers, nowMs})
  }

  function pausing(nowMs) {
    return (game) => binding.sudokuPause(game, nowMs)
  }

  function resuming(nowMs) {
    return (game) => binding.sudokuResume(game, nowMs)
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

  function drawnAndStored({session, nowMs}) {
    const {session: next, answer} = storing(session)
    return stepOf({session: next, answers: [stateAnswer(next), answer], nowMs})
  }

  function pause({session, nowMs}) {
    const {session: next, isAccepted} = ruled({session, rule: pausing(nowMs)})

    if (!isAccepted) {
      return stepOf({session: next, answers: [], nowMs})
    }

    return drawnAndStored({session: next, nowMs})
  }

  // A change is what solves a level, and a solved one takes no other.
  function finishAfterChange({session, game}) {
    if (binding.sudokuPhase(game) !== Phase.solved) {
      return NO_FINISH
    }

    return timedFinishOf({...finishKeyOf(session), elapsedMs: game.elapsedMs})
  }

  function change({session, rule, nowMs}) {
    const {session: next, isAccepted} = ruled({session, rule})

    if (!isAccepted) {
      return stepOf({session: next, answers: [], nowMs})
    }

    const entry = openLevelOf(next)
    const finish = finishAfterChange({session: next, game: entry.game})
    const counted = withOpenLevel({session: next, entry: {...entry, changeCount: entry.changeCount + 1, finish}})
    return drawnAndStored({session: counted, nowMs})
  }

  function act({session, action, nowMs}) {
    const {cell, digit} = action

    switch (action.kind) {
      case SudokuActionKind.reopen:
        return reopen({session, action, nowMs})
      case SudokuActionKind.openLevel:
        return openLevel({session, action, nowMs})
      case SudokuActionKind.resume:
        return resume({session, action, nowMs})
      case SudokuActionKind.pause:
        return pause({session, nowMs})
      case SudokuActionKind.enterDigit:
        return change({session, rule: (game) => binding.sudokuEnterDigit(game, {cell, digit, nowMs}), nowMs})
      case SudokuActionKind.toggleNote:
        return change({session, rule: (game) => binding.sudokuToggleNote(game, {cell, digit, nowMs}), nowMs})
      case SudokuActionKind.erase:
        return change({session, rule: (game) => binding.sudokuErase(game, {cell, nowMs}), nowMs})
      case SudokuActionKind.undo:
        return change({session, rule: (game) => binding.sudokuUndo(game, nowMs), nowMs})
      default:
        return unreachable(action.kind, "sudoku session: an action of unknown kind")
    }
  }

  function attempted({session, entry: {search, isOverwriting}, nowMs}) {
    const outcome = binding.sudokuAttemptPuzzle(search)

    switch (outcome.kind) {
      case AttemptKind.missed: {
        const next = withOpenLevel({session, entry: {kind: LevelKind.searching, search: outcome.search, isOverwriting}})
        return stepOf({session: next, answers: [], nowMs})
      }
      case AttemptKind.found: {
        const game = binding.sudokuNewGame(outcome.puzzle.givens)
        const entry = {kind: LevelKind.playing, game, puzzleVersion: puzzleVersionNow, changeCount: 0, storedMs: 0, isOverwriting, finish: NO_FINISH}
        const next = withOpenLevel({session, entry})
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
      return attempted({session, entry, nowMs})
    }

    const {session: next, isAccepted} = ruled({session, rule: (game) => binding.sudokuTick(game, nowMs)})
    assertCondition(isAccepted, "sudoku session: a wake finds a search or a running clock")
    const {game, storedMs} = openLevelOf(next)

    if (wholeSecondsOf(game.elapsedMs) - wholeSecondsOf(storedMs) >= STORE_GAP_SECONDS) {
      return drawnAndStored({session: next, nowMs})
    }

    return stepOf({session: next, answers: [stateAnswer(next)], nowMs})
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
