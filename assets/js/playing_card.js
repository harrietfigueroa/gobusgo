// The cards of a deck as the games' worker numbers them: the suit, the rank,
// and the spoken name of each. Everything here is pure.

import {assertCondition} from "#core/assert.js"
import {CARD_RANK_COUNT, CardSuit} from "./games_messages.js"

/** The suits in the order of their cards' numbers. */
export const SUITS = Object.freeze(Object.values(CardSuit))

const CARD_COUNT = SUITS.length * CARD_RANK_COUNT
const RANK_NAMES = Object.freeze(["Ace", "2", "3", "4", "5", "6", "7", "8", "9", "10", "Jack", "Queen", "King"])

/** The number of a card's suit, an index into `SUITS`, and its `rank`, 0 for the ace. */
export function suitAndRankOf(card) {
  const isWhole = Number.isSafeInteger(card)
  assertCondition(isWhole, `playing card: the card ${String(card)}`)
  assertCondition(card >= 0, `playing card: the card ${card} is in the deck`)
  assertCondition(card < CARD_COUNT, `playing card: the card ${card} is in the deck`)
  return {suitIndex: Math.floor(card / CARD_RANK_COUNT), rank: card % CARD_RANK_COUNT}
}

/** The spoken name of `card`. */
export function cardName(card) {
  const {suitIndex, rank} = suitAndRankOf(card)
  return `${RANK_NAMES[rank]} of ${SUITS[suitIndex]}`
}
