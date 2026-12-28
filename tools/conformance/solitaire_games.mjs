// The games the Solitaire cases share: a fixture's cards and moves as the
// binding takes them, a game at its start, and a game after a case's steps. A
// fixture writes a card as its rank and suit, a column as its face-down cards, a
// bar, and its face-up ones, and a move as the pile it takes from and the pile
// it goes to, `c1:2>c4` for the last two cards of the column 1.

import {expect} from "vitest"
import {fixtureNumber} from "./fixtures.mjs"
import {solitaire} from "./webassembly_games.mjs"

const {MoveKind, OutcomeKind, PileKind, PlayRefusal, Suit} = solitaire
const RANKS = Object.freeze(["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"])
const SUIT_LETTERS = Object.freeze(["S", "H", "C", "D"])
const SUITS = Object.freeze({S: Suit.spades, H: Suit.hearts, C: Suit.clubs, D: Suit.diamonds})

// Every card as a fixture writes it, by its number.
const CARD_TEXTS = SUIT_LETTERS.flatMap(suitCards)

function suitCards(letter) {
  return Array.from(RANKS, (rank) => rank + letter)
}

function cardOf(text) {
  return CARD_TEXTS.indexOf(text)
}

/** The words of a fixture's `text`, none for an empty one. */
export function wordsOf(text) {
  return text.split(" ").filter(isWritten)
}

function isWritten(word) {
  return word !== ""
}

/** The numbers of the cards a fixture's `text` writes. */
export function cardsOf(text) {
  const words = wordsOf(text)
  return Uint8Array.from(words, cardOf)
}

function cardsOfColumn(text) {
  return cardsOf(text.replace("|", " "))
}

/** The deal of a fixture's start. */
export function dealOf({columns, stock}) {
  const piles = [...Array.from(columns, cardsOfColumn), cardsOf(stock)]
  const cards = Array.from(piles, listed)
  return Uint8Array.from(cards.flat())
}

function listed(column) {
  return Array.from(column)
}

/** A stored game of `deal` after the moves of `codes`. */
export function storedGame({deal, codes, elapsedMs}) {
  return {deal: Array.from(deal), moves: Array.from(codes), elapsedMs}
}

/** `game` as text storage gives it back. */
export function stored(game) {
  const fields = storedGame({deal: game.deal, codes: game.moves, elapsedMs: game.elapsedMs})
  const text = JSON.stringify(fields)
  return JSON.parse(text)
}

/** The game of an accepted `outcome`. */
export function accepted(outcome) {
  expect(outcome.kind).toBe(OutcomeKind.accepted)
  return outcome.game
}

/** The game of a fixture's start before its first step. */
export function startGame(start) {
  const deal = dealOf(start)

  if (start.elapsedMs === undefined) {
    return solitaire.newGame(deal)
  }

  const fields = storedGame({deal, codes: [], elapsedMs: start.elapsedMs})
  return accepted(solitaire.readStored(fields))
}

function sourceOf(text) {
  if (text === "w") {
    return {kind: PileKind.waste}
  }

  if (text.startsWith("c")) {
    const [column, cardCount = "1"] = text.slice(1).split(":")
    return {kind: PileKind.column, column: Number(column), cardCount: Number(cardCount)}
  }

  return {kind: PileKind.foundation, suit: SUITS[text]}
}

function targetOf(text) {
  if (text.startsWith("c")) {
    return {kind: PileKind.column, column: Number(text.slice(1))}
  }

  return {kind: PileKind.foundation, suit: SUITS[text]}
}

/** The move a fixture's `text` writes. */
export function moveOf(text) {
  if (text === "stock") {
    return {kind: MoveKind.turnStock}
  }

  if (text === "over") {
    return {kind: MoveKind.turnWasteOver}
  }

  const [source, target] = text.split(">")
  return {kind: MoveKind.carry, source: sourceOf(source), target: targetOf(target)}
}

// The calls a step writes out, in order.
function callsOf(step) {
  const nowMs = fixtureNumber(step.at)

  switch (step.do) {
    case "play":
      return Array.from(wordsOf(step.moves), (text) => (game) => solitaire.play(game, {move: moveOf(text), nowMs}))
    case "undo":
      return [(game) => solitaire.undo(game, nowMs)]
    case "tick":
      return [(game) => solitaire.tick(game, nowMs)]
    case "pause":
      return [(game) => solitaire.pause(game, nowMs)]
    case "resume":
      return [(game) => solitaire.resume(game, nowMs)]
    default:
      return expect.unreachable(`no step is named ${step.do}`)
  }
}

function repeatedCallsOf(step) {
  const {times = 1} = step
  return Array.from({length: times}, () => callsOf(step)).flat()
}

/** What the last call of `step` answers for `game`; the calls before it must be accepted. */
export function stepped(game, step) {
  const calls = repeatedCallsOf(step)
  const last = calls.pop()
  let before = game

  for (const call of calls) {
    before = accepted(call(before))
  }

  return {before, outcome: last(before)}
}

/** The game after `steps`, the last call of each refused where the case says so and nowhere else. */
export function playedGame({start, steps}) {
  let game = start

  for (const step of steps) {
    const {before, outcome} = stepped(game, step)

    if (step.refusal === undefined) {
      game = accepted(outcome)
    } else {
      expect(outcome).toStrictEqual({kind: OutcomeKind.refused, reason: PlayRefusal[step.refusal]})
      game = before
    }
  }

  return game
}

function columnPile(text) {
  const [faceDown, faceUp] = text.split("|")
  return {faceDownCount: wordsOf(faceDown).length, faceUpCards: cardsOf(faceUp)}
}

function countOf(foundations, letter) {
  if (foundations[letter] === undefined) {
    return 0
  }

  return foundations[letter]
}

/** The piles a case expects: its `start`'s, with those `expected` names in their place. */
export function expectedPiles({start, expected}) {
  const {columns = {}, waste = "", stock = start.stock, foundations = {}} = expected
  const texts = Object.assign(Array.from(start.columns), columns)
  const counts = Array.from(SUIT_LETTERS, (letter) => countOf(foundations, letter))
  return {
    columns: Array.from(texts, columnPile),
    waste: cardsOf(waste),
    stockCount: wordsOf(stock).length,
    foundationCounts: Uint8Array.from(counts)
  }
}
