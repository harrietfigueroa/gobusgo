// Checks that a call refused 1,100 times leaves the games' binding working:
// each case makes one of its reads of a caller's value throw in JavaScript, or
// fails an assertion of the core, repeats it past the 1,024 slots of
// wasm-bindgen's table of JavaScript values, and then makes a puzzle and plays
// it. No instance keeps a game, so a game from before the failures plays on.

import {describe, expect, test} from "vitest"
import {REFUSED_CALL_COUNT, refusedCallTimeoutMs, refusedCount, revokedProxy, unwritableError} from "../repeated_failures.mjs"
import {attemptsOf} from "../sudoku_games.mjs"
import {AssertionError, sudoku} from "../webassembly_games.mjs"

const DAILY = Object.freeze({date: "2026-12-25", level: sudoku.Level.easy, attemptCountMax: 1})

function newGame() {
  const [{puzzle}] = attemptsOf(DAILY)
  return sudoku.newGame(puzzle.givens)
}

function throwingStored() {
  return {
    get givens() {
      throw unwritableError()
    }
  }
}

function detachedDigits() {
  const digits = new Uint8Array(81)
  digits.buffer.transfer()
  return digits
}

const game = newGame()

const refusedCalls = [
  {name: "a search of a revoked proxy", call: () => sudoku.startSearch(revokedProxy())},
  {name: "a search of a date String cannot write", call: () => sudoku.startSearch({date: unwritableError(), level: "easy"})},
  {name: "a search of no date", call: () => sudoku.startSearch({date: "2026-02-30", level: "easy"})},
  {name: "a stored game whose givens throw an unwritable error", call: () => sudoku.readStored(throwingStored())},
  {name: "a game that is null", call: () => sudoku.phase(null)},
  {name: "a game of a revoked proxy", call: () => sudoku.resume(revokedProxy(), 0)},
  {name: "a game whose digits were transferred away", call: () => sudoku.repeatedCells({...game, digits: detachedDigits()})},
  {name: "a time before the clock's zero", call: () => sudoku.resume(game, -1)}
]

describe("sudoku refused calls", () => {
  test.for(refusedCalls)("$name, repeated, leaves the binding working", ({call}) => {
    const count = refusedCount({call, errorClass: AssertionError})
    const again = newGame()
    const running = sudoku.resume(game, 0)

    expect(count).toBe(REFUSED_CALL_COUNT)
    expect(again).toStrictEqual(game)
    expect(running).toStrictEqual({kind: sudoku.OutcomeKind.accepted, game: {...game, tickedAtMs: 0}})
  }, refusedCallTimeoutMs)
})
