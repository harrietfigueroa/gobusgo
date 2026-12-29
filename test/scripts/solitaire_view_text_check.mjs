// Checks the words of Solitaire's view: the name of each card, pile, and column,
// what a screen reader is told of the difference between two boards, and why a
// move is refused. The boards are written out by hand. Run it with
// `node test/scripts/solitaire_view_text_check.mjs`; it exits non-zero on the
// first case that differs.

import {notStrictEqual, ok, strictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {SolitairePhase, SolitaireRefusal, SolitaireStateKind, SolitaireSuit} from "../../assets/js/games_messages.js"
import {PlaceKind} from "../../assets/js/solitaire_board.js"
import {cardName, columnName, movedText, newDealText, placeName, refusalText, undoneText, wonText} from "../../assets/js/solitaire_view_text.js"

const COLUMN_COUNT = 7
const ACE_OF_SPADES = 0
const TWO_OF_SPADES = 1
const TEN_OF_SPADES = 9
const KING_OF_SPADES = 12
const THREE_OF_HEARTS = 15
const NINE_OF_HEARTS = 21
const JACK_OF_HEARTS = 23
const QUEEN_OF_HEARTS = 24
const EIGHT_OF_CLUBS = 33
const KING_OF_DIAMONDS = 51
const STOCK = Object.freeze({kind: PlaceKind.stock})
const TWO_SPADES = Object.freeze(Object.values({spades: 2, hearts: 0, clubs: 0, diamonds: 0}))

function boardOf({columns = {}, waste = [], stockCount = 0, foundationCounts = [0, 0, 0, 0], ...rest} = {}) {
  const every = []

  for (let index = 0; index < COLUMN_COUNT; index += 1) {
    every.push({faceDownCount: 0, faceUpCards: [], ...columns[index]})
  }

  return {kind: SolitaireStateKind.board, phase: SolitairePhase.running, columns: every, waste, stockCount, foundationCounts, ...rest}
}

const cardCases = [
  {card: ACE_OF_SPADES, text: "Ace of spades"},
  {card: TEN_OF_SPADES, text: "10 of spades"},
  {card: JACK_OF_HEARTS, text: "Jack of hearts"},
  {card: QUEEN_OF_HEARTS, text: "Queen of hearts"},
  {card: EIGHT_OF_CLUBS, text: "8 of clubs"},
  {card: KING_OF_DIAMONDS, text: "King of diamonds"}
]

for (const {card, text} of cardCases) {
  strictEqual(cardName(card), text, `the card ${card}`)
}

throws(() => cardName(KING_OF_DIAMONDS + 1), AssertionError, "a deck has no card past the king of diamonds")

const named = boardOf({
  columns: {2: {faceDownCount: 2, faceUpCards: [KING_OF_SPADES, QUEEN_OF_HEARTS]}, 3: {faceDownCount: 1, faceUpCards: [EIGHT_OF_CLUBS]}},
  waste: [TEN_OF_SPADES, NINE_OF_HEARTS],
  stockCount: 24,
  foundationCounts: [1, 0, 0, 0]
})
const placeCases = [
  {place: {kind: PlaceKind.card, card: QUEEN_OF_HEARTS}, text: "Queen of hearts, column 3"},
  {place: {kind: PlaceKind.card, card: NINE_OF_HEARTS}, text: "9 of hearts, from the deck"},
  {place: {kind: PlaceKind.card, card: ACE_OF_SPADES}, text: "Ace of spades, spades pile"},
  {place: {kind: PlaceKind.foundation, suit: SolitaireSuit.diamonds}, text: "Empty diamonds pile"},
  {place: {kind: PlaceKind.column, column: 0}, text: "Empty column 1"},
  {place: STOCK, text: "Turn a card, 24 left"},
  {place: STOCK, board: {...named, stockCount: 0}, text: "Turn the deck over"},
  {place: STOCK, board: {...named, stockCount: 0, waste: []}, text: "Empty deck"}
]

for (const {place, board = named, text} of placeCases) {
  strictEqual(placeName({board, place}), text, `a place reads ${text}`)
}

throws(() => placeName({board: named, place: {kind: PlaceKind.card, card: JACK_OF_HEARTS}}), AssertionError, "a card that is not on the board has no place to name")
strictEqual(columnName({board: named, column: 0}), "Column 1", "a column with nothing face down")
strictEqual(columnName({board: named, column: 2}), "Column 3, 2 cards face down", "a column counts its cards face down")
strictEqual(columnName({board: named, column: 3}), "Column 4, 1 card face down", "and one alone")

// Each change with what is said of it, and of the undo that takes it back.
const changeCases = [
  {
    name: "a card goes to a column and leaves one empty",
    before: boardOf({columns: {0: {faceUpCards: [QUEEN_OF_HEARTS]}, 1: {faceUpCards: [KING_OF_SPADES]}}}),
    after: boardOf({columns: {1: {faceUpCards: [KING_OF_SPADES, QUEEN_OF_HEARTS]}}}),
    text: "Queen of hearts moved to column 2.",
    undone: "Undone: Queen of hearts is back in column 1."
  },
  {
    name: "several cards go to a column and turn one up",
    before: boardOf({columns: {0: {faceDownCount: 2, faceUpCards: [TEN_OF_SPADES, NINE_OF_HEARTS, EIGHT_OF_CLUBS]}, 1: {faceUpCards: [JACK_OF_HEARTS]}}}),
    after: boardOf({columns: {0: {faceDownCount: 1, faceUpCards: [ACE_OF_SPADES]}, 1: {faceUpCards: [JACK_OF_HEARTS, TEN_OF_SPADES, NINE_OF_HEARTS, EIGHT_OF_CLUBS]}}}),
    text: "10 of spades and 2 more cards moved to column 2. Ace of spades turned up in column 1.",
    undone: "Undone: 10 of spades and 2 more cards are back in column 1."
  },
  {
    name: "two cards go to a column",
    before: boardOf({columns: {0: {faceUpCards: [TEN_OF_SPADES, NINE_OF_HEARTS]}, 1: {faceUpCards: [JACK_OF_HEARTS]}}}),
    after: boardOf({columns: {1: {faceUpCards: [JACK_OF_HEARTS, TEN_OF_SPADES, NINE_OF_HEARTS]}}}),
    text: "10 of spades and 1 more card moved to column 2.",
    undone: "Undone: 10 of spades and 1 more card are back in column 1."
  },
  {
    name: "a card goes to its foundation and turns one up",
    before: boardOf({columns: {4: {faceDownCount: 1, faceUpCards: [TWO_OF_SPADES]}}, foundationCounts: [1, 0, 0, 0]}),
    after: boardOf({columns: {4: {faceUpCards: [KING_OF_DIAMONDS]}}, foundationCounts: TWO_SPADES}),
    text: "2 of spades moved to the spades pile. King of diamonds turned up in column 5.",
    undone: "Undone: 2 of spades is back in column 5."
  },
  {
    name: "a foundation's card goes back to a column",
    before: boardOf({columns: {4: {faceUpCards: [THREE_OF_HEARTS]}}, foundationCounts: TWO_SPADES}),
    after: boardOf({columns: {4: {faceUpCards: [THREE_OF_HEARTS, TWO_OF_SPADES]}}, foundationCounts: [1, 0, 0, 0]}),
    text: "2 of spades moved to column 5.",
    undone: "Undone: 2 of spades is back in the spades pile."
  },
  {
    name: "the waste's card goes to a column",
    before: boardOf({columns: {1: {faceUpCards: [JACK_OF_HEARTS]}}, waste: [KING_OF_SPADES, TEN_OF_SPADES]}),
    after: boardOf({columns: {1: {faceUpCards: [JACK_OF_HEARTS, TEN_OF_SPADES]}}, waste: [KING_OF_SPADES]}),
    text: "10 of spades moved to column 2.",
    undone: "Undone: 10 of spades is back beside the deck."
  },
  {
    name: "a card is turned",
    before: boardOf({stockCount: 3, waste: [KING_OF_SPADES]}),
    after: boardOf({stockCount: 2, waste: [KING_OF_SPADES, NINE_OF_HEARTS]}),
    text: "9 of hearts turned from the deck.",
    undone: "Undone: 9 of hearts is back in the deck."
  },
  {
    name: "the waste is turned over",
    before: boardOf({waste: [KING_OF_SPADES, NINE_OF_HEARTS]}),
    after: boardOf({stockCount: 2}),
    text: "The deck is turned over.",
    undone: "Undone: the deck is turned back."
  }
]

for (const {name, before, after, text, undone} of changeCases) {
  strictEqual(movedText({before, after}), text, name)
  strictEqual(undoneText({before: after, after: before}), undone, `${name}, undone`)
}

// Every refusal has words of its own.
{
  const texts = new Set()

  for (const reason of Object.values(SolitaireRefusal)) {
    const text = refusalText(reason)
    ok(text.endsWith("."), `the refusal ${reason} is a sentence`)
    ok(!texts.has(text), `the refusal ${reason} has words of its own`)
    texts.add(text)
  }

  strictEqual(refusalText(SolitaireRefusal.notKing), "An empty column takes a king.", "an empty column")
  strictEqual(refusalText(SolitaireRefusal.doesNotFollow), "A column takes a card one lower and of the other color.", "a column with cards")
  throws(() => refusalText("tired"), AssertionError, "an unknown reason has none")
}

strictEqual(wonText({elapsedMs: 254_000}), "Solved in 4:14", "a win says its time")
strictEqual(newDealText({isDealQuestioned: false}), "New deal", "the button that deals")
notStrictEqual(newDealText({isDealQuestioned: true}), newDealText({isDealQuestioned: false}), "asks once more")
strictEqual(newDealText({isDealQuestioned: true}), "End this game?", "in a started game")
