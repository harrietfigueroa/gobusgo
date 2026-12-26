// What the page and the games' worker say to each other. Every message is a
// plain object keyed by `kind`, and every one about a game carries the
// `game` and its `session`, a number no other session has, so an answer for
// a session that has ended is known by its number.
//
// A game defines what its own `options`, `action`, `state`, and `value`
// hold; Sudoku's are at the end.

/** The games the worker plays, by the name a page registers each under. */
export const GameName = Object.freeze({sudoku: "sudoku"})

/**
 * What the page sends:
 *
 * - `{kind: load, moduleAddress}`, once and first: the address of the games'
 *   WebAssembly module.
 * - `{kind: start, game, session, options}`: starts a session.
 * - `{kind: act, game, session, action}`: what the rider did in it.
 * - `{kind: end, game, session}`: ends it.
 */
export const RequestKind = Object.freeze({load: "load", start: "start", act: "act", end: "end"})

/**
 * What the worker answers:
 *
 * - `{kind: ready}`, once: the module is loaded.
 * - `{kind: state, game, session, state}`: the state to draw.
 * - `{kind: store, game, session, value}`: what to store of the session.
 * - `{kind: ended, game, session}`: the session has ended, after every other
 *   answer of it.
 * - `{kind: received}`: one start, act, or end is handled, after its answers.
 * - `{kind: failed, err: {message, stack}}`: the worker cannot go on.
 */
export const AnswerKind = Object.freeze({ready: "ready", state: "state", store: "store", ended: "ended", received: "received", failed: "failed"})

/** The longest a session waits for its first state, the worker's start and the module's fetch included. */
export const GAME_START_MS_MAX = 10 * 1000

/** The longest the worker is kept for the last session's end, which delivers what that session stored last. */
export const GAME_END_MS_MAX = 2 * 1000

/** Sudoku's levels, under the core's names. */
export const SudokuLevel = Object.freeze({easy: "easy", medium: "medium", hard: "hard"})

/** Whether a Sudoku game is running, paused, or solved, under the core's names. */
export const SudokuPhase = Object.freeze({running: "running", paused: "paused", solved: "solved"})

/**
 * What a rider does in a Sudoku session, whose start takes
 * `{date, level, stored}`: the rider's date, `YYYY-MM-DD`, the level to
 * open, and the value read from storage, whatever it holds.
 *
 * - `{kind: reopen, date, stored}`: draws the open level again. Another date
 *   than the session's starts that date's puzzles at the same level.
 * - `{kind: openLevel, level, stored}`: leaves the open level, its clock
 *   stopped, for another.
 * - `{kind: resume, stored}` and `{kind: pause}`: start and stop the clock.
 * - `{kind: enterDigit, cell, digit}` and `{kind: toggleNote, cell, digit}`.
 * - `{kind: erase, cell}` and `{kind: undo}`.
 *
 * Each `stored` is the value storage holds at that moment. Where its record
 * of the level is ahead of the session's game, that record is played on.
 */
export const SudokuActionKind = Object.freeze({
  reopen: "reopen",
  openLevel: "openLevel",
  resume: "resume",
  pause: "pause",
  enterDigit: "enterDigit",
  toggleNote: "toggleNote",
  erase: "erase",
  undo: "undo"
})

/**
 * What a Sudoku session draws, each with the `date` and `level` it is of:
 *
 * - `preparing`: the puzzle is being made.
 * - `board`: a game, with its `phase`, its `givens`, `digits`, and `notes`,
 *   a number for each of 81 cells, its `repeatedCells`, its `elapsedMs`,
 *   and `canUndo`. A level opens paused, and its clock starts at `resume`.
 * - `unavailable`: no puzzle was found for that date and level.
 *
 * Its value to store is `{date, level, record, isOverwriting}`, sent after
 * each change, at each pause of a running clock, and at the tenth whole second
 * a clock shows after the one it was last sent in. A record is
 * `{puzzleVersion, givens, digits, notes, history, changeCount, elapsedMs,
 * isSolved}`, its columns plain arrays and `changeCount` how many entries,
 * erases, and undos made it.
 * `isOverwriting` says that the record storage held of the level is refused by
 * the rules, or says it is solved and is not, so it is written over whatever
 * it says of itself. The value read back is `{date, levels}`, with the record
 * of each level under its name. Whether a game read back is solved is worked
 * out from its digits, and `isSolved` is for a reader that has no rules.
 */
export const SudokuStateKind = Object.freeze({preparing: "preparing", board: "board", unavailable: "unavailable"})
