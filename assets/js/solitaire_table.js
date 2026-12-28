// The board of Solitaire as the page draws it: one element for each card a
// rider has seen, kept for as long as the session is and moved from pile to
// pile, the backs of the cards that lie face down, the stock, and the empty
// piles. Where each stands comes from `layoutOf`, and its name from
// `placeName`.
//
// The elements stand in the order a screen reader is to read them: the four
// suits' piles, the deck, and the seven columns, each from its first card face
// up down. A card that lies face down has no name on the page: its element, if
// it has one, is out of the document, and its back is a drawing like any other.
//
// A card is a control that stands at its place from the moment it is there, and
// a face in it, which slides there from where it was seen last. The face of a
// lifted card is where its pointer has it, and its control stays at its place,
// so focus on it scrolls nothing to where the card was dropped.

import {button, element} from "./dom_element.js"
import {group, svgElement, writeAttribute} from "./game_view_parts.js"
import {PlaceKind, STOCK_PLACE, SUITS, WASTE_PLACE, cardPlace, cardsIn, columnPlace, foundationPlace, isSamePlace, suitAndRankOf} from "./solitaire_board.js"
import {dropPlaceOf, layoutOf} from "./solitaire_layout.js"
import {columnName, placeName} from "./solitaire_view_text.js"
import {assertCondition, unreachable} from "#core/assert.js"

const SUIT_PILES_NAME = "Suit piles"
const DECK_NAME = "Deck"
const COLUMN_COUNT = 7
// A deal lays one card more face down on each column than on the one before it,
// from none on the first.
const BACK_COUNT_MAX = 21
const SLIDE_MS = 160
const SLIDE_EASING = "ease-out"
const TAB_STOP = "0"
const NO_TAB_STOP = "-1"
// What `drawn` holds while the board is out of sight, which is of no deal.
const NOTHING_DRAWN = Object.freeze({dealNumber: 0, width: 0, height: 0, places: new Map(), layout: null})

const RANK_TEXTS = Object.freeze(["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"])
const SHAPE_VIEW_BOX = "0 0 24 24"
const BACK_VIEW_BOX = "0 0 48 68"

// The shapes of the suits, in the order of `SUITS`.
const SUIT_PATHS = Object.freeze([
  "M12 2C17 7 21 10.5 21 14.5A4.5 4.5 0 0 1 13 17L14.5 22H9.5L11 17A4.5 4.5 0 0 1 3 14.5C3 10.5 7 7 12 2Z",
  "M12 21C5 15.5 2 12 2 8A5 5 0 0 1 12 6A5 5 0 0 1 22 8C22 12 19 15.5 12 21Z",
  "M12 2A4.5 4.5 0 0 1 15.9 8.8A4.5 4.5 0 1 1 13 16L14.5 22H9.5L11 16A4.5 4.5 0 1 1 8.1 8.8A4.5 4.5 0 0 1 12 2Z",
  "M12 2L20 12L12 22L4 12Z"
])

const JACK_RANK = 10
const QUEEN_RANK = 11
const KING_RANK = 12

// The jack rides a bike, the queen a ferry, and the king a train.
const picturePaths = new Map([
  [JACK_RANK, "M2 16a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M14 16a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M6 16L9 8H15L18 16 M9 8L12 16L15 8 M7.5 8H10 M15 8L14.5 5H17"],
  [QUEEN_RANK, "M2 14H22L19.5 20H4.5Z M5 14V9H19V14 M9 9V5H15V9 M8.5 11.5H8.6 M12 11.5H12.1 M15.5 11.5H15.6"],
  [KING_RANK, "M8 3H16A3 3 0 0 1 19 6V14A3 3 0 0 1 16 17H8A3 3 0 0 1 5 14V6A3 3 0 0 1 8 3Z M5 11H19 M12 3V11 M8.5 14H8.6 M15.5 14H15.6 M8 17L5.5 21 M16 17L18.5 21"]
])

const TURN_OVER_PATH = "M5 12A7 7 0 1 1 7.5 17.4 M4 8L5 12.5L9.5 11.5"

// A map of two lines that cross, with a stop on each, in a frame.
const BACK_FRAME_PATH = "M4 4H44V64H4Z"
const BACK_LINES_PATH = "M12 -2V20L36 36V70 M36 -2V14L12 40V70"
const BACK_STOPS_PATH = "M12 12a3 3 0 1 0 .01 0 M36 48a3 3 0 1 0 .01 0"

function shapeElement({className, path}) {
  const shape = svgElement({tag: "svg", attributes: {class: className, viewBox: SHAPE_VIEW_BOX, "aria-hidden": "true"}})
  const outline = svgElement({tag: "path", attributes: {d: path}})
  shape.append(outline)
  return shape
}

function backPicture() {
  const attributes = {class: "solitaire-back-picture", viewBox: BACK_VIEW_BOX, preserveAspectRatio: "none", "aria-hidden": "true"}
  const picture = svgElement({tag: "svg", attributes})
  picture.append(
    svgElement({tag: "path", attributes: {class: "solitaire-back-frame", d: BACK_FRAME_PATH}}),
    svgElement({tag: "path", attributes: {class: "solitaire-back-lines", d: BACK_LINES_PATH}}),
    svgElement({tag: "path", attributes: {class: "solitaire-back-stops", d: BACK_STOPS_PATH}})
  )
  return picture
}

function artElement({suitIndex, rank}) {
  if (picturePaths.has(rank)) {
    return shapeElement({className: "solitaire-art solitaire-picture", path: picturePaths.get(rank)})
  }

  return shapeElement({className: "solitaire-art", path: SUIT_PATHS[suitIndex]})
}

function cardElements(card) {
  const {suitIndex, rank} = suitAndRankOf(card)
  const control = button({className: "solitaire-card"})
  control.dataset.suit = SUITS[suitIndex]
  const face = element({tag: "span", className: "solitaire-face"})
  face.setAttribute("aria-hidden", "true")
  const rankElement = element({tag: "span", className: "solitaire-rank", text: RANK_TEXTS[rank]})
  const pip = shapeElement({className: "solitaire-pip", path: SUIT_PATHS[suitIndex]})
  const art = artElement({suitIndex, rank})
  face.append(rankElement, pip, art)
  control.append(face)
  return {control, face}
}

function backElements() {
  const root = element({tag: "div", className: "solitaire-backs"})
  root.setAttribute("aria-hidden", "true")

  for (let index = 0; index < BACK_COUNT_MAX; index += 1) {
    const back = element({tag: "div", className: "solitaire-back"})
    const picture = backPicture()
    back.append(picture)
    root.append(back)
  }

  return root
}

function stockElements() {
  const control = button({className: "solitaire-stock"})
  const back = backPicture()
  const turnOver = shapeElement({className: "solitaire-slot-shape solitaire-picture", path: TURN_OVER_PATH})
  control.append(back, turnOver)
  return {control, back, turnOver}
}

function writeStyle({target, name, value}) {
  if (target.style.getPropertyValue(name) !== value) {
    target.style.setProperty(name, value)
  }
}

function standAt({target, x, y}) {
  writeStyle({target, name: "left", value: `${x}px`})
  writeStyle({target, name: "top", value: `${y}px`})
}

// Makes `children` the children of `parent`, in order. One that stands in its
// place is left there, since an element taken out of the page loses focus.
function arrange({parent, children}) {
  for (const child of Array.from(parent.children)) {
    if (!children.includes(child)) {
      child.remove()
    }
  }

  for (const [index, child] of children.entries()) {
    const standing = parent.children.item(index)

    if (standing !== child) {
      parent.insertBefore(child, standing)
    }
  }
}

// How far `face` is drawn from its place, in the middle of a slide or lifted.
function offsetOf(face) {
  const {transform} = getComputedStyle(face)
  const {m41: x, m42: y} = new DOMMatrixReadOnly(transform)
  return {x, y}
}

function endSlides(face) {
  for (const animation of face.getAnimations()) {
    animation.cancel()
  }
}

// A card on its way is over all the others.
function startSlide({face, x, y}) {
  endSlides(face)
  const from = {transform: `translate(${x}px, ${y}px)`, zIndex: 1}
  const to = {transform: "none", zIndex: 1}
  face.animate([from, to], {duration: SLIDE_MS, easing: SLIDE_EASING})
}

// Where a layout's `standings` have `pile`, the stock or an empty pile, as a
// list of one or none.
function standingsOf({standings, pile}) {
  const isOfPile = (standing) => isSamePlace({place: standing.pile, other: pile})
  return standings.filter(isOfPile)
}

function isOnColumn({pile}) {
  return pile.kind === PlaceKind.column
}

// How far each card of `lifts` is drawn from its place, by the card.
function shiftsOf(lifts) {
  const shifts = new Map()

  for (const {cards, x, y} of lifts) {
    for (const card of cards) {
      shifts.set(card, {x, y})
    }
  }

  return shifts
}

/**
 * The board, with nothing on it and hidden: its `root`, and the calls that draw
 * it. `hearControl({control, place})` is called once for each control the board
 * makes, with the place it is the control of for good.
 */
export function createTable({hearControl}) {
  const root = element({tag: "div", className: "solitaire-board"})
  const backs = backElements()
  const suitGroup = group({className: "solitaire-pile", label: SUIT_PILES_NAME})
  const deckGroup = group({className: "solitaire-pile", label: DECK_NAME})
  const stock = stockElements()
  const suitSlots = new Map()
  const columns = []
  const cardViews = new Map()
  let drawn = NOTHING_DRAWN

  function addSuitSlot(suitIndex) {
    const slot = button({className: "solitaire-slot"})
    const shape = shapeElement({className: "solitaire-slot-shape", path: SUIT_PATHS[suitIndex]})
    slot.append(shape)
    suitSlots.set(SUITS[suitIndex], slot)
    hearControl({control: slot, place: foundationPlace(suitIndex)})
  }

  function addColumn(column) {
    const columnGroup = group({className: "solitaire-pile", label: ""})
    const slot = button({className: "solitaire-slot"})
    columns.push({columnGroup, slot})
    hearControl({control: slot, place: columnPlace(column)})
  }

  function cardViewOf(card) {
    if (!cardViews.has(card)) {
      const view = cardElements(card)
      cardViews.set(card, view)
      hearControl({control: view.control, place: cardPlace(card)})
    }

    return cardViews.get(card)
  }

  function fill() {
    root.hidden = true
    hearControl({control: stock.control, place: STOCK_PLACE})
    root.append(backs, suitGroup, deckGroup)

    for (const suitIndex of SUITS.keys()) {
      addSuitSlot(suitIndex)
    }

    for (let column = 0; column < COLUMN_COUNT; column += 1) {
      addColumn(column)
      root.append(columns[column].columnGroup)
    }
  }

  function writeSizes({cardWidth, cardHeight, height}) {
    writeStyle({target: root, name: "--solitaire-card-width", value: `${cardWidth}px`})
    writeStyle({target: root, name: "--solitaire-card-height", value: `${cardHeight}px`})
    writeStyle({target: root, name: "height", value: `${height}px`})
  }

  function drawBacks(layout) {
    const inColumns = layout.backs.filter(isOnColumn)
    assertCondition(inColumns.length <= BACK_COUNT_MAX, `solitaire table: ${inColumns.length} cards lie face down`)

    for (const [index, back] of Array.from(backs.children).entries()) {
      const isShown = index < inColumns.length
      back.hidden = !isShown

      if (isShown) {
        const {x, y} = inColumns[index]
        standAt({target: back, x, y})
      }
    }
  }

  function writeControl({control, place, board, focus}) {
    writeAttribute({target: control, name: "aria-label", value: placeName({board, place})})

    if (isSamePlace({place, other: focus})) {
      writeAttribute({target: control, name: "tabindex", value: TAB_STOP})
    } else {
      writeAttribute({target: control, name: "tabindex", value: NO_TAB_STOP})
    }
  }

  function drawSlot({slot, pile, layout, board, focus}) {
    const standings = standingsOf({standings: layout.empties, pile})
    slot.toggleAttribute("hidden", standings.length === 0)

    for (const {x, y} of standings) {
      standAt({target: slot, x, y})
      writeControl({control: slot, place: pile, board, focus})
    }
  }

  function drawStock({layout, board, focus}) {
    const {control, back, turnOver} = stock
    const isEmpty = board.stockCount === 0
    const [{x, y}] = standingsOf({standings: [...layout.backs, ...layout.empties], pile: STOCK_PLACE})
    standAt({target: control, x, y})
    control.toggleAttribute("data-empty", isEmpty)
    back.toggleAttribute("hidden", isEmpty)
    turnOver.toggleAttribute("hidden", !isEmpty)
    writeControl({control, place: STOCK_PLACE, board, focus})
  }

  // One that lies under another shows and is out of a rider's reach.
  function drawCard({standing, board, focus, pickedCards, shifts}) {
    const {card, x, y, isUnder} = standing
    const {control} = cardViewOf(card)
    standAt({target: control, x, y})
    drawLift({card, shifts})
    control.toggleAttribute("inert", isUnder)
    control.toggleAttribute("data-liftable", board.liftableCards.includes(card))
    control.toggleAttribute("data-picked", pickedCards.includes(card))
    writeAttribute({target: control, name: "aria-pressed", value: card === pickedCards[0]})
    writeControl({control, place: cardPlace(card), board, focus})
  }

  // A card lifted in the middle of a slide is under the pointer at once.
  function drawLift({card, shifts}) {
    const {control, face} = cardViewOf(card)
    const isLifted = shifts.has(card)
    const isLiftedNow = isLifted && !control.hasAttribute("data-lifted")
    control.toggleAttribute("data-lifted", isLifted)

    if (isLiftedNow) {
      endSlides(face)
    }

    if (isLifted) {
      const {x, y} = shifts.get(card)
      writeStyle({target: face, name: "transform", value: `translate(${x}px, ${y}px)`})
    } else {
      writeStyle({target: face, name: "transform", value: ""})
    }
  }

  function controlsIn({board, layout, pile}) {
    const cards = cardsIn({board, pile})
    const controls = []

    for (const {card} of layout.cards) {
      if (cards.includes(card)) {
        controls.push(cardViewOf(card).control)
      }
    }

    return controls
  }

  function arrangeGroups({board, layout}) {
    const suitChildren = []

    for (const suitIndex of SUITS.keys()) {
      const pile = foundationPlace(suitIndex)
      suitChildren.push(suitSlots.get(pile.suit))

      for (const control of controlsIn({board, layout, pile})) {
        suitChildren.push(control)
      }
    }

    arrange({parent: suitGroup, children: suitChildren})
    const wasteControls = controlsIn({board, layout, pile: WASTE_PLACE})
    arrange({parent: deckGroup, children: [...wasteControls, stock.control]})

    for (const [column, {columnGroup, slot}] of columns.entries()) {
      const controls = controlsIn({board, layout, pile: columnPlace(column)})
      arrange({parent: columnGroup, children: [slot, ...controls]})
      writeAttribute({target: columnGroup, name: "aria-label", value: columnName({board, column})})
    }
  }

  // The slides of the cards that `layout` stands elsewhere than they stood in
  // the same room and the same deal, and of those let go, each from where its
  // face is now. A card of `shifts` is where its pointer has it.
  function slidesTo({board, layout, shifts, height, isMotionReduced}) {
    const isSameRoom = drawn.width === layout.width && drawn.height === height
    const isSlid = isSameRoom && drawn.dealNumber === board.dealNumber
    const slides = []
    const isStill = isMotionReduced || !isSlid

    if (isStill) {
      return slides
    }

    for (const {card, x, y} of layout.cards) {
      const isPlaced = shifts.has(card) || !drawn.places.has(card)

      if (isPlaced) {
        continue
      }

      const before = drawn.places.get(card)
      const {control, face} = cardViewOf(card)
      const isMoved = before.x !== x || before.y !== y
      const isSlideDue = isMoved || control.hasAttribute("data-lifted")

      if (isSlideDue) {
        const offset = offsetOf(face)
        slides.push({face, x: before.x + offset.x - x, y: before.y + offset.y - y})
      }
    }

    return slides
  }

  function draw({board, focus, pickedCards, lifts, width, height, isMotionReduced}) {
    const layout = layoutOf({board, width, height})
    const shifts = shiftsOf(lifts)
    const slides = slidesTo({board, layout, shifts, height, isMotionReduced})
    root.hidden = false
    writeSizes(layout)
    drawBacks(layout)
    drawStock({layout, board, focus})

    for (const [suitIndex, suit] of SUITS.entries()) {
      drawSlot({slot: suitSlots.get(suit), pile: foundationPlace(suitIndex), layout, board, focus})
    }

    for (const [column, {slot}] of columns.entries()) {
      drawSlot({slot, pile: columnPlace(column), layout, board, focus})
    }

    arrangeGroups({board, layout})
    const places = new Map()

    for (const standing of layout.cards) {
      drawCard({standing, board, focus, pickedCards, shifts})
      places.set(standing.card, {x: standing.x, y: standing.y})
    }

    drawn = {dealNumber: board.dealNumber, width, height, places, layout}

    for (const slide of slides) {
      startSlide(slide)
    }
  }

  function hide() {
    root.hidden = true
    drawn = NOTHING_DRAWN
  }

  function pileUnder({card, x, y}) {
    assertCondition(drawn.layout !== null, "solitaire table: a board with a lifted card is drawn")
    return dropPlaceOf({layout: drawn.layout, card, x, y})
  }

  function controlAt(place) {
    switch (place.kind) {
      case PlaceKind.card:
        return cardViewOf(place.card).control
      case PlaceKind.stock:
        return stock.control
      case PlaceKind.foundation:
        return suitSlots.get(place.suit)
      case PlaceKind.column:
        return columns[place.column].slot
      default:
        return unreachable(place.kind, "solitaire table: a control of unknown kind")
    }
  }

  fill()
  return Object.freeze({
    root,
    /**
     * Draws `board` in a room of `width` and `height` pixels, with its one tab
     * stop at the place `focus`, `pickedCards` marked, the first of them
     * pressed, and the cards of `lifts` away from their places. A card that was
     * drawn elsewhere slides to its place, unless `isMotionReduced`. An element
     * that is moved can lose focus.
     */
    draw,
    /** Takes the board out of sight. The next draw slides no card. */
    hide,
    /** The pile that `card` of the board drawn last is over, moved by `x` and `y` from its place, or `NO_PLACE`. */
    pileUnder,
    /** The control of `place`, one of the board drawn last. */
    controlAt
  })
}
