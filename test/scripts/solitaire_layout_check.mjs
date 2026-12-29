// Checks where Solitaire's view stands each card and each empty pile, how a
// long column closes up, which pile a dropped card is over, and which place an
// arrow key reaches from another. The boards are written out by hand, at the
// sizes the game's window leaves on a phone 320 px and 390 px wide and on a
// desktop. Run it with `node test/scripts/solitaire_layout_check.mjs`; it exits
// non-zero on the first case that differs.

import {deepStrictEqual, ok, strictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {SolitaireStateKind, SolitaireSuit} from "../../assets/js/games_messages.js"
import {NO_PLACE, PlaceKind} from "../../assets/js/solitaire_board.js"
import {Direction, dropPlaceOf, layoutOf, neighborOf} from "../../assets/js/solitaire_layout.js"

const {spades, hearts, clubs, diamonds} = SolitaireSuit
const {up, down, left, right} = Direction
const COLUMN_COUNT = 7
// The board of a window 320 px and 390 px wide, less 12 px at each side.
const NARROW = Object.freeze({width: 296, height: 412})
const PHONE = Object.freeze({width: 366, height: 692})
const DESKTOP = Object.freeze({width: 772, height: 570})
// WCAG 2.2, target size (minimum).
// https://www.w3.org/TR/WCAG22/#target-size-minimum — checked 2026-12-28
const TARGET_SIZE_PX_MIN = 24
const STEP_PX = Object.freeze({faceUp: 28, faceDown: 12, faceDownLeast: 4})
const HEIGHT_PX = Object.freeze({open: 1000, closed: 540, least: 200, most: 900, step: 7})
const ROUNDING_PX = 0.001
const DEAL_BACK_COUNT = 21
const PILE_COUNT = 13
// Some cards by their numbers, whose suits and ranks matter only where a
// foundation holds one.
const Card = Object.freeze({
  twoOfSpades: 1,
  kingOfSpades: 12,
  twoOfHearts: 14,
  threeOfHearts: 15,
  tenOfHearts: 22,
  queenOfHearts: 24,
  aceOfClubs: 26,
  kingOfDiamonds: 51,
  jackOfSpades: 10,
  inThird: 5,
  onThird: 17,
  inFourth: 30,
  inFifth: 31,
  inSixth: 32,
  inSeventh: 33,
  wasteFirst: 40,
  wasteSecond: 41,
  wasteThird: 42
})
const FACE_DOWN_COUNT_MAX = 6
const FACE_UP_COUNT_MAX = 13
// As many cards as the longest column has, a run from king to ace over six face
// down. The layout reads no suit or rank in a column.
const LONGEST_RUN = Array.from({length: FACE_UP_COUNT_MAX}, numberAt)
const STOCK = Object.freeze({kind: PlaceKind.stock})
const HEARTS_AND_CLUBS_BEGUN = Object.freeze(Object.values({spades: 0, hearts: 3, clubs: 1, diamonds: 0}))
const SPADES_BEGUN = Object.freeze(Object.values({spades: 2, hearts: 0, clubs: 0, diamonds: 0}))
const WASTE = Object.freeze({kind: PlaceKind.waste})

function numberAt(_member, index) {
  return index
}

function lastOf(list) {
  return list[list.length - 1]
}

function isStockPile({pile}) {
  return pile.kind === PlaceKind.stock
}

function isInLastColumn({pile}) {
  return pile.column === COLUMN_COUNT - 1
}

function pileIn({pile}) {
  return pile
}

function keyOf(place) {
  return JSON.stringify(place)
}

function columnPlace(column) {
  return {kind: PlaceKind.column, column}
}

function foundationPlace(suit) {
  return {kind: PlaceKind.foundation, suit}
}

function cardPlace(card) {
  return {kind: PlaceKind.card, card}
}

// The columns named by index in `columns`, and the others empty.
function boardOf({columns = {}, waste = [], stockCount = 0, foundationCounts = [0, 0, 0, 0]} = {}) {
  const every = []

  for (let index = 0; index < COLUMN_COUNT; index += 1) {
    every.push({faceDownCount: 0, faceUpCards: [], ...columns[index]})
  }

  return {kind: SolitaireStateKind.board, columns: every, waste, stockCount, foundationCounts}
}

function placeOfCard({layout, card}) {
  const found = layout.cards.find((standing) => standing.card === card)
  ok(found !== undefined, `the card ${card} is drawn`)
  return found
}

function bottomOf({layout, standing}) {
  return standing.y + layout.cardHeight
}

// How far the longest column's second card face up stands below its first.
function stepOf(layout) {
  const [first, second] = LONGEST_RUN
  const {y: firstY} = placeOfCard({layout, card: first})
  const {y: secondY} = placeOfCard({layout, card: second})
  return secondY - firstY
}

function backStepOf({backs}) {
  const [first, second] = backs
  return second.y - first.y
}

// A deal: one card face up on each column, over as many face down as the
// columns before it.
const dealtColumns = {}

for (let index = 0; index < COLUMN_COUNT; index += 1) {
  dealtColumns[index] = {faceDownCount: index, faceUpCards: [index]}
}

const DEALT = boardOf({columns: dealtColumns, stockCount: 24})
const LONGEST = boardOf({columns: {3: {faceDownCount: FACE_DOWN_COUNT_MAX, faceUpCards: LONGEST_RUN}}})

// The size of a card, and that seven of them stand side by side on the board.
{
  const cases = [
    {size: NARROW, cardWidth: 39, cardHeight: 55},
    {size: PHONE, cardWidth: 49, cardHeight: 69},
    {size: DESKTOP, cardWidth: 80, cardHeight: 112}
  ]

  for (const {size, cardWidth, cardHeight} of cases) {
    const layout = layoutOf({board: DEALT, ...size})
    strictEqual(layout.cardWidth, cardWidth, `a card's width on a board of ${size.width}`)
    strictEqual(layout.cardHeight, cardHeight, `a card's height on a board of ${size.width}`)
    strictEqual(layout.height, size.height, "a deal fits its board")
    let rightEdge = 0

    for (let card = 0; card < COLUMN_COUNT; card += 1) {
      const {x} = placeOfCard({layout, card})
      ok(x >= rightEdge, `the column ${card} stands beside the one before it`)
      rightEdge = x + layout.cardWidth
    }

    ok(rightEdge <= size.width + Number.EPSILON * size.width, "the last column ends on the board")
    ok(rightEdge > size.width - 1, "and at its edge")
  }
}

// Each card face down is drawn, and names nothing; the stock is one back.
{
  const {backs, empties, cards} = layoutOf({board: DEALT, ...PHONE})
  const stockBacks = backs.filter(isStockPile)
  strictEqual(stockBacks.length, 1, "the stock is drawn as one back")
  strictEqual(backs.length, DEAL_BACK_COUNT + 1, "a deal has 21 cards face down on its columns")
  strictEqual(cards.length, COLUMN_COUNT, "and seven face up")
  const emptyPiles = Array.from(empties, pileIn)
  const foundations = Array.from([spades, hearts, clubs, diamonds], foundationPlace)
  deepStrictEqual(emptyPiles, [...foundations, WASTE], "the foundations and the waste are empty")
}

// Every empty pile, each over its column.
{
  const {empties, backs, cards} = layoutOf({board: boardOf(), ...PHONE})
  deepStrictEqual([backs, cards], [[], []], "a board of nothing draws no card")
  strictEqual(empties.length, PILE_COUNT, "and thirteen empty piles")
  const placed = new Map()

  for (const {pile, x, y} of empties) {
    placed.set(keyOf(pile), {x, y})
  }

  const overlaps = [
    {pile: foundationPlace(spades), column: 0},
    {pile: foundationPlace(diamonds), column: 3},
    {pile: WASTE, column: 5},
    {pile: STOCK, column: 6}
  ]

  for (const {pile, column} of overlaps) {
    const pileBelow = columnPlace(column)
    const above = placed.get(keyOf(pile))
    const below = placed.get(keyOf(pileBelow))
    strictEqual(above.x, below.x, `the pile ${pile.kind} stands over the column ${column}`)
    strictEqual(above.y, 0, "at the top of the board")
    ok(below.y > 0, "and the column below it")
  }
}

// The card under a pile's top one is drawn, for the top one to be lifted from.
{
  const {wasteFirst, wasteSecond, wasteThird, twoOfHearts, threeOfHearts, aceOfClubs} = Card
  const layout = layoutOf({board: boardOf({waste: [wasteFirst, wasteSecond, wasteThird], foundationCounts: HEARTS_AND_CLUBS_BEGUN}), ...PHONE})
  const drawn = []

  for (const {card, isUnder} of layout.cards) {
    drawn.push({card, isUnder})
  }

  deepStrictEqual(drawn, [
    {card: twoOfHearts, isUnder: true},
    {card: threeOfHearts, isUnder: false},
    {card: aceOfClubs, isUnder: false},
    {card: wasteSecond, isUnder: true},
    {card: wasteThird, isUnder: false}
  ], "the two last cards of a foundation and of the waste are drawn, the top one last")
  const under = placeOfCard({layout, card: wasteSecond})
  const top = placeOfCard({layout, card: wasteThird})
  deepStrictEqual([under.x, under.y], [top.x, top.y], "one on the other")
}

// A column closes up only as far as its board needs, and never past what a
// finger can hit; then the board grows and the window scrolls.
{
  const roomy = layoutOf({board: LONGEST, width: PHONE.width, height: HEIGHT_PX.open})
  const closed = layoutOf({board: LONGEST, ...PHONE, height: HEIGHT_PX.closed})
  const tight = layoutOf({board: LONGEST, ...NARROW})
  const lastCard = lastOf(LONGEST_RUN)
  strictEqual(stepOf(roomy), STEP_PX.faceUp, "a column with room stands open")
  strictEqual(backStepOf(roomy), STEP_PX.faceDown, "and so do its cards face down")
  strictEqual(stepOf(closed), STEP_PX.faceUp, "the cards face down close up first")
  ok(backStepOf(closed) < STEP_PX.faceDown, "to give the others room")
  strictEqual(closed.height, HEIGHT_PX.closed, "and the column ends on its board")
  const last = placeOfCard({layout: closed, card: lastCard})
  ok(bottomOf({layout: closed, standing: last}) <= closed.height, "with its last card whole")
  strictEqual(stepOf(tight), TARGET_SIZE_PX_MIN, "a covered card keeps what a finger can hit")
  strictEqual(backStepOf(tight), STEP_PX.faceDownLeast, "with its cards face down as close as they go")
  ok(tight.height > NARROW.height, "and the board is as high as the column needs")
  const tightLast = placeOfCard({layout: tight, card: lastCard})
  strictEqual(tight.height, bottomOf({layout: tight, standing: tightLast}), "and no higher")

  for (let height = HEIGHT_PX.least; height < HEIGHT_PX.most; height += HEIGHT_PX.step) {
    const layout = layoutOf({board: LONGEST, width: PHONE.width, height})
    const end = bottomOf({layout, standing: placeOfCard({layout, card: lastCard})})
    ok(end <= layout.height + ROUNDING_PX, `the longest column stays on a board ${height} high`)
    ok(layout.height >= height, "which is never less than its room")
    ok(stepOf(layout) >= TARGET_SIZE_PX_MIN, "with every card in reach of a finger")
  }

  const short = layoutOf({board: DEALT, ...NARROW})
  const shortBacks = short.backs.filter(isInLastColumn)
  strictEqual(backStepOf({backs: shortBacks}), STEP_PX.faceDown, "a deal's columns stand open on the narrowest board")
}

// The pile the middle of a dropped card is over.
{
  const {kingOfSpades, queenOfHearts, inThird, wasteFirst} = Card
  const columns = {0: {faceUpCards: [kingOfSpades, queenOfHearts]}, 2: {faceDownCount: 1, faceUpCards: [inThird]}}
  const board = boardOf({columns, waste: [wasteFirst], stockCount: 3, foundationCounts: SPADES_BEGUN})
  const layout = layoutOf({board, ...PHONE})
  const columnStep = (PHONE.width - layout.cardWidth) / (COLUMN_COUNT - 1)
  const start = placeOfCard({layout, card: queenOfHearts})
  const toTop = -start.y
  const cases = [
    {name: "where it was", columnsAside: 0, y: 0, place: columnPlace(0)},
    {name: "less than half a column aside", columnsAside: 0.49, y: 0, place: columnPlace(0)},
    {name: "more than half a column aside", columnsAside: 0.51, y: 0, place: columnPlace(1)},
    {name: "a column with cards", columnsAside: 2, y: 0, place: {kind: PlaceKind.column, column: 2}},
    {name: "far below a short column", columnsAside: 1, y: 400, place: columnPlace(1)},
    {name: "the last column", columnsAside: 6, y: 20, place: {kind: PlaceKind.column, column: 6}},
    {name: "a foundation with a card", columnsAside: 0, y: toTop, place: foundationPlace(spades)},
    {name: "an empty foundation", columnsAside: 3, y: toTop, place: foundationPlace(diamonds)},
    {name: "between the foundations and the waste", columnsAside: 4, y: toTop, place: NO_PLACE},
    {name: "the waste", columnsAside: 5, y: toTop, place: NO_PLACE},
    {name: "the stock", columnsAside: 6, y: toTop, place: NO_PLACE},
    {name: "past the left edge", columnsAside: -1, y: 0, place: NO_PLACE},
    {name: "past the right edge", columnsAside: 7, y: 0, place: NO_PLACE},
    {name: "above the board", columnsAside: 0, y: toTop - layout.cardHeight, place: NO_PLACE},
    {name: "below the board", columnsAside: 0, y: layout.height, place: NO_PLACE}
  ]

  for (const {name, columnsAside, y, place} of cases) {
    deepStrictEqual(dropPlaceOf({layout, card: queenOfHearts, x: columnsAside * columnStep, y}), place, `a drop over ${name}`)
  }

  throws(() => dropPlaceOf({layout, card: Card.kingOfDiamonds, x: 0, y: 0}), AssertionError, "a card that is not drawn is not dropped")
}

// The arrow keys, over a board with an empty column, an empty foundation, and
// cards face down.
{
  const {kingOfSpades, queenOfHearts, jackOfSpades, inThird, onThird, inFourth, inFifth, inSixth, inSeventh, wasteFirst, wasteSecond, twoOfSpades} = Card
  const columns = {
    0: {faceUpCards: [kingOfSpades, queenOfHearts, jackOfSpades]},
    2: {faceDownCount: 2, faceUpCards: [inThird, onThird]},
    3: {faceUpCards: [inFourth]},
    4: {faceUpCards: [inFifth]},
    5: {faceUpCards: [inSixth]},
    6: {faceUpCards: [inSeventh]}
  }
  const board = boardOf({columns, waste: [wasteFirst, wasteSecond], stockCount: 3, foundationCounts: SPADES_BEGUN})
  const noWaste = {...board, waste: []}
  const cases = [
    {name: "right along the foundations, from a top card", from: cardPlace(twoOfSpades), direction: right, to: foundationPlace(hearts)},
    {name: "right over the gap, to the waste's top card", from: foundationPlace(diamonds), direction: right, to: cardPlace(wasteSecond)},
    {name: "right to the stock", from: cardPlace(wasteSecond), direction: right, to: STOCK},
    {name: "right past an empty waste", board: noWaste, from: foundationPlace(diamonds), direction: right, to: STOCK},
    {name: "right from the stock, to the columns", from: STOCK, direction: right, to: cardPlace(jackOfSpades)},
    {name: "right from within a column, to the next pile", from: cardPlace(queenOfHearts), direction: right, to: columnPlace(1)},
    {name: "right to a column's last card", from: columnPlace(1), direction: right, to: cardPlace(onThird)},
    {name: "right from the last pile, to the first", from: cardPlace(inSeventh), direction: right, to: cardPlace(twoOfSpades)},
    {name: "left from the first pile, to the last", from: cardPlace(twoOfSpades), direction: left, to: cardPlace(inSeventh)},
    {name: "left from the first column, to the stock", from: cardPlace(kingOfSpades), direction: left, to: STOCK},
    {name: "up a column", from: cardPlace(jackOfSpades), direction: up, to: cardPlace(queenOfHearts)},
    {name: "down a column", from: cardPlace(kingOfSpades), direction: down, to: cardPlace(queenOfHearts)},
    {name: "down from a last card", from: cardPlace(jackOfSpades), direction: down, to: cardPlace(jackOfSpades)},
    {name: "up from a first card, past those face down", from: cardPlace(inThird), direction: up, to: foundationPlace(clubs)},
    {name: "up from an empty column", from: columnPlace(1), direction: up, to: foundationPlace(hearts)},
    {name: "up from the column under the gap", from: cardPlace(inFifth), direction: up, to: cardPlace(wasteSecond)},
    {name: "up to an empty waste", board: noWaste, from: cardPlace(inSixth), direction: up, to: STOCK},
    {name: "up to the stock", from: cardPlace(inSeventh), direction: up, to: STOCK},
    {name: "up from the top row", from: cardPlace(twoOfSpades), direction: up, to: cardPlace(twoOfSpades)},
    {name: "down to a column's first card face up", from: foundationPlace(clubs), direction: down, to: cardPlace(inThird)},
    {name: "down to an empty column", from: foundationPlace(hearts), direction: down, to: columnPlace(1)},
    {name: "down from the waste", from: cardPlace(wasteSecond), direction: down, to: cardPlace(inSixth)},
    {name: "down from the stock", from: STOCK, direction: down, to: cardPlace(inSeventh)}
  ]

  for (const {name, board: other = board, from, direction, to} of cases) {
    deepStrictEqual(neighborOf({board: other, place: from, direction}), to, name)
  }

  throws(() => neighborOf({board, place: cardPlace(Card.kingOfDiamonds), direction: up}), AssertionError, "a card that is not on the board has no neighbor")
}
