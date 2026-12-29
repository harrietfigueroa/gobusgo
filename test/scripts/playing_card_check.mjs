// Checks the cards the games share: the suit, the rank, and the spoken name of
// a card by its number, and the cards of a stored record as text. The cards and
// the texts are written out by hand. Run it with
// `node test/scripts/playing_card_check.mjs`; it exits non-zero on the first
// case that differs.

import {deepStrictEqual, strictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {SUITS, cardName, suitAndRankOf} from "../../assets/js/playing_card.js"
import {cardsOf, textOfCards} from "../../assets/js/playing_card_record_text.js"

const CARD_COUNT = 52
const DIGIT_COUNT = 64
const NO_NUMBER = -1
const DECK_TEXT = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
const ACE_OF_SPADES = 0
const KING_OF_DIAMONDS = 51
const BEFORE_FIRST = -1
const HALF = 0.5
const REPEATED_CARDS = Object.freeze([KING_OF_DIAMONDS, ACE_OF_SPADES, KING_OF_DIAMONDS])
const REPEATED_TEXT = "zAz"

function numbered(_value, index) {
  return index
}

function writeCardPastDigits() {
  textOfCards([DIGIT_COUNT])
}

const cardCases = [
  {card: ACE_OF_SPADES, suit: "spades", rank: 0, name: "Ace of spades"},
  {card: 9, suit: "spades", rank: 9, name: "10 of spades"},
  {card: 12, suit: "spades", rank: 12, name: "King of spades"},
  {card: 13, suit: "hearts", rank: 0, name: "Ace of hearts"},
  {card: 23, suit: "hearts", rank: 10, name: "Jack of hearts"},
  {card: 24, suit: "hearts", rank: 11, name: "Queen of hearts"},
  {card: 33, suit: "clubs", rank: 7, name: "8 of clubs"},
  {card: KING_OF_DIAMONDS, suit: "diamonds", rank: 12, name: "King of diamonds"}
]

for (const {card, suit, rank, name} of cardCases) {
  const read = suitAndRankOf(card)
  strictEqual(SUITS[read.suitIndex], suit, `the suit of the card ${card}`)
  strictEqual(read.rank, rank, `the rank of the card ${card}`)
  strictEqual(cardName(card), name, `the name of the card ${card}`)
}

for (const card of [BEFORE_FIRST, CARD_COUNT, HALF, "0"]) {
  throws(() => suitAndRankOf(card), AssertionError, `a deck has no card ${card}`)
}

const deck = Array.from({length: CARD_COUNT}, numbered)
strictEqual(textOfCards(deck), DECK_TEXT, "the cards of a deck are a character each")
deepStrictEqual(cardsOf(DECK_TEXT), deck, "and are read back")
strictEqual(textOfCards(REPEATED_CARDS), REPEATED_TEXT, "a card can come twice")
deepStrictEqual(cardsOf(REPEATED_TEXT), Array.from(REPEATED_CARDS), "and is read back twice")
strictEqual(textOfCards([]), "", "no cards have no text")
deepStrictEqual(cardsOf(""), [], "which reads as none")
deepStrictEqual(cardsOf("A?é"), [0, NO_NUMBER, NO_NUMBER], "a character that is no digit is no card")
throws(writeCardPastDigits, {message: /one digit/}, "a card past the digits")

console.log("playing card: all cases pass")
