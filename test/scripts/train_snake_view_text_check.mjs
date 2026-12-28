// Checks the words of Train Snake's view: the riders and the best run in its
// header, how a run ended, how it stands to the best one, and what a screen
// reader is told between two states of the games' worker. The runs are written
// out by hand. Run it with `node test/scripts/train_snake_view_text_check.mjs`;
// it exits non-zero on the first case that differs.

import {strictEqual} from "node:assert/strict"
import {TrainSnakeEnding, TrainSnakeStateKind} from "../../assets/js/games_messages.js"
import {NO_TEXT, bestRunText, bestText, changeText, endText, scoreText} from "../../assets/js/train_snake_view_text.js"

const {ready, running, over} = TrainSnakeStateKind
const {crashed, boardFull} = TrainSnakeEnding

function runOf({kind = running, riderCount = 0, bestRiderCount = riderCount, isBestRun = false, ending} = {}) {
  return {kind, riderCount, bestRiderCount, isBestRun, ending}
}

const HEADER = Object.freeze({riderCount: 12, bestRiderCount: 24})
const score = scoreText(HEADER.riderCount)
strictEqual(score, "Riders 12", "the header counts the riders")
const best = bestText(HEADER.bestRiderCount)
strictEqual(best, "Best 24", "the header has the best run")

const endCases = [
  {riderCount: 0, ending: crashed, text: "End of the line: 0 riders"},
  {riderCount: 1, ending: crashed, text: "End of the line: 1 rider"},
  {riderCount: 19, ending: crashed, text: "End of the line: 19 riders"},
  {riderCount: 285, ending: boardFull, text: "You filled the board: 285 riders"}
]

for (const {riderCount, ending, text} of endCases) {
  const run = runOf({kind: over, riderCount, ending})
  strictEqual(endText(run), text, `an end reads ${text}`)
}

const bestCases = [
  {riderCount: 0, bestRiderCount: 0, isBestRun: false, text: NO_TEXT},
  {riderCount: 3, bestRiderCount: 3, isBestRun: true, text: "New best run"},
  {riderCount: 3, bestRiderCount: 3, isBestRun: false, text: "Best run: 3 riders"},
  {riderCount: 0, bestRiderCount: 1, isBestRun: false, text: "Best run: 1 rider"}
]

for (const {text, ...counts} of bestCases) {
  const run = runOf({kind: over, ...counts})
  strictEqual(bestRunText(run), text, `the best run after one of ${run.riderCount} reads "${text}"`)
}

const changeCases = [
  {name: "a step says nothing", before: runOf(), after: runOf(), text: NO_TEXT},
  {name: "a start says nothing", before: runOf({kind: ready}), after: runOf(), text: NO_TEXT},
  {name: "a rider is counted", before: runOf(), after: runOf({riderCount: 1}), text: "1 rider"},
  {
    name: "an end says how the run stands to the best",
    before: runOf({riderCount: 4}),
    after: runOf({kind: over, ending: crashed, riderCount: 4, bestRiderCount: 9}),
    text: "End of the line: 4 riders. Best run: 9 riders."
  },
  {
    name: "a first end without a rider has no best run to name",
    before: runOf(),
    after: runOf({kind: over, ending: crashed}),
    text: "End of the line: 0 riders."
  },
  {
    name: "the last rider and the full board are one announcement",
    before: runOf({riderCount: 284}),
    after: runOf({kind: over, ending: boardFull, riderCount: 285, isBestRun: true}),
    text: "You filled the board: 285 riders. New best run."
  },
  {
    name: "an end drawn again says nothing",
    before: runOf({kind: over, ending: crashed, riderCount: 4}),
    after: runOf({kind: over, ending: crashed, riderCount: 4, bestRiderCount: 30}),
    text: NO_TEXT
  }
]

for (const {name, before, after, text} of changeCases) {
  strictEqual(changeText({before, after}), text, name)
}

console.log("train_snake_view_text_check: every case holds")
