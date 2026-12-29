// Checks where Blackjack's view stands each card: for one hand and for two, at
// every count of cards a hand can come to, and at every width from the one a
// window 320 px wide leaves. Each card's corner, with its rank and its suit, has
// to show past the cards laid over it, and no card may leave the room of its
// hand, which the words and the controls stand below. The other half checks the
// slides: which card comes from the shoe, which from where it stood, and that
// each starts away from its place. Run it with
// `node test/scripts/blackjack_layout_check.mjs`; it exits non-zero on the first
// case that differs.

import {deepStrictEqual, ok, strictEqual, throws} from "node:assert/strict"
import {CORNER_HEIGHT_PX, CORNER_WIDTH_PX, RowKind, layoutOf, slidesOf} from "../../assets/js/blackjack_layout.js"
import {AssertionError} from "../../assets/js/core/assert.js"
import {BlackjackStateKind} from "../../assets/js/games_messages.js"

// The core's bounds of a hand.
const RIDER_CARD_COUNT_MAX = 20
const DEALER_CARD_COUNT_MAX = 12
// A window 320 px wide and one 390 px wide, less 12 px of the window's own and
// 13 px of the table's at each side, and the widest window of the games.
const NARROW = 270
const PHONE = 340
const WIDEST = 746
const WIDTH_STEP = 7
const ROUNDING_PX = 0.001
const CARD_COUNT = 52
const CARDS_IN_ROW_MIN = 3
const SPLIT_COUNT = 2
const PAIR_COUNT = 2
const DEAL_CARD_COUNT = 4
const SECOND_HAND = 2
// Two eights of a pair, and some other cards.
const EIGHT = 7
const OTHER_EIGHT = 33
const DEALER_CARD = 40
const HIDDEN_CARD = 12
const DRAWN_CARD = 3
const NO_DEALER = Object.freeze({faceUpCards: [], total: 0, hasFaceDownCard: false})

function numberAt(_member, index) {
  return index % CARD_COUNT
}

function cardsOf(count, first = 0) {
  const cards = Array.from({length: count}, numberAt)
  return Array.from(cards, (card) => (card + first) % CARD_COUNT)
}

function handOf(cards) {
  return {cards, total: 0, bet: 20, result: null}
}

function dealerOf({faceUpCards, hasFaceDownCard = false}) {
  return {faceUpCards, total: 0, hasFaceDownCard}
}

function tableOf({hands, dealer = dealerOf({faceUpCards: [DEALER_CARD], hasFaceDownCard: true}), handNumber = 1}) {
  return {kind: BlackjackStateKind.playing, handNumber, riderHands: Array.from(hands, handOf), dealer}
}

function isOver({corner, card, layout}) {
  const isAcross = card.x < corner.x + CORNER_WIDTH_PX - ROUNDING_PX && card.x + layout.cardWidth > corner.x + ROUNDING_PX
  const isAlong = card.y < corner.y + CORNER_HEIGHT_PX - ROUNDING_PX && card.y + layout.cardHeight > corner.y + ROUNDING_PX
  return isAcross && isAlong
}

// What holds of every hand of every layout.
function checkHand({hand, row, layout, cardCount, name}) {
  strictEqual(hand.cards.length, cardCount, `every card has a place: ${name}`)

  for (const [index, card] of hand.cards.entries()) {
    ok(card.x >= hand.x - ROUNDING_PX, `the card ${index} stands in its hand's room: ${name}`)
    ok(card.x + layout.cardWidth <= hand.x + hand.width + ROUNDING_PX, `and ends in it: ${name}`)
    ok(card.y >= 0, `and starts below what is over the hand: ${name}`)
    ok(card.y + layout.cardHeight <= row.height, `and ends above what is under it: ${name}`)

    for (const over of hand.cards.slice(index + 1)) {
      strictEqual(isOver({corner: card, card: over, layout}), false, `the corner of the card ${index} shows: ${name}`)
    }
  }
}

function checkLayout({table, width, name}) {
  const layout = layoutOf({table, width})
  const {dealer, rider, cardWidth} = layout
  ok(cardWidth >= CORNER_WIDTH_PX, `a card holds its own corner: ${name}`)
  ok(layout.cardHeight >= CORNER_HEIGHT_PX, `in both ways: ${name}`)
  strictEqual(rider.hands.length, table.riderHands.length, `every hand has its room: ${name}`)
  const [dealerHand] = dealer.hands
  const faceDownCount = Number(table.dealer.hasFaceDownCard)
  checkHand({hand: dealerHand, row: dealer, layout, cardCount: table.dealer.faceUpCards.length + faceDownCount, name: `${name}, the dealer`})
  let right = 0

  for (const [index, hand] of rider.hands.entries()) {
    ok(hand.x >= right, `a hand stands beside the one before it: ${name}`)
    right = hand.x + hand.width
    checkHand({hand, row: rider, layout, cardCount: table.riderHands[index].cards.length, name: `${name}, hand ${index + 1}`})
  }

  ok(right <= width + ROUNDING_PX, `the hands fit the table: ${name}`)
  return layout
}

// Every count of cards, at every width.
for (let width = NARROW; width <= WIDEST; width += WIDTH_STEP) {
  for (let count = 1; count <= RIDER_CARD_COUNT_MAX; count += 1) {
    const cards = cardsOf(count)
    checkLayout({table: tableOf({hands: [cards]}), width, name: `one hand of ${count} at ${width} px`})

    for (let otherCount = 1; otherCount <= RIDER_CARD_COUNT_MAX; otherCount += 1) {
      checkLayout({table: tableOf({hands: [cards, cardsOf(otherCount)]}), width, name: `hands of ${count} and ${otherCount} at ${width} px`})
    }
  }

  for (let count = 1; count <= DEALER_CARD_COUNT_MAX; count += 1) {
    checkLayout({table: tableOf({hands: [cardsOf(PAIR_COUNT)], dealer: dealerOf({faceUpCards: cardsOf(count)})}), width, name: `a dealer's hand of ${count} at ${width} px`})
  }
}

function layOutNothing() {
  layoutOf({table: tableOf({hands: [cardsOf(PAIR_COUNT)]}), width: 0})
}

function topOf({y}) {
  return y
}

// The size of a card, and how many stand in a row.
{
  const cases = [
    {name: "one hand at 320 px", width: NARROW, handCount: 1, cardWidth: 68, cardHeight: 95},
    {name: "two hands at 320 px", width: NARROW, handCount: 2, cardWidth: 52, cardHeight: 73},
    {name: "two hands at 390 px", width: PHONE, handCount: 2, cardWidth: 67, cardHeight: 94},
    {name: "one hand on a desktop", width: WIDEST, handCount: 1, cardWidth: 68, cardHeight: 95},
    {name: "two hands on a desktop", width: WIDEST, handCount: 2, cardWidth: 68, cardHeight: 95}
  ]

  for (const {name, width, handCount, cardWidth, cardHeight} of cases) {
    const hand = cardsOf(CARDS_IN_ROW_MIN)
    const table = tableOf({hands: [hand, hand].slice(0, handCount)})
    const layout = layoutOf({table, width})
    deepStrictEqual([layout.cardWidth, layout.cardHeight], [cardWidth, cardHeight], `the size of a card with ${name}`)
    strictEqual(layout.rider.height, cardHeight, `three cards stand in one row with ${name}`)
  }

  const undealt = layoutOf({table: {riderHands: [], dealer: NO_DEALER}, width: NARROW})
  deepStrictEqual(undealt.rider.hands, [], "a table with no hand dealt has no hand of the rider's")
  deepStrictEqual(undealt.dealer.hands[0].cards, [], "and no card of the dealer's")
  strictEqual(undealt.rider.height, undealt.cardHeight, "and keeps the room of a row, so a deal moves nothing below it")
  strictEqual(undealt.dealer.height, undealt.cardHeight, "for the dealer too")
  throws(layOutNothing, AssertionError, "a closed window has no room for a card")
}

// Cards close up in one row, and then go on in the next. A row that is full
// stands still as cards come.
{
  const steps = []
  const pair = cardsOf(PAIR_COUNT)

  for (const count of [PAIR_COUNT, CARDS_IN_ROW_MIN]) {
    const {rider} = layoutOf({table: tableOf({hands: [cardsOf(count), pair]}), width: NARROW})
    const [first, second] = rider.hands[0].cards
    steps.push(second.x - first.x)
  }

  const [open, closed] = steps
  ok(closed < open, "more cards stand closer")
  ok(closed >= CORNER_WIDTH_PX, "and never so close that a corner is hidden")
  const wrapped = layoutOf({table: tableOf({hands: [cardsOf(RIDER_CARD_COUNT_MAX)]}), width: NARROW}).rider
  const fewer = layoutOf({table: tableOf({hands: [cardsOf(RIDER_CARD_COUNT_MAX - 1)]}), width: NARROW}).rider
  const tops = Array.from(wrapped.hands[0].cards, topOf)
  const rows = new Set(tops)
  ok(rows.size > 1, "a long hand goes on in a further row")
  const cardsBefore = wrapped.hands[0].cards.slice(0, RIDER_CARD_COUNT_MAX - 1)
  deepStrictEqual(cardsBefore, fewer.hands[0].cards, "and leaves the cards before it where they are")
  const {cardWidth, rider: {hands: [{cards: [alone], x, width}]}} = layoutOf({table: tableOf({hands: [cardsOf(1)]}), width: NARROW})
  strictEqual(alone.x - x, x + width - alone.x - cardWidth, "a card stands in the middle of its hand's room")
}

function drawnAt({table, width = NARROW}) {
  return {table, layout: layoutOf({table, width})}
}

function placeIn({layout, row, handIndex, cardIndex}) {
  return layout[row].hands[handIndex].cards[cardIndex]
}

function nameOf({row, handIndex, cardIndex}) {
  if (row === RowKind.dealer) {
    return `dealer ${cardIndex}`
  }

  return `hand ${handIndex} ${cardIndex}`
}

// The slides to `after`, by the card's name, each with where it starts.
function startsOf({before, after}) {
  const starts = new Map()

  for (const slide of slidesOf({before, after})) {
    const place = placeIn({layout: after.layout, ...slide})
    ok(Number.isFinite(slide.x) && Number.isFinite(slide.y), "a slide starts somewhere")
    ok(slide.x !== 0 || slide.y !== 0, "away from its place")
    starts.set(nameOf(slide), {x: place.x + slide.x, y: place.y + slide.y})
  }

  return starts
}

// Whether a card comes from the shoe, above the right end of its row.
function isFromShoe({start, layout, width = NARROW}) {
  return start.y === -layout.cardHeight && start.x === width - layout.cardWidth
}

{
  const undealt = {table: {riderHands: [], dealer: NO_DEALER, handNumber: 1}, layout: layoutOf({table: {riderHands: [], dealer: NO_DEALER}, width: NARROW})}
  const dealt = drawnAt({table: tableOf({hands: [[EIGHT, OTHER_EIGHT]]})})
  const deal = startsOf({before: undealt, after: dealt})
  const names = Array.from(deal.keys())
  deepStrictEqual(names, ["dealer 0", "dealer 1", "hand 0 0", "hand 0 1"], "a deal brings four cards")

  for (const start of deal.values()) {
    ok(isFromShoe({start, layout: dealt.layout}), "each from the shoe, whose place no control has")
  }

  deepStrictEqual(slidesOf({before: dealt, after: dealt}), [], "a table drawn again slides nothing")

  const hit = drawnAt({table: tableOf({hands: [[EIGHT, OTHER_EIGHT, EIGHT]]})})
  const drawn = startsOf({before: dealt, after: hit})
  ok(isFromShoe({start: drawn.get("hand 0 2"), layout: hit.layout}), "a card that is drawn comes from the shoe")
  deepStrictEqual(drawn.get("hand 0 0"), {...placeIn({layout: dealt.layout, row: RowKind.rider, handIndex: 0, cardIndex: 0})}, "those before it move over from where they were")
  strictEqual(drawn.has("dealer 0"), false, "and the dealer's stand still")

  // The dealer turns up the hidden card and draws one.
  const stood = drawnAt({table: tableOf({hands: [[EIGHT, OTHER_EIGHT, EIGHT]], dealer: dealerOf({faceUpCards: [DEALER_CARD, HIDDEN_CARD, DRAWN_CARD]})})})
  const turned = startsOf({before: hit, after: stood})
  const turnedNames = Array.from(turned.keys())
  deepStrictEqual(turnedNames, ["dealer 0", "dealer 1", "dealer 2"], "the dealer's cards alone move")
  deepStrictEqual(turned.get("dealer 1"), {...hit.layout.dealer.hands[0].cards[1]}, "the hidden one is turned up from where it lay")
  ok(isFromShoe({start: turned.get("dealer 2"), layout: stood.layout}), "and the next one comes from the shoe")
}

// A split takes the second card to a hand of its own.
{
  const pair = drawnAt({table: tableOf({hands: [[EIGHT, OTHER_EIGHT]]})})
  const split = drawnAt({table: tableOf({hands: [[EIGHT, HIDDEN_CARD], [OTHER_EIGHT, DRAWN_CARD]]})})
  const starts = startsOf({before: pair, after: split})
  const [first, second] = pair.layout.rider.hands[0].cards
  strictEqual(split.table.riderHands.length, SPLIT_COUNT, "two hands")
  deepStrictEqual(starts.get("hand 0 0"), {...first}, "the first card comes from its place")
  deepStrictEqual(starts.get("hand 1 0"), {...second}, "the second one from its own")

  for (const name of ["hand 0 1", "hand 1 1"]) {
    ok(isFromShoe({start: starts.get(name), layout: split.layout}), `and the new ones from the shoe: ${name}`)
  }

  // Six decks hold each card six times.
  const twin = drawnAt({table: tableOf({hands: [[EIGHT, OTHER_EIGHT], [OTHER_EIGHT, EIGHT]]})})

  for (const name of ["hand 0 1", "hand 1 1"]) {
    const start = startsOf({before: pair, after: twin}).get(name)
    ok(isFromShoe({start, layout: twin.layout}), `a new card that is the pair's twin comes from the shoe too: ${name}`)
  }

  // The next hand has cards of its own, though they are the same cards.
  const next = drawnAt({table: tableOf({hands: [[EIGHT, OTHER_EIGHT]], handNumber: SECOND_HAND})})
  const nextStarts = startsOf({before: pair, after: next})
  strictEqual(nextStarts.size, DEAL_CARD_COUNT, "the next hand is dealt whole")

  for (const start of nextStarts.values()) {
    ok(isFromShoe({start, layout: next.layout}), "each card of the next hand comes from the shoe")
  }

  deepStrictEqual(slidesOf({before: pair, after: drawnAt({table: split.table, width: PHONE})}), [], "a table of another width slides nothing")
}

console.log("blackjack layout: all cases pass")
