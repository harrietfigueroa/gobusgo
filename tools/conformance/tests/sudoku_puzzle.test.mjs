// Checks the Sudoku puzzles through the games' WebAssembly binding against the
// shared cases: each puzzle written out in full and the attempts it takes, the
// clues and technique of its level, and the dates and levels a search refuses.

import {describe, expect, test} from "vitest"
import {fixtureJson} from "../fixtures.mjs"
import {attemptsOf, cellsOf} from "../sudoku_games.mjs"
import {AssertionError, sudoku} from "../webassembly_games.mjs"

const cases = await fixtureJson("games/sudoku_puzzles.json")
const {attemptCountMax} = cases
const {AttemptKind, Level} = sudoku

// The hard puzzle of this date is found on its seventh attempt.
const MISSED_DATE = "2026-12-28"

function missingSearch() {
  return sudoku.startSearch({date: MISSED_DATE, level: Level.hard})
}

function isClue(digit) {
  return digit !== 0
}

// Searches JavaScript can write and no call returns.
const refusedSearches = [
  {name: "an attempt count past the last", change: {attemptCount: attemptCountMax}, failure: `sudoku puzzle: ${attemptCountMax} attempts are already made`},
  {name: "an attempt count that is text", change: {attemptCount: "0"}, failure: "attemptCount 0 is not a number"},
  {name: "a negative attempt count", change: {attemptCount: -1}, failure: "binding: attemptCount -1 is not a count"},
  {name: "a random state with a fraction", change: {randomState: 0.5}, failure: "binding: randomState 0.5 is not a count"},
  {name: "a random state past 32 bits", change: {randomState: 2 ** 32}, failure: "binding: randomState 4294967296 is not a count"},
  {name: "no random state", change: {randomState: undefined}, failure: "randomState undefined is not a number"}
]

describe("sudoku puzzles", () => {
  test("the version of the written-out puzzles", () => {
    expect(sudoku.PUZZLE_VERSION).toBe(cases.version)
  })

  test("the levels", () => {
    const levels = Array.from(cases.levels, ({level}) => level)
    expect(Object.keys(Level)).toStrictEqual(levels)
  })

  test.for(cases.puzzles)("$date $level", ({date, level, attempts, technique, givens}) => {
    const outcomes = attemptsOf({date, level, attemptCountMax})
    const cells = cellsOf(givens)
    const puzzle = {date, level, givens: Uint8Array.from(cells), technique}
    expect(outcomes.at(-1)).toStrictEqual({kind: AttemptKind.found, puzzle})
    expect(outcomes).toHaveLength(attempts)
  })

  test.for(cases.levels)("the clues of $level", ({level, clueCountMin, clueCountMax}) => {
    const {puzzle} = attemptsOf({date: MISSED_DATE, level, attemptCountMax}).at(-1)
    const clueCount = puzzle.givens.filter(isClue).length
    expect(clueCount).toBeGreaterThanOrEqual(clueCountMin)
    expect(clueCount).toBeLessThanOrEqual(clueCountMax)
  })

  test("a miss hands on the search with itself counted", () => {
    const outcome = sudoku.attemptPuzzle(missingSearch())
    expect(outcome.kind).toBe(AttemptKind.missed)
    expect(outcome.search).toMatchObject({date: MISSED_DATE, level: Level.hard, attemptCount: 1})
  })

  test("a miss on the last attempt ends the search", () => {
    const last = {...missingSearch(), attemptCount: attemptCountMax - 1}
    expect(sudoku.attemptPuzzle(last)).toStrictEqual({kind: AttemptKind.exhausted})
  })

  test.for(cases.calendarDates)("a search starts on $name", ({date}) => {
    const search = sudoku.startSearch({date, level: Level.easy})
    expect(search).toMatchObject({date, level: Level.easy, attemptCount: 0})
  })

  test.for(cases.refusedDates)("refused: $name", ({date, failure}) => {
    const failing = () => sudoku.startSearch({date, level: Level.easy})
    expect(failing).toThrow(AssertionError)
    expect(failing).toThrow(new AssertionError(failure))
  })

  test.for(cases.refusedLevels)("refused: $name", ({level, failure}) => {
    const failing = () => sudoku.startSearch({date: MISSED_DATE, level})
    expect(failing).toThrow(AssertionError)
    expect(failing).toThrow(new AssertionError(failure))
  })

  test.for(refusedSearches)("refused: $name", ({change, failure}) => {
    const search = {...missingSearch(), ...change}
    const failing = () => sudoku.attemptPuzzle(search)
    expect(failing).toThrow(AssertionError)
    expect(failing).toThrow(new AssertionError(failure))
  })
})
