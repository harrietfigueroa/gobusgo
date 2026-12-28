// Checks where Train Snake's view draws each part of the train between two
// cells: the way made of a step, the place and the turn of the locomotive and
// of each car on a straight, in a curve, and at a car just added, and the
// place of the platform. The cells are written out by hand on the board's
// rows. Run it with `node test/scripts/train_snake_drawing_check.mjs`; it
// exits non-zero on the first case that differs.

import {ok, strictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {TRAIN_SNAKE_BOARD_SIDE} from "../../assets/js/games_messages.js"
import {STREETS_PATH, cellTransform, stepProgress, trainDrawing} from "../../assets/js/train_snake_drawing.js"

const HALF_WAY = 0.5
const TOLERANCE = 0.002
const NUMBER_PATTERN = /-?\d+(?:\.\d+)?/g
const CORNER_COUNT = 4
const COORDINATE_COUNT = 2

function cellAt({column, row}) {
  return row * TRAIN_SNAKE_BOARD_SIDE + column
}

function numbersIn(text) {
  const matches = text.match(NUMBER_PATTERN)
  return Array.from(matches, Number)
}

// The points of a path of straight lines.
function pointsIn(path) {
  const numbers = numbersIn(path)
  const points = []

  for (let index = 0; index < numbers.length; index += COORDINATE_COUNT) {
    points.push({x: numbers[index], y: numbers[index + 1]})
  }

  return points
}

// Where the locomotive stands and how it is turned, from its transform, whose
// other two numbers of the turn follow from the first two.
function locomotiveOf(drawing) {
  const [cosine, sine, negativeSine, secondCosine, x, y] = numbersIn(drawing.locomotive)
  ok(negativeSine === -sine, "the locomotive is turned and not slanted")
  strictEqual(secondCosine, cosine, "the locomotive is turned and not stretched")
  return {cosine, sine, x, y}
}

function middleBetween({first, third}) {
  const sum = {x: first.x + third.x, y: first.y + third.y}
  return {x: sum.x * HALF_WAY, y: sum.y * HALF_WAY}
}

// The middle of each car, from the corners of its outline.
function carMiddles(drawing) {
  const corners = pointsIn(drawing.cars)
  const middles = []

  for (let index = 0; index < corners.length; index += CORNER_COUNT) {
    const [first, , third] = corners.slice(index, index + CORNER_COUNT)
    middles.push(middleBetween({first, third}))
  }

  return middles
}

// Whether each number `expected` names is within the tolerance in `actual`.
function near({actual, expected, message}) {
  for (const [name, number] of Object.entries(expected)) {
    const distance = Math.abs(actual[name] - number)
    ok(distance <= TOLERANCE, `${message}: ${name} is ${actual[name]} for ${number}`)
  }
}

function nearPoints({actual, expected, message}) {
  strictEqual(actual.length, expected.length, message)

  for (const [index, point] of expected.entries()) {
    near({actual: actual[index], expected: point, message})
  }
}

// The way made of a step.
{
  const step = {steppedAtMs: 1000, stepIntervalMs: 200}
  const cases = [
    {nowMs: 1000, progress: 0, name: "a step begins at the cells before it"},
    {nowMs: 1050, progress: 0.25, name: "a step goes on evenly"},
    {nowMs: 1200, progress: 1, name: "a step ends in its cells"},
    {nowMs: 9000, progress: 1, name: "a train waits in its cells for the next step"},
    {nowMs: 990, progress: 0, name: "a frame from before the step draws its beginning"}
  ]

  for (const {nowMs, progress, name} of cases) {
    const actual = stepProgress({...step, nowMs})
    strictEqual(actual, progress, name)
  }

  throws(() => stepProgress({...step, stepIntervalMs: 0, nowMs: 1000}), AssertionError, "a step takes time")
}

// A straight, half way to the next cell.
{
  const previousTrain = [cellAt({column: 6, row: 8}), cellAt({column: 5, row: 8}), cellAt({column: 4, row: 8})]
  const train = [cellAt({column: 7, row: 8}), cellAt({column: 6, row: 8}), cellAt({column: 5, row: 8})]
  const drawing = trainDrawing({train, previousTrain, progress: HALF_WAY})
  const locomotive = {x: 7, y: 8.5}
  const cars = [{x: 6, y: 8.5}, {x: 5, y: 8.5}]
  near({actual: locomotiveOf(drawing), expected: {...locomotive, cosine: 1, sine: 0}, message: "the locomotive is half a cell on, pointing right"})
  nearPoints({actual: carMiddles(drawing), expected: cars, message: "each car is half a cell on"})
  nearPoints({actual: pointsIn(drawing.couplings), expected: [locomotive, ...cars], message: "the couplings join the parts"})

  const begun = trainDrawing({train, previousTrain, progress: 0})
  near({actual: locomotiveOf(begun), expected: {x: 6.5, y: 8.5, cosine: 1, sine: 0}, message: "a step begins in the cell before"})
  const ended = trainDrawing({train, previousTrain, progress: 1})
  near({actual: locomotiveOf(ended), expected: {x: 7.5, y: 8.5, cosine: 1, sine: 0}, message: "a step ends in the next cell"})
}

// A curve: the locomotive has turned up out of a row that heads right.
{
  const corner = cellAt({column: 6, row: 8})
  const behind = cellAt({column: 5, row: 8})
  const previousTrain = [corner, behind, cellAt({column: 4, row: 8})]
  const train = [cellAt({column: 6, row: 7}), corner, behind]
  const slant = {cosine: Math.SQRT1_2, sine: -Math.SQRT1_2}
  const begun = trainDrawing({train, previousTrain, progress: 0})
  near({actual: locomotiveOf(begun), expected: {x: 6.5, y: 8.5, cosine: 1, sine: 0}, message: "the locomotive enters the curve as it came"})
  const midway = trainDrawing({train, previousTrain, progress: HALF_WAY})
  near({actual: locomotiveOf(midway), expected: {x: 6.5, y: 8, ...slant}, message: "it stands at 45 degrees half way"})
  const ended = trainDrawing({train, previousTrain, progress: 1})
  near({actual: locomotiveOf(ended), expected: {x: 6.5, y: 7.5, cosine: 0, sine: -1}, message: "it leaves the curve pointing up"})
  const [cornerCar] = carMiddles(ended)
  near({actual: cornerCar, expected: {x: 6.5, y: 8.5}, message: "the car behind it is in the corner"})
  const [first, second] = pointsIn(ended.cars)
  const side = {along: Math.abs(second.x - first.x), across: Math.abs(second.y - first.y)}
  near({actual: side, expected: {along: side.across}, message: "a car in a corner stands at 45 degrees"})
}

// A car the step added stands where it is, turned the way the train left it.
{
  const added = cellAt({column: 4, row: 9})
  const previousTrain = [cellAt({column: 4, row: 7}), cellAt({column: 4, row: 8}), added, added]
  const train = [cellAt({column: 4, row: 6}), cellAt({column: 4, row: 7}), cellAt({column: 4, row: 8}), added]

  for (const progress of [0, HALF_WAY, 1]) {
    const drawing = trainDrawing({train, previousTrain, progress})
    const addedCar = carMiddles(drawing).pop()
    near({actual: addedCar, expected: {x: 4.5, y: 9.5}, message: `the added car stands at ${progress} of the step`})
    const [first, second] = pointsIn(drawing.cars).slice(-CORNER_COUNT)
    near({actual: second, expected: {x: first.x}, message: `the added car points up at ${progress} of the step`})
  }
}

// The windows lie on their car, two lines each.
{
  const train = [cellAt({column: 3, row: 0}), cellAt({column: 2, row: 0})]
  const drawing = trainDrawing({train, previousTrain: train, progress: 1})
  const windowPoints = pointsIn(drawing.windows)
  strictEqual(windowPoints.length, CORNER_COUNT, "a car has a line of windows on each side")
  const middle = {x: 2.5, y: 0.5}

  for (const {x, y} of windowPoints) {
    const isOnCar = Math.abs(x - middle.x) < HALF_WAY && Math.abs(y - middle.y) < HALF_WAY
    ok(isOnCar, "a window lies on its car")
  }
}

// The platform, the streets, and what no state holds.
{
  const platform = cellAt({column: 12, row: 8})
  strictEqual(cellTransform(platform), "translate(12.5 8.5)", "a platform stands in the middle of its cell")
  const lineCount = STREETS_PATH.match(/M/g).length
  const lineCountOneWay = TRAIN_SNAKE_BOARD_SIDE - 1
  strictEqual(lineCount, lineCountOneWay + lineCountOneWay, "a street runs between two rows and two columns")
  const train = [1, 0]
  const refused = [
    {name: "each part was somewhere", drawn: {train, previousTrain: [1], progress: 0}},
    {name: "a step is at most whole", drawn: {train, previousTrain: train, progress: 1.5}},
    {name: "a train has a car", drawn: {train: [1], previousTrain: [1], progress: 0}}
  ]

  for (const {name, drawn} of refused) {
    throws(() => trainDrawing(drawn), AssertionError, name)
  }
}

console.log("train_snake_drawing_check: every case holds")
