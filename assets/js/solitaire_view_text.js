// The words of Solitaire's view, from the boards the games' worker sent.
// Everything here is pure. Nothing here judges a move: what moved is read from
// two boards, and why a move was refused from the worker's reason.

import {assertCondition, unreachable} from "#core/assert.js"
import {timeText} from "./game_time_text.js"
import {SolitaireRefusal} from "./games_messages.js"
import {PlaceKind, SUITS, WASTE_PLACE, cardPlace, cardsIn, columnPlace, foundationPlace, isSamePlace, pileOf, suitAndRankOf, topPlaceOf} from "./solitaire_board.js"

/** The text that says nothing. */
export const NO_TEXT = ""

/** The line under the title: each deal is proved before it is shown. */
export const CAPTION_TEXT = "This deal can be won"

/** What is announced of a deal just made, of a game taken from another tab, and of a new deal asked for in a started game. */
export const NEW_DEAL_TEXT = "New deal."
export const CAUGHT_UP_TEXT = "The board shows newer progress from another tab."
export const QUESTION_TEXT = "Press again to end this game."

const ONE_CARD = 1
const RANK_NAMES = Object.freeze(["Ace", "2", "3", "4", "5", "6", "7", "8", "9", "10", "Jack", "Queen", "King"])

const refusalTexts = new Map([
  [SolitaireRefusal.noBoard, "The next deal is still being made."],
  [SolitaireRefusal.notAsked, `${CAUGHT_UP_TEXT} ${QUESTION_TEXT}`],
  [SolitaireRefusal.ready, "The game waits for its first move."],
  [SolitaireRefusal.running, "The game is running."],
  [SolitaireRefusal.paused, "The game is paused."],
  [SolitaireRefusal.won, "The game is won."],
  [SolitaireRefusal.emptySource, "The deck is empty."],
  [SolitaireRefusal.stockLeft, "The deck still has cards to turn."],
  [SolitaireRefusal.notFaceUp, "That card is face down."],
  [SolitaireRefusal.samePile, "The card is in that pile already."],
  [SolitaireRefusal.severalCards, "A suit's pile takes one card at a time."],
  [SolitaireRefusal.otherSuit, "That pile is for another suit."],
  [SolitaireRefusal.notNext, "A suit's pile goes up one card at a time, from the ace."],
  [SolitaireRefusal.notKing, "An empty column takes a king."],
  [SolitaireRefusal.doesNotFollow, "A column takes a card one lower and of the other color."],
  [SolitaireRefusal.nothingToUndo, "There is nothing to undo."],
  [SolitaireRefusal.historyFull, "This game has reached its most moves."]
])

/** The spoken name of `card`. */
export function cardName(card) {
  const {suitIndex, rank} = suitAndRankOf(card)
  return `${RANK_NAMES[rank]} of ${SUITS[suitIndex]}`
}

function cardCountText(count) {
  if (count === ONE_CARD) {
    return "1 card"
  }

  return `${count} cards`
}

function columnNumberText(column) {
  return `column ${column + 1}`
}

/** The name of the column at the index `column`, with how many of its cards lie face down. */
export function columnName({board, column}) {
  const {faceDownCount} = board.columns[column]
  const name = `Column ${column + 1}`

  if (faceDownCount === 0) {
    return name
  }

  return `${name}, ${cardCountText(faceDownCount)} face down`
}

function cardPlaceName({board, place}) {
  const pile = pileOf({board, place})
  const name = cardName(place.card)

  switch (pile.kind) {
    case PlaceKind.waste:
      return `${name}, from the deck`
    case PlaceKind.foundation:
      return `${name}, ${pile.suit} pile`
    case PlaceKind.column:
      return `${name}, ${columnNumberText(pile.column)}`
    default:
      return unreachable(pile.kind, `solitaire view: ${name} is on the board`)
  }
}

function stockName({stockCount, waste}) {
  if (stockCount > 0) {
    return `Turn a card, ${stockCount} left`
  }

  if (waste.length > 0) {
    return "Turn the deck over"
  }

  return "Empty deck"
}

/** The spoken name of the control at `place`: a card and where it lies, the stock and what it does, or an empty pile. */
export function placeName({board, place}) {
  switch (place.kind) {
    case PlaceKind.card:
      return cardPlaceName({board, place})
    case PlaceKind.stock:
      return stockName(board)
    case PlaceKind.foundation:
      return `Empty ${place.suit} pile`
    case PlaceKind.column:
      return `Empty ${columnNumberText(place.column)}`
    default:
      return unreachable(place.kind, "solitaire view: a control of unknown kind")
  }
}

function pileText(pile) {
  if (pile.kind === PlaceKind.foundation) {
    return `the ${pile.suit} pile`
  }

  return columnNumberText(pile.column)
}

function runText(cards) {
  const [card] = cards
  const restCount = cards.length - 1

  if (restCount === 0) {
    return cardName(card)
  }

  if (restCount === ONE_CARD) {
    return `${cardName(card)} and 1 more card`
  }

  return `${cardName(card)} and ${restCount} more cards`
}

// The cards of `pile` that lie face up in another pile of the board `before`.
function cardsBroughtTo({before, after, pile}) {
  const brought = []

  for (const card of cardsIn({board: after, pile})) {
    const source = pileOf({board: before, place: cardPlace(card)})
    const isKnown = source.kind !== PlaceKind.none
    const isBrought = isKnown && !isSamePlace({place: source, other: pile})

    if (isBrought) {
      brought.push(card)
    }
  }

  return brought
}

// The cards one change carried, with the pile they are in after it. A turn of
// the stock carries none, since its card lies face up on one of the boards only.
function carriedBetween({before, after}) {
  const piles = [WASTE_PLACE]

  for (const suitIndex of SUITS.keys()) {
    piles.push(foundationPlace(suitIndex))
  }

  for (const column of after.columns.keys()) {
    piles.push(columnPlace(column))
  }

  for (const pile of piles) {
    const cards = cardsBroughtTo({before, after, pile})

    if (cards.length > 0) {
      return {cards, pile}
    }
  }

  return {cards: [], pile: WASTE_PLACE}
}

function uncoveredText({before, after}) {
  for (const [column, {faceDownCount, faceUpCards}] of after.columns.entries()) {
    if (faceDownCount < before.columns[column].faceDownCount) {
      return ` ${cardName(faceUpCards[0])} turned up in ${columnNumberText(column)}.`
    }
  }

  return NO_TEXT
}

/** What is said of the board `after`, which one move made of the board `before`. */
export function movedText({before, after}) {
  const {cards, pile} = carriedBetween({before, after})

  if (cards.length > 0) {
    return `${runText(cards)} moved to ${pileText(pile)}.${uncoveredText({before, after})}`
  }

  if (after.stockCount > before.stockCount) {
    return "The deck is turned over."
  }

  const top = topPlaceOf(after.waste)
  assertCondition(top.kind === PlaceKind.card, "solitaire view: a turn of the stock leaves a card beside it")
  return `${cardName(top.card)} turned from the deck.`
}

function backText({cards, pile}) {
  let verb = "is"

  if (cards.length > 1) {
    verb = "are"
  }

  if (pile.kind === PlaceKind.waste) {
    return `${runText(cards)} ${verb} back beside the deck`
  }

  return `${runText(cards)} ${verb} back in ${pileText(pile)}`
}

/** What is said of the board `after`, which one undo made of the board `before`. */
export function undoneText({before, after}) {
  const carried = carriedBetween({before, after})

  if (carried.cards.length > 0) {
    return `Undone: ${backText(carried)}.`
  }

  if (after.stockCount < before.stockCount) {
    return "Undone: the deck is turned back."
  }

  const top = topPlaceOf(before.waste)
  assertCondition(top.kind === PlaceKind.card, "solitaire view: an undone turn of the stock had a card beside it")
  return `Undone: ${cardName(top.card)} is back in the deck.`
}

/** Why a move or an undo was refused, for a `reason` of `SolitaireRefusal`. */
export function refusalText(reason) {
  const text = refusalTexts.get(reason)
  assertCondition(text !== undefined, `solitaire view: a refusal for the reason ${String(reason)}`)
  return text
}

/** What a won board says of itself. */
export function wonText({elapsedMs}) {
  return `Solved in ${timeText(elapsedMs)}`
}

/** The name of the button that deals anew, which asks once more in a started game. */
export function newDealText({isDealQuestioned}) {
  if (isDealQuestioned) {
    return "End this game?"
  }

  return "New deal"
}
