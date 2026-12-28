// Where Train Snake's view draws each part of the train, as pure functions of
// the cells the games' worker sent and of the way made of the last step. The
// lengths are in cells: a cell is a unit square of the board, and its middle
// stands half a unit in from its corner.
//
// A part goes in a straight line from the cell it was in to the cell it is in,
// and points from the part behind it to the one ahead, so it turns through a
// curve as its neighbors do.

import {assertCondition} from "#core/assert.js"
import {TRAIN_SNAKE_BOARD_SIDE} from "./games_messages.js"

const PART_COUNT_MIN = 2
const MIDDLE = 0.5
const WAY_WHOLE = 1
// A thousandth of a cell is under a thirtieth of a pixel on the widest board.
const DECIMAL_COUNT = 3

// A car's outline and its two lines of windows, for a car at the origin that
// points right. The line of windows is broken by the stylesheet's dashes.
const CAR_LENGTH_HALF = 0.34
const CAR_WIDTH_HALF = 0.25
const WINDOW_LINE_LENGTH_HALF = 0.27
const WINDOW_LINE_OFFSET = 0.15
const CAR_CORNERS = Object.freeze([
  [-CAR_LENGTH_HALF, -CAR_WIDTH_HALF],
  [CAR_LENGTH_HALF, -CAR_WIDTH_HALF],
  [CAR_LENGTH_HALF, CAR_WIDTH_HALF],
  [-CAR_LENGTH_HALF, CAR_WIDTH_HALF]
])
const WINDOW_LINES = Object.freeze([
  [[-WINDOW_LINE_LENGTH_HALF, -WINDOW_LINE_OFFSET], [WINDOW_LINE_LENGTH_HALF, -WINDOW_LINE_OFFSET]],
  [[-WINDOW_LINE_LENGTH_HALF, WINDOW_LINE_OFFSET], [WINDOW_LINE_LENGTH_HALF, WINDOW_LINE_OFFSET]]
])

/** The lines between the board's rows and between its columns. */
export const STREETS_PATH = streetsPath()

function streetsPath() {
  const lines = []

  for (let place = 1; place < TRAIN_SNAKE_BOARD_SIDE; place += 1) {
    lines.push(`M${place} 0V${TRAIN_SNAKE_BOARD_SIDE}M0 ${place}H${TRAIN_SNAKE_BOARD_SIDE}`)
  }

  return lines.join("")
}

function middleOf(cell) {
  const row = Math.floor(cell / TRAIN_SNAKE_BOARD_SIDE)
  const column = cell % TRAIN_SNAKE_BOARD_SIDE
  return {x: column + MIDDLE, y: row + MIDDLE}
}

/** The transform that moves a drawing around the origin to the middle of `cell`. */
export function cellTransform(cell) {
  const {x, y} = middleOf(cell)
  return `translate(${x} ${y})`
}

/**
 * How much of its last step a train has made at `nowMs`, 0 to 1. `steppedAtMs`
 * is the time of the step by the same clock, and `stepIntervalMs` how long
 * a step takes.
 */
export function stepProgress({steppedAtMs, stepIntervalMs, nowMs}) {
  assertCondition(stepIntervalMs > 0, `train snake drawing: a step takes ${String(stepIntervalMs)} ms`)
  const way = (nowMs - steppedAtMs) / stepIntervalMs
  return Math.min(Math.max(way, 0), WAY_WHOLE)
}

function placeBetween({source, target, progress}) {
  const from = middleOf(source)
  const to = middleOf(target)
  return {x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress}
}

function offsetBetween({source, target}) {
  return {x: target.x - source.x, y: target.y - source.y}
}

// The neighbors a part points along: the front one points from the part behind
// it and the last one to the part ahead.
function neighborsOf({parts, index}) {
  const aheadIndex = Math.max(index - 1, 0)
  const behindIndex = Math.min(index + 1, parts.length - 1)
  return {ahead: parts[aheadIndex], behind: parts[behindIndex]}
}

// The direction of a part, as the cosine and the sine of its turn from
// pointing right. A car the last step added has the part ahead over it as the
// step begins, so it points along their cells.
function directionOf({places, train, index}) {
  const {ahead, behind} = neighborsOf({parts: places, index})
  let offset = offsetBetween({source: behind, target: ahead})
  const isOverlapping = offset.x === 0 && offset.y === 0

  if (isOverlapping) {
    const cells = neighborsOf({parts: train, index})
    offset = offsetBetween({source: middleOf(cells.behind), target: middleOf(cells.ahead)})
  }

  const length = Math.hypot(offset.x, offset.y)
  assertCondition(length > 0, `train snake drawing: the part ${index} has its neighbors in one cell`)
  return {cosine: offset.x / length, sine: offset.y / length}
}

function numberText(number) {
  return number.toFixed(DECIMAL_COUNT)
}

function pointText({x, y}) {
  return `${numberText(x)} ${numberText(y)}`
}

// The path through `points` of a car's own drawing, on the board.
function linePath({points, place, direction}) {
  const {cosine, sine} = direction
  const texts = []

  for (const [along, across] of points) {
    const x = place.x + along * cosine - across * sine
    const y = place.y + along * sine + across * cosine
    texts.push(pointText({x, y}))
  }

  return `M${texts.join("L")}`
}

function transformOf({place, direction}) {
  const {cosine, sine} = direction
  const turn = [cosine, sine, -sine, cosine]
  const numbers = Array.from(turn, numberText)
  return `matrix(${numbers.join(" ")} ${pointText(place)})`
}

function assertTrain({train, previousTrain, progress}) {
  assertCondition(train.length >= PART_COUNT_MIN, `train snake drawing: a train of ${train.length} parts`)
  assertCondition(train.length === previousTrain.length, `train snake drawing: ${previousTrain.length} cells before the step for ${train.length} parts`)
  assertCondition(progress >= 0, `train snake drawing: ${progress} of a step`)
  assertCondition(progress <= WAY_WHOLE, `train snake drawing: ${progress} of a step`)
}

/**
 * How a train is drawn that has made `progress` of the step from the cells
 * `previousTrain` to the cells `train`, the locomotive's first: the
 * `locomotive`'s transform, for a drawing at the origin that points right, and
 * the paths of the `couplings`, a line through every part, of the `cars`, a
 * closed outline each, and of their `windows`, two lines each.
 */
export function trainDrawing({train, previousTrain, progress}) {
  assertTrain({train, previousTrain, progress})
  const places = []

  for (const [index, target] of train.entries()) {
    places.push(placeBetween({source: previousTrain[index], target, progress}))
  }

  const [front, ...followers] = places
  const cars = []
  const windows = []

  for (const [carIndex, place] of followers.entries()) {
    const direction = directionOf({places, train, index: carIndex + 1})
    const outline = linePath({points: CAR_CORNERS, place, direction})
    cars.push(`${outline}Z`)

    for (const points of WINDOW_LINES) {
      windows.push(linePath({points, place, direction}))
    }
  }

  const frontDirection = directionOf({places, train, index: 0})
  const placeTexts = Array.from(places, pointText)
  return {
    locomotive: transformOf({place: front, direction: frontDirection}),
    couplings: `M${placeTexts.join("L")}`,
    cars: cars.join(""),
    windows: windows.join("")
  }
}
