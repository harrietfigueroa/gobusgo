// Times Sudoku through the games' WebAssembly binding and prints each time: the
// search for the hard puzzle of a date, which one call per attempt makes, and
// the reading back of a stored game with a full undo history. Firefox and
// WebKit give a page a clock of whole milliseconds, so a repeated call is timed
// as the mean of many runs between two clock reads. It fetches nothing.

import {expect, test} from "vitest"
import {commands} from "vitest/browser"
import {accepted, attemptsOf, stored} from "../sudoku_games.mjs"
import {sudoku} from "../webassembly_games.mjs"

// Found on its seventh attempt.
const HARD = Object.freeze({date: "2026-12-28", level: sudoku.Level.hard, attemptCountMax: 60})
const HISTORY_COUNT = 500
const RUN_COUNT = 50
const MILLISECOND_DIGITS = 2

function hardPuzzle() {
  const outcomes = attemptsOf(HARD)
  const {kind, puzzle} = outcomes[outcomes.length - 1]
  expect(kind).toBe(sudoku.AttemptKind.found)
  return puzzle
}

// The stored game of `givens` with a note written and taken out until the undo
// history is full.
function storedGame(givens) {
  const cell = givens.indexOf(0)
  const paused = sudoku.newGame(givens)
  let game = accepted(sudoku.resume(paused, 0))

  for (let nowMs = 1; nowMs <= HISTORY_COUNT; nowMs += 1) {
    game = accepted(sudoku.toggleNote(game, {cell, digit: 1, nowMs}))
  }

  return stored(game)
}

async function report(name, call) {
  const firstStartMs = performance.now()
  call()
  const firstMs = performance.now() - firstStartMs
  const startMs = performance.now()

  for (let run = 0; run < RUN_COUNT; run += 1) {
    call()
  }

  const meanMs = (performance.now() - startMs) / RUN_COUNT
  const times = `first call ${firstMs.toFixed(MILLISECOND_DIGITS)} ms, then a mean of ${meanMs.toFixed(MILLISECOND_DIGITS)} ms over ${RUN_COUNT} runs`
  await commands.reportMeasurement(`sudoku: ${name}, ${navigator.userAgent}: ${times}`)
}

async function measureSearch() {
  await report("a hard puzzle of 7 attempts", hardPuzzle)
}

async function measureStored() {
  const {givens} = hardPuzzle()
  const fields = storedGame(givens)
  await report("a stored game with 500 changes", () => accepted(sudoku.readStored(fields)))
}

// The first test to run in each browser, so its first call finds the module
// not yet optimized, as a rider's first game does.
test("a hard puzzle's search", measureSearch)

test("a stored game read back", measureStored)
