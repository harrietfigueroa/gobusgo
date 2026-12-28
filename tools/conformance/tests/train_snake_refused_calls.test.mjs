// Checks that a Train Snake call refused 1,100 times leaves the games' binding
// working: each case makes one of its reads of a caller's value throw in
// JavaScript, or fails an assertion of the core, repeats it past the 1,024
// slots of wasm-bindgen's table of JavaScript values, and then makes a run and
// starts it. No instance keeps a run, so one from before the failures plays on.

import {describe, expect, test} from "vitest"
import {REFUSED_CALL_COUNT, refusedCallTimeoutMs, refusedCount, revokedProxy, unwritableError} from "../repeated_failures.mjs"
import {AssertionError, trainSnake} from "../webassembly_games.mjs"

const {Heading, OutcomeKind, PhaseKind} = trainSnake
const SEED = 2026
const START = Object.freeze({heading: Heading.right, nowMs: 0})

// A run whose turns throw an error that cannot be written.
function throwingTurns() {
  return {
    ...run,
    get turns() {
      throw unwritableError()
    }
  }
}

function detachedTrain() {
  const train = new Uint16Array(4)
  train.buffer.transfer()
  return train
}

const run = trainSnake.newRun(SEED)

const refusedCalls = [
  {name: "a run of a seed that cannot be written", call: () => trainSnake.newRun(unwritableError())},
  {name: "a run that is null", call: () => trainSnake.heading(null)},
  {name: "a run of a revoked proxy", call: () => trainSnake.tick(revokedProxy(), 0)},
  {name: "a run whose turns throw an unwritable error", call: () => trainSnake.riderCount(throwingTurns())},
  {name: "a run whose turns are a revoked proxy", call: () => trainSnake.riderCount({...run, turns: revokedProxy()})},
  {name: "a run with a turn that cannot be written", call: () => trainSnake.riderCount({...run, turns: [unwritableError()]})},
  {name: "a run whose train was transferred away", call: () => trainSnake.previousTrain({...run, train: detachedTrain()})},
  {name: "a run whose phase is a revoked proxy", call: () => trainSnake.stepIntervalMs({...run, phase: revokedProxy()})},
  {name: "a turn of a revoked proxy", call: () => trainSnake.turn(run, revokedProxy())},
  {name: "a time before the clock's zero", call: () => trainSnake.pause(run, -1)}
]

describe("train snake refused calls", () => {
  test.for(refusedCalls)("$name, repeated, leaves the binding working", ({call}) => {
    const count = refusedCount({call, errorClass: AssertionError})
    const again = trainSnake.newRun(SEED)
    const started = trainSnake.turn(run, START)

    expect(count).toBe(REFUSED_CALL_COUNT)
    expect(again).toStrictEqual(run)
    expect(started).toStrictEqual({kind: OutcomeKind.accepted, run: {...run, phase: {kind: PhaseKind.running, steppedAtMs: 0}}})
  }, refusedCallTimeoutMs)
})
