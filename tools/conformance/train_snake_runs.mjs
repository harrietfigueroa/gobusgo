// The runs the Train Snake cases share: a fixture's cells and trains as the
// binding holds them, a run before its first press, and a run after a case's
// steps.

import {expect} from "vitest"
import {fixtureNumber} from "./fixtures.mjs"
import {trainSnake} from "./webassembly_games.mjs"

const {BOARD_SIDE, Heading, OutcomeKind, PhaseKind, PlayRefusal} = trainSnake

// How far a cell's index moves in each heading.
const CELL_CHANGES = Object.freeze({up: -BOARD_SIDE, down: BOARD_SIDE, left: -1, right: 1})

/** The index of the cell a fixture writes as its column and row, or `null` for none. */
export function cellOf(place) {
  let cell = null

  if (place !== null) {
    const [column, row] = place
    cell = row * BOARD_SIDE + column
  }

  return cell
}

/** The cells of a fixture's train, its front first: the cell of its last part, and the legs from there to its front. */
export function trainOf({tail, legs}) {
  let cell = cellOf(tail)
  const cells = [cell]

  for (const [heading, length] of legs) {
    for (let part = 0; part < length; part += 1) {
      cell += CELL_CHANGES[heading]
      cells.push(cell)
    }
  }

  const frontFirst = cells.toReversed()
  return Uint16Array.from(frontFirst)
}

/** The run of a fixture's `train`, `platform`, and `randomState` before its first press. */
export function unstarted({train, platform, randomState}) {
  return {
    train: trainOf(train),
    leftCell: null,
    turns: [],
    platform: cellOf(platform),
    randomState,
    phase: {kind: PhaseKind.ready}
  }
}

/** The run of an accepted `outcome`. */
export function accepted(outcome) {
  expect(outcome.kind).toBe(OutcomeKind.accepted)
  return outcome.run
}

/** What one step of a case answers for `run`. */
export function stepped(run, step) {
  const nowMs = fixtureNumber(step.at)

  switch (step.do) {
    case "turn":
      return trainSnake.turn(run, {heading: Heading[step.heading], nowMs})
    case "tick":
      return trainSnake.tick(run, nowMs)
    case "pause":
      return trainSnake.pause(run, nowMs)
    case "resume":
      return trainSnake.resume(run, nowMs)
    default:
      return expect.unreachable(`no step is named ${step.do}`)
  }
}

/** The run after `steps`, each of which must be refused where the case says so and nowhere else. */
export function playedRun(start, steps) {
  let run = start

  for (const step of steps) {
    const outcome = stepped(run, step)

    if (step.refusal === undefined) {
      run = accepted(outcome)
    } else {
      expect(outcome).toStrictEqual({kind: OutcomeKind.refused, reason: PlayRefusal[step.refusal]})
    }
  }

  return run
}
