// How Solitaire's view reads a board the games' worker sent: which pile a card
// is in, which cards lie on it, and what of a pile a rider can reach. Everything
// here is pure, and nothing here says which card can be lifted or where one can
// go, which are the worker's to say.

import {assertCondition, unreachable} from "#core/assert.js"
import {SOLITAIRE_RANK_COUNT, SolitairePileKind, SolitaireSuit} from "./games_messages.js"

/**
 * A place on the board: `{kind: card, card}`, a card that lies face up, or a
 * pile, written as a move writes its ends, with `{kind: stock}` beside them.
 * `{kind: none}` is no place.
 */
export const PlaceKind = Object.freeze({...SolitairePileKind, stock: "stock", card: "card", none: "none"})

export const NO_PLACE = Object.freeze({kind: PlaceKind.none})
export const STOCK_PLACE = Object.freeze({kind: PlaceKind.stock})
export const WASTE_PLACE = Object.freeze({kind: PlaceKind.waste})

/** The suits in the order of their cards' numbers, which is that of a board's `foundationCounts`. */
export const SUITS = Object.freeze(Object.values(SolitaireSuit))

const CARD_COUNT = SUITS.length * SOLITAIRE_RANK_COUNT

/** The number of a card's suit, an index into `SUITS`, and its `rank`, 0 for the ace. */
export function suitAndRankOf(card) {
  const isWhole = Number.isSafeInteger(card)
  assertCondition(isWhole, `solitaire board: the card ${String(card)}`)
  assertCondition(card >= 0, `solitaire board: the card ${card} is in the deck`)
  assertCondition(card < CARD_COUNT, `solitaire board: the card ${card} is in the deck`)
  return {suitIndex: Math.floor(card / SOLITAIRE_RANK_COUNT), rank: card % SOLITAIRE_RANK_COUNT}
}

export function cardPlace(card) {
  return {kind: PlaceKind.card, card}
}

export function columnPlace(column) {
  return {kind: PlaceKind.column, column}
}

export function foundationPlace(suitIndex) {
  return {kind: PlaceKind.foundation, suit: SUITS[suitIndex]}
}

/** Whether two places are one. No place is the same as none. */
export function isSamePlace({place, other}) {
  if (place.kind !== other.kind) {
    return false
  }

  const isSameCard = place.card === other.card
  const isSamePile = place.suit === other.suit && place.column === other.column
  return isSameCard && isSamePile
}

/** The pile that `place` is or is in, or `NO_PLACE` for a card that lies face up nowhere on `board`. */
export function pileOf({board, place}) {
  if (place.kind !== PlaceKind.card) {
    return place
  }

  const {card} = place
  const {suitIndex, rank} = suitAndRankOf(card)

  if (board.waste.includes(card)) {
    return WASTE_PLACE
  }

  if (rank < board.foundationCounts[suitIndex]) {
    return foundationPlace(suitIndex)
  }

  for (const [column, {faceUpCards}] of board.columns.entries()) {
    if (faceUpCards.includes(card)) {
      return columnPlace(column)
    }
  }

  return NO_PLACE
}

function foundationCards({board, suit}) {
  const suitIndex = SUITS.indexOf(suit)
  const cards = []

  for (let rank = 0; rank < board.foundationCounts[suitIndex]; rank += 1) {
    cards.push(suitIndex * SOLITAIRE_RANK_COUNT + rank)
  }

  return cards
}

/** The cards that lie face up in `pile`, the top one last. */
export function cardsIn({board, pile}) {
  switch (pile.kind) {
    case PlaceKind.stock:
      return []
    case PlaceKind.waste:
      return board.waste
    case PlaceKind.foundation:
      return foundationCards({board, suit: pile.suit})
    case PlaceKind.column:
      return board.columns[pile.column].faceUpCards
    default:
      return unreachable(pile.kind, "solitaire board: a pile of unknown kind")
  }
}

/** The place of the last of `cards`, or `NO_PLACE` where there are none. */
export function topPlaceOf(cards) {
  if (cards.length === 0) {
    return NO_PLACE
  }

  return cardPlace(cards[cards.length - 1])
}

/** `card` and the cards on it, in order, or none for a card that lies face up nowhere on `board`. */
export function runFrom({board, card}) {
  const pile = pileOf({board, place: cardPlace(card)})

  if (pile.kind === PlaceKind.none) {
    return []
  }

  const cards = cardsIn({board, pile})
  return cards.slice(cards.indexOf(card))
}

/**
 * What a rider reaches at `pile`: its top card, the stock, or the empty pile
 * itself. An empty waste has nothing to reach, so the stock beside it stands in.
 */
export function controlOfPile({board, pile}) {
  const cards = cardsIn({board, pile})
  const top = topPlaceOf(cards)

  if (top.kind === PlaceKind.card) {
    return top
  }

  if (pile.kind === PlaceKind.waste) {
    return STOCK_PLACE
  }

  return pile
}

/** Whether a rider reaches `place` on `board`: any card face up in a column, and the control of every pile. */
export function isControl({board, place}) {
  const pile = pileOf({board, place})

  if (pile.kind === PlaceKind.none) {
    return false
  }

  const isInColumn = place.kind === PlaceKind.card && pile.kind === PlaceKind.column
  return isInColumn || isSamePlace({place, other: controlOfPile({board, pile})})
}

function areSameLists({list, other}) {
  if (list.length !== other.length) {
    return false
  }

  for (const [index, member] of list.entries()) {
    if (member !== other[index]) {
      return false
    }
  }

  return true
}

function isSameColumn({column, other}) {
  const isSameCount = column.faceDownCount === other.faceDownCount
  return isSameCount && areSameLists({list: column.faceUpCards, other: other.faceUpCards})
}

/** Whether two boards are of one deal and hold their cards alike. */
export function isSameTable({board, other}) {
  const isSameDeal = board.dealNumber === other.dealNumber
  const isSameStock = board.stockCount === other.stockCount
  const isSameDeck = isSameStock && areSameLists({list: board.waste, other: other.waste})
  const isSameTop = isSameDeck && areSameLists({list: board.foundationCounts, other: other.foundationCounts})
  const isSameSoFar = isSameDeal && isSameTop

  if (!isSameSoFar) {
    return false
  }

  for (const [index, column] of board.columns.entries()) {
    if (!isSameColumn({column, other: other.columns[index]})) {
      return false
    }
  }

  return true
}
