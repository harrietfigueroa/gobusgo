// Where Blackjack's view stands each card, in pixels, and where a card that is
// new or has moved slides from. Everything here is pure.
//
// The dealer's cards and the rider's are two rows, each as wide as the table and
// as high as its cards need. A place is measured from its own row's top left
// corner, so the words between the two rows can be of any height. A hand's room
// is a part of its row, and the cards of the hand stand in the middle of it.

import {assertCondition} from "#core/assert.js"

/** The two rows of a layout. */
export const RowKind = Object.freeze({dealer: "dealer", rider: "rider"})

/** The corner of a card that holds its rank over its suit, which no other card covers. */
export const CORNER_WIDTH_PX = 36
export const CORNER_HEIGHT_PX = 48

const CARD_WIDTH_PX_MAX = 68
const CARD_HEIGHT_PER_WIDTH = 1.4
// Three cards of this width stand in one row in the least room a split hand has.
const CARD_WIDTH_PER_ROOM = 0.42
const CARD_STEP_PX_MAX = 38
const HAND_ROOM_PX_MAX = 300
// The gap between two hands holds the ring of either.
const HAND_GAP_PX = 20
const HALF = 0.5
// What stands for a card that lies face down.
const FACE_DOWN = "faceDown"

function roomsOf({width, handCount}) {
  const gapCount = handCount - 1
  const room = Math.floor((width - HAND_GAP_PX * gapCount) / handCount)
  const handRoom = Math.min(room, HAND_ROOM_PX_MAX)
  const roomsWidth = handRoom * handCount + HAND_GAP_PX * gapCount
  return {handRoom, start: (width - roomsWidth) * HALF}
}

// The cards of one hand, which close up as far as their corners show and then go
// on in a further row, over the lower part of the row before.
function handLayout({cardCount, x, handRoom, cardWidth}) {
  const spare = handRoom - cardWidth
  const columnCountMax = Math.floor(spare / CORNER_WIDTH_PX) + 1
  const columnCount = Math.min(Math.max(cardCount, 1), columnCountMax)
  const step = Math.min(CARD_STEP_PX_MAX, spare / Math.max(columnCount - 1, 1))
  const start = x + (spare - step * (columnCount - 1)) * HALF
  const cards = []

  for (let index = 0; index < cardCount; index += 1) {
    const column = index % columnCount
    const row = Math.floor(index / columnCount)
    cards.push({x: start + column * step, y: row * CORNER_HEIGHT_PX})
  }

  return {x, width: handRoom, cards}
}

function rowLayout({cardCounts, width, cardWidth, cardHeight}) {
  const {handRoom, start} = roomsOf({width, handCount: Math.max(cardCounts.length, 1)})
  const hands = []
  let height = cardHeight

  for (const [index, cardCount] of cardCounts.entries()) {
    const hand = handLayout({cardCount, x: start + index * (handRoom + HAND_GAP_PX), handRoom, cardWidth})
    hands.push(hand)

    for (const {y} of hand.cards) {
      height = Math.max(height, y + cardHeight)
    }
  }

  return {height, hands}
}

function dealerCards({faceUpCards, hasFaceDownCard}) {
  if (hasFaceDownCard) {
    return [...faceUpCards, FACE_DOWN]
  }

  return faceUpCards
}

function cardCountOf({cards}) {
  return cards.length
}

/**
 * How the cards of `table` stand on a table `width` pixels wide: the size of
 * every card, and the rows of the `dealer` and of the `rider`, each `{height,
 * hands}`. A hand is `{x, width, cards}`, its room in the row and the place `{x,
 * y}` of each card from the row's corner, in the order they cover each other. The
 * dealer has one hand, whose card face down is its last, and the rider one for
 * each hand of the table. A row with no card keeps the height of one.
 */
export function layoutOf({table, width}) {
  const {handRoom} = roomsOf({width, handCount: Math.max(table.riderHands.length, 1)})
  const cardWidth = Math.min(CARD_WIDTH_PX_MAX, Math.floor(handRoom * CARD_WIDTH_PER_ROOM))
  assertCondition(cardWidth >= CORNER_WIDTH_PX, `blackjack layout: a table ${String(width)} px wide has room for its cards`)
  const cardHeight = Math.round(cardWidth * CARD_HEIGHT_PER_WIDTH)
  const dealerCardCount = dealerCards(table.dealer).length
  const riderCardCounts = Array.from(table.riderHands, cardCountOf)
  const dealer = rowLayout({cardCounts: [dealerCardCount], width, cardWidth, cardHeight})
  const rider = rowLayout({cardCounts: riderCardCounts, width, cardWidth, cardHeight})
  return {width, cardWidth, cardHeight, dealer, rider}
}

// The cards of each hand of a row of `table`, in the order of its layout.
function handsIn({table, row}) {
  if (row === RowKind.dealer) {
    return [dealerCards(table.dealer)]
  }

  return Array.from(table.riderHands, cardsOfHand)
}

function cardsOfHand({cards}) {
  return cards
}

// Where the card at `cardIndex` of the hand at `handIndex` lay in the row before,
// as a list of one, or of none for a card that is new. A split makes a hand of
// each card of a pair, and draws the others.
function sourceIndexes({handsBefore, hands, handIndex, cardIndex}) {
  const isSplitNow = hands.length > handsBefore.length && handsBefore.length > 0
  let source = {handIndex, cardIndex}

  if (isSplitNow) {
    if (cardIndex > 0) {
      return []
    }

    source = {handIndex: 0, cardIndex: handIndex}
  }

  const cardsBefore = handsBefore[source.handIndex]
  const isThere = cardsBefore !== undefined && source.cardIndex < cardsBefore.length

  if (!isThere) {
    return []
  }

  const cardBefore = cardsBefore[source.cardIndex]
  const isSameCard = cardBefore === hands[handIndex][cardIndex] || cardBefore === FACE_DOWN

  if (isSameCard) {
    return [source]
  }

  return []
}

// Where a card comes from: its place before, or the shoe, over the right end of
// its row.
function startOf({before, after, row, sources}) {
  for (const {handIndex, cardIndex} of sources) {
    return before.layout[row].hands[handIndex].cards[cardIndex]
  }

  const {width, cardWidth, cardHeight} = after.layout
  return {x: width - cardWidth, y: -cardHeight}
}

function rowSlides({before, after, row}) {
  const isSameDeal = before.table.handNumber === after.table.handNumber
  const hands = handsIn({table: after.table, row})
  const slides = []
  let handsBefore = []

  if (isSameDeal) {
    handsBefore = handsIn({table: before.table, row})
  }

  for (const [handIndex, hand] of after.layout[row].hands.entries()) {
    for (const [cardIndex, place] of hand.cards.entries()) {
      const sources = sourceIndexes({handsBefore, hands, handIndex, cardIndex})
      const start = startOf({before, after, row, sources})
      const isMoved = start.x !== place.x || start.y !== place.y

      if (isMoved) {
        slides.push({row, handIndex, cardIndex, x: start.x - place.x, y: start.y - place.y})
      }
    }
  }

  return slides
}

/**
 * The slides that make the drawing `after` of the drawing `before`, each
 * `{table, layout}`: for each card that is new or stands elsewhere, `{row,
 * handIndex, cardIndex, x, y}`, the way back from its place to where it starts. A
 * new card starts at the shoe, over the right end of its row. On a table of
 * another width every card is at its place at once.
 */
export function slidesOf({before, after}) {
  if (before.layout.width !== after.layout.width) {
    return []
  }

  return [...rowSlides({before, after, row: RowKind.dealer}), ...rowSlides({before, after, row: RowKind.rider})]
}
