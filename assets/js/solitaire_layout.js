// Where Solitaire's view stands each card and each empty pile of a board, in
// pixels from the board's top left corner, which pile a dropped card is over,
// and which place an arrow key reaches. Everything here is pure, and nothing
// here says whether a card can go where it is dropped.
//
// The board has seven places side by side in two rows. The foundations stand
// over the first four columns, the waste over the sixth, and the stock over the
// seventh.

import {assertCondition, unreachable} from "#core/assert.js"
import {SUITS} from "./playing_card.js"
import {NO_PLACE, PlaceKind, STOCK_PLACE, WASTE_PLACE, cardPlace, cardsIn, columnPlace, controlOfPile, foundationPlace, pileOf} from "./solitaire_board.js"

/** The ways an arrow key goes. */
export const Direction = Object.freeze({up: "up", down: "down", left: "left", right: "right"})

const COLUMN_COUNT = 7
const WASTE_SLOT = 5
const STOCK_SLOT = 6
const CARD_WIDTH_PX_MAX = 80
const COLUMN_GAP_PX_MIN = 3
const ROW_GAP_PX = 16
const CARD_HEIGHT_PER_WIDTH = 1.4
// How far a card stands below the one it covers. A covered card is hit where it
// shows, and 24 px is the least size of a target.
// https://www.w3.org/TR/WCAG22/#target-size-minimum — checked 2026-12-28
const FACE_UP_STEP_PX_MIN = 24
const FACE_UP_STEP_PX = 28
const FACE_UP_STEP_PER_CARD_HEIGHT = 0.285
const FACE_DOWN_STEP_PX_MIN = 4
const FACE_DOWN_STEP_PX = 12
// A waste or a foundation draws its top card and the one under it.
const PILE_CARD_COUNT_DRAWN = 2
const HALF = 0.5

// The piles over the columns, each with the index of the column it is over.
const TOP_PILES = Object.freeze(topPiles())

function topPiles() {
  const piles = []

  for (const slot of SUITS.keys()) {
    piles.push({pile: foundationPlace(slot), slot})
  }

  piles.push({pile: WASTE_PLACE, slot: WASTE_SLOT}, {pile: STOCK_PLACE, slot: STOCK_SLOT})
  return piles
}

function sizesOf(width) {
  const room = width - COLUMN_GAP_PX_MIN * (COLUMN_COUNT - 1)
  const cardWidth = Math.min(Math.floor(room / COLUMN_COUNT), CARD_WIDTH_PX_MAX)
  assertCondition(cardWidth > 0, `solitaire layout: a board ${String(width)} px wide has room for its cards`)
  const cardHeight = Math.round(cardWidth * CARD_HEIGHT_PER_WIDTH)
  return {cardWidth, cardHeight, columnStep: (width - cardWidth) / (COLUMN_COUNT - 1), columnsTop: cardHeight + ROW_GAP_PX}
}

function between({least, value, most}) {
  return Math.min(Math.max(value, least), most)
}

// The steps down a column with `room` for the tops of its covered cards. The
// cards face down close up first, since nothing on them is read or hit.
function stepsOf({column, room, cardHeight}) {
  const {faceDownCount, faceUpCards} = column
  const coveredCount = Math.max(faceUpCards.length - 1, 0)
  const faceUpStepMost = Math.max(FACE_UP_STEP_PX, Math.round(cardHeight * FACE_UP_STEP_PER_CARD_HEIGHT))
  const faceDownRoom = room - coveredCount * faceUpStepMost
  const faceDownStep = between({least: FACE_DOWN_STEP_PX_MIN, value: faceDownRoom / Math.max(faceDownCount, 1), most: FACE_DOWN_STEP_PX})
  const faceUpRoom = room - faceDownCount * faceDownStep
  const faceUpStep = between({least: FACE_UP_STEP_PX_MIN, value: faceUpRoom / Math.max(coveredCount, 1), most: faceUpStepMost})
  return {faceDownStep, faceUpStep}
}

function columnLayout({column, index, sizes, height}) {
  const {cardHeight, columnStep, columnsTop} = sizes
  const pile = columnPlace(index)
  const x = index * columnStep
  const {faceDownStep, faceUpStep} = stepsOf({column, room: height - columnsTop - cardHeight, cardHeight})
  const backs = []
  const cards = []
  const empties = []
  let y = columnsTop
  let bottom = columnsTop + cardHeight

  for (let backIndex = 0; backIndex < column.faceDownCount; backIndex += 1) {
    backs.push({pile, x, y})
    y += faceDownStep
  }

  for (const card of column.faceUpCards) {
    cards.push({card, x, y, isUnder: false})
    bottom = y + cardHeight
    y += faceUpStep
  }

  if (cards.length === 0) {
    empties.push({pile, x, y: columnsTop})
  }

  return {backs, cards, empties, bottom}
}

function topPileLayout({board, pile, x}) {
  const y = 0

  if (pile.kind === PlaceKind.stock) {
    if (board.stockCount > 0) {
      return {backs: [{pile, x, y}], cards: [], empties: []}
    }

    return {backs: [], cards: [], empties: [{pile, x, y}]}
  }

  const drawn = cardsIn({board, pile}).slice(-PILE_CARD_COUNT_DRAWN)

  if (drawn.length === 0) {
    return {backs: [], cards: [], empties: [{pile, x, y}]}
  }

  const cards = []

  for (const [index, card] of drawn.entries()) {
    cards.push({card, x, y, isUnder: index < drawn.length - 1})
  }

  return {backs: [], cards, empties: []}
}

/**
 * How `board` stands in a room of `width` and `height`: the size of a card, the
 * `width` of the board, and its `height`, which is more than the room's where
 * the longest column needs it.
 *
 * - `cards`: each card drawn face up, `{card, x, y, isUnder}`, in the order they
 *   cover each other. One that `isUnder` lies below the top card of the waste or
 *   of a foundation, and shows only while that one is lifted.
 * - `backs`: `{pile, x, y}` for each card face down on a column, the highest
 *   first, and one for a stock that has cards.
 * - `empties`: `{pile, x, y}` for each pile with no card.
 */
export function layoutOf({board, width, height}) {
  assertCondition(board.columns.length === COLUMN_COUNT, `solitaire layout: a board of ${board.columns.length} columns`)
  const sizes = sizesOf(width)
  const parts = []
  let heightNeeded = height

  for (const {pile, slot} of TOP_PILES) {
    parts.push(topPileLayout({board, pile, x: slot * sizes.columnStep}))
  }

  for (const [index, column] of board.columns.entries()) {
    const part = columnLayout({column, index, sizes, height})
    parts.push(part)
    heightNeeded = Math.max(heightNeeded, part.bottom)
  }

  const {cardWidth, cardHeight} = sizes
  return {cardWidth, cardHeight, width, height: heightNeeded, ...joined(parts)}
}

function joined(parts) {
  let whole = {cards: [], backs: [], empties: []}

  for (const {cards, backs, empties} of parts) {
    whole = {
      cards: [...whole.cards, ...cards],
      backs: [...whole.backs, ...backs],
      empties: [...whole.empties, ...empties]
    }
  }

  return whole
}

function isWithin({value, least, most}) {
  return value >= least && value <= most
}

/**
 * The foundation or the column that the middle of `card` is over once it is
 * moved by `x` and `y` from where `layout` stands it, or `NO_PLACE`. A column
 * takes in all the board below the first row, and each pile half the gap beside
 * it. The waste and the stock are no place to drop a card.
 */
export function dropPlaceOf({layout, card, x, y}) {
  const standing = layout.cards.find((drawn) => drawn.card === card)
  assertCondition(standing !== undefined, `solitaire layout: the card ${String(card)} is drawn`)
  const {columnStep, cardWidth, columnsTop} = sizesOf(layout.width)
  const middleX = standing.x + x + cardWidth * HALF
  const middleY = standing.y + y + layout.cardHeight * HALF
  const isAcross = isWithin({value: middleX, least: 0, most: layout.width})
  const isOnBoard = isAcross && isWithin({value: middleY, least: 0, most: layout.height})

  if (!isOnBoard) {
    return NO_PLACE
  }

  const slot = Math.round((middleX - cardWidth * HALF) / columnStep)

  if (middleY > columnsTop - ROW_GAP_PX * HALF) {
    return columnPlace(slot)
  }

  if (slot < SUITS.length) {
    return foundationPlace(slot)
  }

  return NO_PLACE
}

// The piles a rider reaches, from the first foundation to the last column.
function pilesInOrder(board) {
  const piles = []

  for (const {pile} of TOP_PILES) {
    const isEmptyWaste = pile.kind === PlaceKind.waste && board.waste.length === 0

    if (!isEmptyWaste) {
      piles.push(pile)
    }
  }

  for (const column of board.columns.keys()) {
    piles.push(columnPlace(column))
  }

  return piles
}

function pileBeside({board, pile, step}) {
  const piles = pilesInOrder(board)
  const names = Array.from(piles, nameOfPile)
  const index = names.indexOf(nameOfPile(pile))
  assertCondition(index >= 0, `solitaire layout: the pile ${nameOfPile(pile)} is reached`)
  return piles[(index + step + piles.length) % piles.length]
}

function nameOfPile({kind, suit, column}) {
  return [kind, suit, column].join(" ")
}

// The control over a column: that of the first pile at or past it in the row
// above, where a column can have none over it.
function placeAbove({board, column}) {
  const {pile} = TOP_PILES.find(({slot}) => slot >= column)
  return controlOfPile({board, pile})
}

function placeBelow({board, pile}) {
  const {slot} = TOP_PILES.find((top) => nameOfPile(top.pile) === nameOfPile(pile))
  const [card] = board.columns[slot].faceUpCards

  if (card === undefined) {
    return columnPlace(slot)
  }

  return cardPlace(card)
}

function placeUp({board, place, pile}) {
  if (pile.kind !== PlaceKind.column) {
    return place
  }

  const {faceUpCards} = board.columns[pile.column]
  const index = faceUpCards.indexOf(place.card)

  if (index > 0) {
    return cardPlace(faceUpCards[index - 1])
  }

  return placeAbove({board, column: pile.column})
}

function placeDown({board, place, pile}) {
  if (pile.kind !== PlaceKind.column) {
    return placeBelow({board, pile})
  }

  const {faceUpCards} = board.columns[pile.column]
  const next = faceUpCards[faceUpCards.indexOf(place.card) + 1]
  const isLast = place.kind !== PlaceKind.card || next === undefined

  if (isLast) {
    return place
  }

  return cardPlace(next)
}

/**
 * The place an arrow key reaches from `place`, a control of `board`. Left and
 * right go to the top card of the next pile, from the end of a row to the other
 * row; up and down go along a column's cards that lie face up, and between its
 * first one and the row above. Where nothing is further, it is `place` itself.
 */
export function neighborOf({board, place, direction}) {
  const pile = pileOf({board, place})
  assertCondition(pile.kind !== PlaceKind.none, `solitaire layout: the card ${String(place.card)} is on the board`)

  switch (direction) {
    case Direction.left:
      return controlOfPile({board, pile: pileBeside({board, pile, step: -1})})
    case Direction.right:
      return controlOfPile({board, pile: pileBeside({board, pile, step: 1})})
    case Direction.up:
      return placeUp({board, place, pile})
    case Direction.down:
      return placeDown({board, place, pile})
    default:
      return unreachable(direction, "solitaire layout: an arrow of unknown direction")
  }
}
