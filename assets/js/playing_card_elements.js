// A playing card as the page draws it: its face, its back, and the slide of
// either from one place to another. A face and a back fill the element they are
// put in, which stands in a table of the class `playing-cards`, and neither has
// a name, which is that element's to give.

import {element} from "./dom_element.js"
import {svgElement, writeStyle} from "./game_view_parts.js"
import {SUITS, suitAndRankOf} from "./playing_card.js"

const SLIDE_MS = 160
const SLIDE_EASING = "ease-out"
const SHAPE_VIEW_BOX = "0 0 24 24"
const BACK_VIEW_BOX = "0 0 48 68"
const RANK_TEXTS = Object.freeze(["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"])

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

// A map of two lines that cross, with a stop on each, in a frame.
const BACK_FRAME_PATH = "M4 4H44V64H4Z"
const BACK_LINES_PATH = "M12 -2V20L36 36V70 M36 -2V14L12 40V70"
const BACK_STOPS_PATH = "M12 12a3 3 0 1 0 .01 0 M36 48a3 3 0 1 0 .01 0"

/** A drawing of `path`, on a square of 24 by 24. */
export function shapeElement({className, path}) {
  const shape = svgElement({tag: "svg", attributes: {class: className, viewBox: SHAPE_VIEW_BOX, "aria-hidden": "true"}})
  const outline = svgElement({tag: "path", attributes: {d: path}})
  shape.append(outline)
  return shape
}

/** The shape of the suit at `suitIndex` of `SUITS`. */
export function suitElement({className, suitIndex}) {
  return shapeElement({className, path: SUIT_PATHS[suitIndex]})
}

function artElement({suitIndex, rank}) {
  if (picturePaths.has(rank)) {
    return shapeElement({className: "playing-card-art playing-card-line-art", path: picturePaths.get(rank)})
  }

  return suitElement({className: "playing-card-art", suitIndex})
}

/** The face of `card`. */
export function faceElement(card) {
  const {suitIndex, rank} = suitAndRankOf(card)
  const face = element({tag: "span", className: "playing-card-face"})
  face.dataset.suit = SUITS[suitIndex]
  face.setAttribute("aria-hidden", "true")
  const rankElement = element({tag: "span", className: "playing-card-rank", text: RANK_TEXTS[rank]})
  const pip = suitElement({className: "playing-card-pip", suitIndex})
  const art = artElement({suitIndex, rank})
  face.append(rankElement, pip, art)
  return face
}

/** The back of a card, the same for each. */
export function backElement() {
  const back = element({tag: "span", className: "playing-card-back"})
  back.setAttribute("aria-hidden", "true")
  const picture = svgElement({tag: "svg", attributes: {class: "playing-card-back-picture", viewBox: BACK_VIEW_BOX, preserveAspectRatio: "none"}})
  picture.append(
    svgElement({tag: "path", attributes: {class: "playing-card-back-frame", d: BACK_FRAME_PATH}}),
    svgElement({tag: "path", attributes: {class: "playing-card-back-lines", d: BACK_LINES_PATH}}),
    svgElement({tag: "path", attributes: {class: "playing-card-back-stops", d: BACK_STOPS_PATH}})
  )
  back.append(picture)
  return back
}

/** Stands `target`, the element of a card, `x` and `y` pixels from the corner of the element that holds it. */
export function standAt({target, x, y}) {
  writeStyle({target, name: "left", value: `${x}px`})
  writeStyle({target, name: "top", value: `${y}px`})
}

/** How far `side`, a face or a back, is drawn from its place, in the middle of a slide or moved by a style. */
export function offsetOf(side) {
  const {transform} = getComputedStyle(side)
  const {m41: x, m42: y} = new DOMMatrixReadOnly(transform)
  return {x, y}
}

/** Ends the slides of `side`, a face or a back, which is at its place at once. */
export function endSlides(side) {
  for (const animation of side.getAnimations()) {
    animation.cancel()
  }
}

/** Slides `side`, a face or a back, to its place from `x` and `y` pixels beside it, over all that stand still. */
export function startSlide({side, x, y}) {
  endSlides(side)
  const from = {transform: `translate(${x}px, ${y}px)`, zIndex: 1}
  const to = {transform: "none", zIndex: 1}
  side.animate([from, to], {duration: SLIDE_MS, easing: SLIDE_EASING})
}
