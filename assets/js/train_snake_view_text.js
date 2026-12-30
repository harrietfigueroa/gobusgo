// The words of Train Snake's view, from the states the games' worker sent.
// Everything here is pure. Nothing here judges a run: how many riders it has,
// how it ended, and whether it is the best one are read from the state.

import {assertCondition, unreachable} from "#core/assert.js"
import {TrainSnakeEnding, TrainSnakeStateKind} from "./games_messages.js"

/** The text that says nothing. */
export const NO_TEXT = ""

const NO_RIDERS = 0
const ONE_RIDER = 1

/** `riderCount` riders, in words. */
export function ridersText(riderCount) {
  if (riderCount === ONE_RIDER) {
    return "1 rider"
  }

  return `${riderCount} riders`
}

/** The riders of the run, as the header counts them. */
export function scoreText(riderCount) {
  return `Riders ${riderCount}`
}

/** The riders of the best run, as the header has them. */
export function bestText(bestRiderCount) {
  return `Best ${bestRiderCount}`
}

/** How `run`, which is over, ended, and with how many riders. */
export function endText(run) {
  assertCondition(run.kind === TrainSnakeStateKind.over, `train snake view: the end of a run that is ${String(run.kind)}`)
  const riders = ridersText(run.riderCount)

  switch (run.ending) {
    case TrainSnakeEnding.crashed:
      return `End of the line: ${riders}`
    case TrainSnakeEnding.boardFull:
      return `You filled the board: ${riders}`
    default:
      return unreachable(run.ending, "train snake view: an ending of unknown kind")
  }
}

/** How `run`, which is over, stands to the best one, or `NO_TEXT` where no run has had a rider. */
export function bestRunText({isBestRun, bestRiderCount}) {
  if (isBestRun) {
    return "New best run"
  }

  if (bestRiderCount === NO_RIDERS) {
    return NO_TEXT
  }

  return `Best run: ${ridersText(bestRiderCount)}`
}

function endAnnouncement(run) {
  const best = bestRunText(run)

  if (best === NO_TEXT) {
    return `${endText(run)}.`
  }

  return `${endText(run)}. ${best}.`
}

/**
 * What is announced of the state `after`, drawn over the state `before`: the
 * end of the run, or its riders where there are more of them, or `NO_TEXT`.
 */
export function changeText({before, after}) {
  if (after.kind === TrainSnakeStateKind.over) {
    if (before.kind === TrainSnakeStateKind.over) {
      return NO_TEXT
    }

    return endAnnouncement(after)
  }

  if (after.riderCount > before.riderCount) {
    return ridersText(after.riderCount)
  }

  return NO_TEXT
}
