// Checks the rules of Solitaire through the games' WebAssembly binding against
// the shared cases: each plays its steps from a deal and compares every pile,
// the phase, the time, and the count of moves with those the case gives. The
// stored games and the calls refused are checked the same way, and so are the
// values JavaScript alone can hand over.

import {describe, expect, test} from "vitest"
import {fixtureJson, fixtureNumber} from "../fixtures.mjs"
import {
  accepted,
  cardsOf,
  dealOf,
  expectedPiles,
  moveOf,
  playedGame,
  startGame,
  stepped,
  stored,
  storedGame
} from "../solitaire_games.mjs"
import {AssertionError, solitaire} from "../webassembly_games.mjs"

const cases = await fixtureJson("games/solitaire.json")
const {MoveKind, OutcomeKind, Phase, PileKind, PlayRefusal, StoredRefusal, Suit} = solitaire
const TABLES = ["stockTurns", "foundations", "foundationReturns", "columns", "undone", "clocks"]
const CARD_COUNT = 52
const STOCK_COUNT_FIRST = 24

const tableCases = TABLES.flatMap((table) => cases[table])
const played = Array.from(tableCases, withStart)
const liftable = Array.from(cases.liftable, withStart)
const {first} = cases.starts

function withStart({start, ...rest}) {
  return {...rest, start: cases.starts[start]}
}

function playedCase({start, steps}) {
  return playedGame({start: startGame(start), steps})
}

function playedMoves(moves) {
  return playedCase({start: first, steps: [{do: "play", moves, at: 0}]})
}

function readRefusal(value) {
  const outcome = solitaire.readStored(value)
  expect(outcome.kind).toBe(OutcomeKind.refused)
  return outcome.reason
}

function edit(fields, {field, value, index, length}) {
  if (field === "elapsedMs") {
    return {...fields, elapsedMs: fixtureNumber(value)}
  }

  if (length !== undefined) {
    const padded = [...fields[field], ...new Array(length).fill(0)]
    return {...fields, [field]: padded.slice(0, length)}
  }

  return {...fields, [field]: fields[field].with(index, fixtureNumber(value))}
}

// The code a fixture gives the move `text`.
function codeOf(text) {
  return cases.moveCodes.find(({move}) => move === text).code
}

// The codes of `count` moves that turn the stock through over and over.
function turnCodes(count) {
  const turn = codeOf("stock")
  const over = codeOf("over")
  return Array.from({length: count}, (_, index) => {
    const isPassEnd = index % (STOCK_COUNT_FIRST + 1) === STOCK_COUNT_FIRST

    if (isPassEnd) {
      return over
    }

    return turn
  })
}

// A running game that holds every change a game can.
function fullGame() {
  const fields = storedGame({deal: dealOf(first), codes: turnCodes(cases.moveCountMax), elapsedMs: 0})
  const read = accepted(solitaire.readStored(fields))
  return accepted(solitaire.resume(read, 0))
}

const open = playedMoves("c0>S stock")
const paused = accepted(solitaire.pause(open, 100))
const openPiles = solitaire.piles(open)
const won = playedCase(liftable.at(-1))
const openStored = stored(open)

// The last move of each game, whose code the game holds.
const codedMoves = [
  {moves: "stock", last: "stock"},
  {moves: `${"stock ".repeat(STOCK_COUNT_FIRST)}over`, last: "over"},
  {moves: "c0>S stock w>S", last: "w>S"},
  {moves: "stock stock stock w>c5", last: "w>c5"},
  {moves: "c0>S S>c6", last: "S>c6"},
  {moves: "c2>c1 c3>c1 c1:2>c4", last: "c1:2>c4"}
]

const frozenParts = [
  {name: "a game", part: open},
  {name: "a game's piles", part: openPiles},
  {name: "the list of columns", part: openPiles.columns},
  {name: "a column", part: openPiles.columns[0]}
]

const timedCalls = [
  {name: "undo", call: solitaire.undo},
  {name: "tick", call: solitaire.tick},
  {name: "pause", call: solitaire.pause},
  {name: "resume", call: solitaire.resume}
]

const gameCalls = [
  ...timedCalls,
  {name: "play", call: (game, nowMs) => solitaire.play(game, {move: moveOf("stock"), nowMs})},
  {name: "phase", call: solitaire.phase},
  {name: "piles", call: solitaire.piles},
  {name: "liftable cards", call: solitaire.liftableCards}
]

// Values storage can hold that no game is stored as.
const storedValues = [
  {name: "null", value: null, reason: StoredRefusal.outOfBounds},
  {name: "nothing", value: undefined, reason: StoredRefusal.outOfBounds},
  {name: "text", value: "a game", reason: StoredRefusal.outOfBounds},
  {name: "a number", value: 1, reason: StoredRefusal.outOfBounds},
  {name: "a list", value: [], reason: StoredRefusal.outOfBounds},
  {name: "no field", value: {}, reason: StoredRefusal.outOfBounds},
  {name: "a time that is text", value: {...openStored, elapsedMs: "0"}, reason: StoredRefusal.outOfBounds},
  {name: "no time", value: {...openStored, elapsedMs: undefined}, reason: StoredRefusal.outOfBounds},
  {name: "no deal", value: {...openStored, deal: undefined}, reason: StoredRefusal.invalidShape},
  {name: "a deal that is text", value: {...openStored, deal: "0".repeat(CARD_COUNT)}, reason: StoredRefusal.invalidShape},
  {name: "a deal that is an object", value: {...openStored, deal: {0: 1}}, reason: StoredRefusal.invalidShape},
  {name: "a card that is text", value: {...openStored, deal: openStored.deal.with(0, "0")}, reason: StoredRefusal.outOfBounds},
  {name: "a card that is null", value: {...openStored, deal: openStored.deal.with(0, null)}, reason: StoredRefusal.outOfBounds},
  {name: "a card that is a list", value: {...openStored, deal: openStored.deal.with(0, [0])}, reason: StoredRefusal.outOfBounds},
  {name: "no moves", value: {...openStored, moves: undefined}, reason: StoredRefusal.outOfBounds},
  {name: "moves that are text", value: {...openStored, moves: "257"}, reason: StoredRefusal.outOfBounds},
  {name: "a move that is null", value: {...openStored, moves: [null]}, reason: StoredRefusal.outOfBounds},
  {name: "a move by its name", value: {...openStored, moves: [moveOf("stock")]}, reason: StoredRefusal.outOfBounds}
]

// Games no call returns, by the field changed.
const refusedGames = [
  {name: "a deal as a plain list", change: {deal: openStored.deal}, failure: "binding: the deal's cards are an [object Array], not an [object Uint8Array]"},
  {name: "a deal one card short", change: {deal: open.deal.slice(1)}, failure: "solitaire: a deal holds 52 cards: 51"},
  {name: "a deal of one card over and over", change: {deal: new Uint8Array(CARD_COUNT)}, failure: "solitaire: a deal holds each of 52 cards once"},
  {name: "a deal with a card past the last", change: {deal: open.deal.with(0, 255)}, failure: "solitaire: a deal holds each of 52 cards once"},
  {name: "moves as a plain list", change: {moves: openStored.moves}, failure: "binding: the moves are an [object Array], not an [object Uint16Array]"},
  {name: "a code of no move", change: {moves: Uint16Array.of(0)}, failure: "solitaire: a game's moves do not follow from its deal: outOfBounds"},
  {name: "a move the rules refuse", change: {moves: Uint16Array.of(codeOf("over"))}, failure: "solitaire: a game's moves do not follow from its deal: illegalMove"},
  {name: "more moves than a game holds", change: {moves: new Uint16Array(20_001)}, failure: "solitaire: a game holds 20001 changes, more than 20000"},
  {name: "a time played that is text", change: {elapsedMs: "0"}, failure: "elapsedMs 0 is not a number"},
  {name: "a time played with a fraction", change: {elapsedMs: 0.5}, failure: "solitaire: the time played 0.5 is no whole count of milliseconds up to 360000000"},
  {name: "no time of the last tick", change: {tickedAtMs: undefined}, failure: "tickedAtMs undefined is not a number"},
  {name: "a last tick that is no number", change: {tickedAtMs: Number.NaN}, failure: "solitaire: the time NaN is not a count of milliseconds"},
  {name: "a last tick with a fraction", change: {tickedAtMs: 0.5}, failure: "solitaire: the last tick at 0.5 is at no whole millisecond"}
]

function wonAndRunningPhase() {
  return solitaire.phase({...won, tickedAtMs: 0})
}

function playPausedPastColumns() {
  const move = carry({...lastCard, column: 7}, spades)
  return solitaire.play(paused, {move, nowMs: 200})
}

function playNoMove() {
  return solitaire.play(open, {nowMs: 0})
}

function playAtText() {
  return solitaire.play(open, {move: moveOf("stock"), nowMs: "0"})
}

const waste = {kind: PileKind.waste}
const spades = {kind: PileKind.foundation, suit: Suit.spades}
const lastCard = {kind: PileKind.column, column: 0, cardCount: 1}

function carry(source, target) {
  return {kind: MoveKind.carry, source, target}
}

const refusedMoves = [
  {name: "a move of no kind", move: {}, failure: "solitaire: an unknown move: undefined"},
  {name: "a move by its code", move: codeOf("stock"), failure: "solitaire: an unknown move: undefined"},
  {name: "a source of an unknown kind", move: carry({kind: "stock"}, spades), failure: "solitaire: an unknown pile: stock"},
  {name: "a source of no suit", move: carry({kind: PileKind.foundation}, lastCard), failure: "solitaire: an unknown suit: undefined"},
  {name: "a target of an unknown suit", move: carry(waste, {kind: PileKind.foundation, suit: "S"}), failure: "solitaire: an unknown suit: S"},
  {name: "a target that is the waste", move: carry(lastCard, waste), failure: "binding: a move goes to a foundation or a column: waste"},
  {name: "a source of a column that is text", move: carry({...lastCard, column: "0"}, spades), failure: "column 0 is not a number"},
  {name: "a source of a negative column", move: carry({...lastCard, column: -1}, spades), failure: "binding: column -1 is not a count"},
  {name: "a source of a column past every count", move: carry({...lastCard, column: 256}, spades), failure: "binding: column 256 is not a count"},
  {name: "a source with no count of cards", move: carry({...lastCard, cardCount: undefined}, spades), failure: "cardCount undefined is not a number"},
  {name: "a source of half a card", move: carry({...lastCard, cardCount: 0.5}, spades), failure: "binding: cardCount 0.5 is not a count"},
  {name: "a source of a run past every count", move: carry({...lastCard, cardCount: 256}, spades), failure: "binding: cardCount 256 is not a count"},
  {name: "a target of a column with a fraction", move: carry(waste, {kind: PileKind.column, column: 0.5}), failure: "binding: column 0.5 is not a count"}
]

const refusedDeals = [
  {name: "a deal that is a plain list", deal: openStored.deal, failure: "binding: the deal's cards are an [object Array], not an [object Uint8Array]"},
  {name: "no deal", deal: undefined, failure: "binding: the deal's cards are an [object Undefined], not an [object Uint8Array]"},
  {name: "a deal of no card", deal: new Uint8Array(0), failure: "solitaire: a deal holds 52 cards: 0"},
  {name: "a deal of a card twice", deal: open.deal.with(0, open.deal[1]), failure: "solitaire: a deal holds each of 52 cards once"}
]

describe("solitaire", () => {
  test("the most a clock moves in one call", () => {
    expect(solitaire.TICK_MS_MAX).toBe(cases.tickMsMax)
  })

  test("the suits in the order of their cards, and the ranks of each", () => {
    const suits = Object.keys(Suit)
    expect(suits).toStrictEqual(["spades", "hearts", "clubs", "diamonds"])
    expect(suits.length * solitaire.RANK_COUNT).toBe(CARD_COUNT)
  })

  test("a new game holds its deal, no move, and a clock that stands", () => {
    const deal = dealOf(first)
    const game = solitaire.newGame(deal)
    expect(game).toStrictEqual({deal, moves: new Uint16Array(0), elapsedMs: 0, tickedAtMs: null})
  })

  test("a deal fills the columns and then the stock", () => {
    const deal = Uint8Array.from({length: CARD_COUNT}, (_, index) => index)
    const columns = Array.from(cases.newGame.columns, ({faceDown, faceUp}) => {
      return {faceDownCount: faceDown.length, faceUpCards: Uint8Array.of(faceUp)}
    })
    const game = solitaire.newGame(deal)
    const piles = solitaire.piles(game)
    expect(piles).toStrictEqual({columns, waste: new Uint8Array(0), stockCount: STOCK_COUNT_FIRST, foundationCounts: new Uint8Array(4)})
  })

  test.for(played)("$name", ({start, steps, expected}) => {
    const game = playedCase({start, steps})
    const phase = solitaire.phase(game)
    expect(solitaire.piles(game)).toStrictEqual(expectedPiles({start, expected}))
    expect(phase).toBe(Phase[expected.phase])
    expect(game.elapsedMs).toBe(expected.elapsedMs)
    expect(game.moves.length).toBe(expected.moveCount)
  })

  test.for(played)("stored and read back: $name", ({start, steps}) => {
    const game = playedCase({start, steps})
    const fields = stored(game)
    const read = accepted(solitaire.readStored(fields))
    expect(read).toStrictEqual({...game, tickedAtMs: null})
  })

  test.for(liftable)("the cards that can be lifted: $name", ({start, steps, cards}) => {
    const game = playedCase({start, steps})
    expect(solitaire.liftableCards(game)).toStrictEqual(cardsOf(cards))
  })

  test.for(codedMoves)("the code a game holds for $last", ({moves, last}) => {
    const game = playedMoves(moves)
    expect(game.moves.at(-1)).toBe(codeOf(last))
  })

  test.for(frozenParts)("$name is frozen", ({part}) => {
    const isFrozen = Object.isFrozen(part)
    expect(isFrozen).toBe(true)
  })

  test("a call leaves the game it is given as it was", () => {
    const game = playedMoves("c0>S stock")
    const before = structuredClone(game)
    const outcome = solitaire.undo(game, 100)
    expect(outcome.kind).toBe(OutcomeKind.accepted)
    expect(game).toStrictEqual(before)
  })

  test("a game copied between threads plays on", () => {
    const copy = structuredClone(open)
    const outcome = solitaire.undo(open, 100)
    expect(outcome.kind).toBe(OutcomeKind.accepted)
    expect(solitaire.undo(copy, 100)).toStrictEqual(outcome)
  })

  test("a full history refuses a further change", () => {
    const outcome = solitaire.play(fullGame(), {move: moveOf("stock"), nowMs: 0})
    expect(outcome).toStrictEqual({kind: OutcomeKind.refused, reason: PlayRefusal.historyFull})
  })

  test("an undo makes room in a full history", () => {
    const full = fullGame()
    const undone = accepted(solitaire.undo(full, 0))
    const outcome = solitaire.play(undone, {move: moveOf("c0>S"), nowMs: 0})
    const refilled = accepted(outcome)
    expect(refilled.moves.length).toBe(cases.moveCountMax)
  })

  test.for(cases.storedRefusals)("refused stored game: $name", ({edits, refusal}) => {
    const fields = edits.reduce(edit, openStored)
    expect(readRefusal(fields)).toBe(StoredRefusal[refusal])
  })

  test.for(cases.unknownMoveCodes)("refused stored game: $name", ({code}) => {
    const reason = readRefusal({...openStored, moves: [code]})
    expect(reason).toBe(StoredRefusal.outOfBounds)
  })

  test("a stored game with a move after its win is refused", () => {
    const fields = stored(won)
    const reason = readRefusal({...fields, moves: [...fields.moves, codeOf("stock")]})
    expect(reason).toBe(StoredRefusal.illegalMove)
  })

  test.for(storedValues)("refused stored value: $name", ({value, reason}) => {
    const refusal = readRefusal(value)
    expect(refusal).toBe(reason)
  })

  test.for(cases.failures)("refused: $name", ({steps, failing, failure}) => {
    const game = playedCase({start: first, steps})
    const call = () => stepped(game, failing)
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  test.for(refusedGames)("refused: $name", ({change, failure}) => {
    const call = () => solitaire.phase({...open, ...change})
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  test("refused: a game that is won with its clock running", () => {
    expect(wonAndRunningPhase).toThrow(new AssertionError("solitaire: the clock of a won game runs"))
  })

  test.for(gameCalls)("refused: a $name of a game whose moves its deal does not allow", ({call}) => {
    const broken = {...open, moves: Uint16Array.of(codeOf("over"))}
    const called = () => call(broken, 0)
    expect(called).toThrow(AssertionError)
    expect(called).toThrow(new AssertionError("solitaire: a game's moves do not follow from its deal: illegalMove"))
  })

  test.for(refusedMoves)("refused: $name", ({move, failure}) => {
    const call = () => solitaire.play(open, {move, nowMs: 0})
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  test("refused: a wrong move of a paused game", () => {
    expect(playPausedPastColumns).toThrow(new AssertionError("solitaire: no such column is on the table: 7"))
  })

  // Each browser words the error of a property read from `undefined` its own way.
  test("refused: no move", () => {
    expect(playNoMove).toThrow(AssertionError)
    expect(playNoMove).toThrow("binding: reading kind threw TypeError")
  })

  test("refused: a move at a time that is text", () => {
    expect(playAtText).toThrow(new AssertionError("nowMs 0 is not a number"))
  })

  test.for(refusedDeals)("refused: a new game of $name", ({deal, failure}) => {
    const call = () => solitaire.newGame(deal)
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  test.for(timedCalls)("refused: $name at a time that is text", ({call}) => {
    const timed = () => call(open, "100")
    expect(timed).toThrow(AssertionError)
    expect(timed).toThrow(new AssertionError("nowMs 100 is not a number"))
  })
})
