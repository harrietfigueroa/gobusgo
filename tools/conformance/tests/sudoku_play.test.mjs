// Checks the play of a Sudoku puzzle through the games' WebAssembly binding
// against the shared cases: each reads a stored game back, plays its steps, and
// compares the whole game with the cells, the time, and the phase the case
// gives. The stored games and the calls refused are checked the same way, and
// so are the values JavaScript alone can hand over.

import {describe, expect, test} from "vitest"
import {fixtureJson, fixtureNumber} from "../fixtures.mjs"
import {accepted, cellsOf, stored, untouched} from "../sudoku_games.mjs"
import {AssertionError, sudoku} from "../webassembly_games.mjs"

const cases = await fixtureJson("games/sudoku_play.json")
const {OutcomeKind, Phase, PlayRefusal, StoredRefusal} = sudoku
const TABLES = ["digits", "notes", "erasures", "undone", "repeats", "solves", "clocks"]
const played = TABLES.flatMap((table) => cases[table])

function storedStart(name) {
  const {givens, digits, elapsedMs} = cases.starts[name]
  const cells = cellsOf(givens)
  return {...untouched(cells), digits: cellsOf(digits), elapsedMs}
}

function startGame(name) {
  const outcome = sudoku.readStored(storedStart(name))
  return accepted(outcome)
}

function stepped(game, step) {
  const nowMs = fixtureNumber(step.at)
  const {cell, digit} = step

  switch (step.do) {
    case "resume":
      return sudoku.resume(game, nowMs)
    case "pause":
      return sudoku.pause(game, nowMs)
    case "tick":
      return sudoku.tick(game, nowMs)
    case "undo":
      return sudoku.undo(game, nowMs)
    case "digit":
      return sudoku.enterDigit(game, {cell, digit, nowMs})
    case "note":
      return sudoku.toggleNote(game, {cell, digit, nowMs})
    case "erase":
      return sudoku.erase(game, {cell, nowMs})
    default:
      return expect.unreachable(`no step is named ${step.do}`)
  }
}

// The game after a case's steps, each of which must be refused where the case
// says so and nowhere else.
function playedGame({start, steps}) {
  let game = startGame(start)

  for (const step of steps) {
    const outcome = stepped(game, step)

    if (step.refusal === undefined) {
      game = accepted(outcome)
    } else {
      expect(outcome).toStrictEqual({kind: OutcomeKind.refused, reason: PlayRefusal[step.refusal]})
    }
  }

  return game
}

function noteBits(digits) {
  let bits = 0

  for (const digit of digits) {
    bits += 2 ** (digit - 1)
  }

  return bits
}

function edit(fields, {field, value, index, length, change, times}) {
  if (field === "elapsedMs") {
    return {...fields, elapsedMs: fixtureNumber(value)}
  }

  if (length !== undefined) {
    const padded = [...fields[field], ...new Array(length).fill(0)]
    return {...fields, [field]: padded.slice(0, length)}
  }

  if (change !== undefined) {
    const changes = Array.from({length: times}, () => change)
    return {...fields, [field]: changes.flat()}
  }

  return {...fields, [field]: fields[field].with(index, fixtureNumber(value))}
}

// A game with a digit, a note, and a running clock.
function openGame() {
  const start = startGame("fresh")
  const running = accepted(sudoku.resume(start, 0))
  const filled = accepted(sudoku.enterDigit(running, {cell: 0, digit: 3, nowMs: 100}))
  return accepted(sudoku.toggleNote(filled, {cell: 8, digit: 9, nowMs: 200}))
}

// Values of a stored game that JSON holds and a game's columns do not.
const freshStored = storedStart("fresh")
const readBoards = cases.storedBoards.filter(({refusal}) => refusal === null)
const refusedBoards = cases.storedBoards.filter(({refusal}) => refusal !== null)
const refusedStoredValues = [
  {name: "null", value: null},
  {name: "text", value: "a game"},
  {name: "a list", value: []},
  {name: "no column", value: {}},
  {name: "a column that is text", value: {...freshStored, givens: "0".repeat(81)}},
  {name: "a column that is an object", value: {...freshStored, notes: {0: 1}}},
  {name: "no history", value: {...freshStored, history: undefined}}
]
const outOfBoundsStoredValues = [
  {name: "a digit that is text", value: {...freshStored, digits: freshStored.digits.with(0, "3")}},
  {name: "a digit that is null", value: {...freshStored, digits: freshStored.digits.with(0, null)}},
  {name: "a time that is text", value: {...freshStored, elapsedMs: "0"}},
  {name: "no time", value: {...freshStored, elapsedMs: undefined}}
]

// Games no call returns, by the field changed.
const refusedGames = [
  {name: "givens as a plain list", change: {givens: Array.from(startGame("fresh").givens)}, failure: "binding: the givens are an [object Array], not an [object Uint8Array]"},
  {name: "notes as bytes", change: {notes: new Uint8Array(81)}, failure: "binding: the notes are an [object Uint8Array], not an [object Uint16Array]"},
  {name: "digits one cell short", change: {digits: new Uint8Array(80)}, failure: "sudoku play: the digits hold a number for each of 81 cells: 80"},
  {name: "a history cut inside a change", change: {history: new Uint16Array(4)}, failure: "binding: a history of 4 numbers is cut inside a change"},
  {name: "a history of a cell past a byte", change: {history: Uint16Array.of(256, 0, 0)}, failure: "binding: a history's cell or digit fits a byte: 256"},
  {name: "no time of the last tick", change: {tickedAtMs: undefined}, failure: "tickedAtMs undefined is not a number"},
  {name: "a time played that is text", change: {elapsedMs: "0"}, failure: "elapsedMs 0 is not a number"}
]

const refusedEntries = [
  {name: "a cell that is text", entry: {cell: "0", digit: 1, nowMs: 300}, failure: "cell 0 is not a number"},
  {name: "a cell with a fraction", entry: {cell: 0.5, digit: 1, nowMs: 300}, failure: "binding: cell 0.5 is not a count"},
  {name: "a negative digit", entry: {cell: 0, digit: -1, nowMs: 300}, failure: "binding: digit -1 is not a count"},
  {name: "no time", entry: {cell: 0, digit: 1}, failure: "nowMs undefined is not a number"}
]

describe("sudoku play", () => {
  test("the most a clock moves in one call", () => {
    expect(sudoku.TICK_MS_MAX).toBe(cases.tickMsMax)
  })

  test.for(played)("$name", ({start, steps, expected}) => {
    const before = startGame(start)
    const digits = before.digits.slice()
    const notes = before.notes.slice()

    for (const {cell, digit, notes: noted} of expected.cells) {
      digits[cell] = digit
      notes[cell] = noteBits(noted)
    }

    const game = playedGame({start, steps})
    expect(game).toMatchObject({givens: before.givens, digits, notes, elapsedMs: expected.elapsedMs})
    expect(sudoku.phase(game)).toBe(Phase[expected.phase])
  })

  test.for(cases.repeats)("the repeated cells: $name", ({start, steps, expected}) => {
    const game = playedGame({start, steps})
    expect(sudoku.repeatedCells(game)).toStrictEqual(Uint8Array.from(expected.repeated))
  })

  test("a new game is the stored game nothing was entered in", () => {
    const start = startGame("fresh")
    expect(sudoku.newGame(start.givens)).toStrictEqual(start)
  })

  test("a call leaves the game it is given as it was", () => {
    const game = openGame()
    const before = structuredClone(game)
    const undone = sudoku.undo(game, 300)
    expect(undone.kind).toBe(OutcomeKind.accepted)
    expect(game).toStrictEqual(before)
  })

  test("a game copied between threads plays on", () => {
    const game = openGame()
    const copy = structuredClone(game)
    const undone = sudoku.undo(game, 300)
    const copyUndone = sudoku.undo(copy, 300)
    expect(copyUndone).toStrictEqual(undone)
  })

  test("a stored game reads back with its history and its clock stopped", () => {
    const game = openGame()
    const fields = stored(game)
    const read = accepted(sudoku.readStored(fields))
    expect(read).toStrictEqual({...game, tickedAtMs: null})
  })

  test.for(readBoards)("stored givens: $name", ({givens}) => {
    const cells = cellsOf(givens)
    const outcome = sudoku.readStored(untouched(cells))
    expect(outcome.kind).toBe(OutcomeKind.accepted)
  })

  test.for(refusedBoards)("refused stored givens: $name", ({givens, refusal}) => {
    const cells = cellsOf(givens)
    const outcome = sudoku.readStored(untouched(cells))
    expect(outcome).toStrictEqual({kind: OutcomeKind.refused, reason: StoredRefusal[refusal]})
  })

  test.for(cases.storedRefusals)("refused stored game: $name", ({edits, refusal}) => {
    const fields = edits.reduce(edit, storedStart("fresh"))
    const outcome = sudoku.readStored(fields)
    expect(outcome).toStrictEqual({kind: OutcomeKind.refused, reason: StoredRefusal[refusal]})
  })

  test.for(refusedStoredValues)("refused stored value: $name", ({value}) => {
    const outcome = sudoku.readStored(value)
    expect(outcome).toStrictEqual({kind: OutcomeKind.refused, reason: StoredRefusal.invalidShape})
  })

  test.for(outOfBoundsStoredValues)("refused stored value: $name", ({value}) => {
    const outcome = sudoku.readStored(value)
    expect(outcome).toStrictEqual({kind: OutcomeKind.refused, reason: StoredRefusal.outOfBounds})
  })

  test.for(cases.failures)("refused: $name", ({steps, failing, failure}) => {
    const game = playedGame({start: "fresh", steps})
    const call = () => stepped(game, failing)
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  test.for(refusedGames)("refused: $name", ({change, failure}) => {
    const game = {...startGame("fresh"), ...change}
    const call = () => sudoku.phase(game)
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  test.for(refusedEntries)("refused: $name", ({entry, failure}) => {
    const call = () => sudoku.enterDigit(openGame(), entry)
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })
})
