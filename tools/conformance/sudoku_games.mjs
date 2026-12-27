// The steps the Sudoku cases share: a fixture's rows as a board's cells, a
// search made to its end, and a game as a caller stores it.

import {expect} from "vitest"
import {sudoku} from "./webassembly_games.mjs"

const {AttemptKind} = sudoku

/** The number of each cell of a fixture's `rows`, a text of digits for each. */
export function cellsOf(rows) {
  return Array.from(rows.join(""), Number)
}

/** Every outcome of the search for `{date, level}`, at most `attemptCountMax` of them. */
export function attemptsOf({date, level, attemptCountMax}) {
  const outcomes = []
  let search = sudoku.startSearch({date, level})

  for (let attempt = 0; attempt < attemptCountMax; attempt += 1) {
    const outcome = sudoku.attemptPuzzle(search)
    outcomes.push(outcome)

    if (outcome.kind !== AttemptKind.missed) {
      return outcomes
    }

    search = outcome.search
  }

  expect.unreachable("the attempts went past their bound")
  return outcomes
}

/** A stored game of `givens` that nothing was entered in. */
export function untouched(givens) {
  const notes = Array.from(givens, emptyNotes)
  return {givens, digits: givens, notes, history: [], elapsedMs: 0}
}

function emptyNotes() {
  return 0
}

/** `game` as text storage gives it back. */
export function stored(game) {
  const fields = {
    givens: Array.from(game.givens),
    digits: Array.from(game.digits),
    notes: Array.from(game.notes),
    history: Array.from(game.history),
    elapsedMs: game.elapsedMs
  }
  const text = JSON.stringify(fields)
  return JSON.parse(text)
}

/** The game of an accepted `outcome`. */
export function accepted(outcome) {
  expect(outcome.kind).toBe(sudoku.OutcomeKind.accepted)
  return outcome.game
}
