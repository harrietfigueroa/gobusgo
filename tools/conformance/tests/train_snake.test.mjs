// Checks the rules of Train Snake through the games' WebAssembly binding
// against the shared cases: each plays its steps on a run and compares the
// whole run with the one the case gives. The runs of a seed, the readings of a
// run, and the calls refused are checked the same way, and so are the values
// JavaScript alone can hand over.

import {describe, expect, test} from "vitest"
import {fixtureJson} from "../fixtures.mjs"
import {accepted, cellOf, playedRun, stepped, trainOf, unstarted} from "../train_snake_runs.mjs"
import {AssertionError, trainSnake} from "../webassembly_games.mjs"

const cases = await fixtureJson("games/train_snake.json")
const {Ending, Heading, OutcomeKind, PhaseKind} = trainSnake
const TABLES = ["movement", "beginnings", "turns", "pickups", "crashes", "gaps", "pauses", "fullBoards"]
const SEED = 2026
const SEED_COUNT = 2 ** 32

const tableCases = TABLES.flatMap((table) => cases[table])
const startedCases = Array.from(tableCases, fromStart)
const seededCases = Array.from(cases.seededRuns, fromSeed)
const played = [...startedCases, ...seededCases]

function startRun(name) {
  return unstarted(cases.starts[name])
}

function fromStart({name, start, steps, expected}) {
  return {name, start: startRun(start), steps, expected}
}

function fromSeed({name, seed, steps, expected}) {
  return {name, start: trainSnake.newRun(seed), steps, expected}
}

function readUnphasedRun() {
  return trainSnake.riderCount({...open, phase: undefined})
}

function headingNamed(name) {
  return Heading[name]
}

function phaseOf({kind, ending, ...times}) {
  if (ending === undefined) {
    return {kind: PhaseKind[kind], ...times}
  }

  return {kind: PhaseKind[kind], ending: Ending[ending], ...times}
}

// The run a case gives, whose random numbers no fixture writes.
function expectedRun({train, leftCell, turns, platform, phase}, randomState) {
  return {
    train: trainOf(train),
    leftCell: cellOf(leftCell),
    turns: Array.from(turns, headingNamed),
    platform: cellOf(platform),
    randomState,
    phase: phaseOf(phase)
  }
}

// The train of the run before each step of a case, as `previousTrain` tells it
// after the step and as the run before the step held it. A car the step added
// has no cell before it, so it is where it is.
function trainsBefore({start, steps}) {
  const told = []
  const held = []
  let before = start

  for (const step of steps) {
    const outcome = stepped(before, step)
    const run = accepted(outcome)

    if (step.do === "tick") {
      const previous = trainSnake.previousTrain(run)
      const train = run.train.slice()
      train.set(before.train)
      told.push(previous)
      held.push(train)
    }

    before = run
  }

  return {told, held}
}

// A run with a step made, a rider picked up, and a turn queued.
function openRun() {
  const steps = [
    {do: "turn", heading: "right", at: 0},
    {do: "tick", at: 190},
    {do: "turn", heading: "down", at: 200}
  ]
  return playedRun(startRun("riderAhead"), steps)
}

const open = openRun()
const pausedOpen = accepted(trainSnake.pause(open, 250))
const crashed = playedRun(startRun("atTheRightWall"), [{do: "turn", heading: "right", at: 0}, {do: "tick", at: 190}])

const frozenParts = [
  {name: "a run", part: open},
  {name: "a run's turns", part: open.turns},
  {name: "a running phase", part: open.phase},
  {name: "a paused phase", part: pausedOpen.phase},
  {name: "the phase of a run that is over", part: crashed.phase},
  {name: "a phase before the first press", part: trainSnake.newRun(SEED).phase}
]

// Runs no call returns, by the field changed.
const refusedRuns = [
  {name: "a train as a plain list", change: {train: Array.from(open.train)}, failure: "binding: the train's cells are an [object Array], not an [object Uint16Array]"},
  {name: "a train as bytes", change: {train: new Uint8Array(4)}, failure: "binding: the train's cells are an [object Uint8Array], not an [object Uint16Array]"},
  {name: "a train of three parts", change: {train: Uint16Array.of(142, 141, 140)}, failure: "train snake: a train of 3 parts is not from 4 to 289"},
  {name: "no cell left and no null for it", change: {leftCell: undefined}, failure: "leftCell undefined is not a number"},
  {name: "a cell left that is text", change: {leftCell: "139"}, failure: "leftCell 139 is not a number"},
  {name: "a cell left past every count", change: {leftCell: 65_536}, failure: "binding: leftCell 65536 is not a count"},
  {name: "a platform with a fraction", change: {platform: 0.5}, failure: "binding: platform 0.5 is not a count"},
  {name: "no platform and no null for it", change: {platform: undefined}, failure: "platform undefined is not a number"},
  {name: "turns that are text", change: {turns: "up"}, failure: "binding: the turns are an [object String], not an [object Array]"},
  {name: "a queued turn of no heading", change: {turns: ["north"]}, failure: "train snake: an unknown heading: north"},
  {name: "a queued turn left out of its list", change: {turns: new Array(1)}, failure: "train snake: an unknown heading: undefined"},
  {name: "a negative random state", change: {randomState: -1}, failure: "binding: randomState -1 is not a count"},
  {name: "a phase of no kind", change: {phase: {}}, failure: "train snake: an unknown phase: undefined"},
  {name: "a phase of an unknown kind", change: {phase: {kind: "stopped"}}, failure: "train snake: an unknown phase: stopped"},
  {name: "a running phase with no time", change: {phase: {kind: "running"}}, failure: "steppedAtMs undefined is not a number"},
  {name: "a paused phase whose wait is text", change: {phase: {kind: "paused", waitedMs: "0"}}, failure: "waitedMs 0 is not a number"},
  {name: "an end of no kind", change: {turns: [], phase: {kind: "over", ending: "lost", steppedAtMs: 190}}, failure: "train snake: an unknown ending: lost"}
]

const refusedTurns = [
  {name: "a heading no train has", turn: {heading: "north", nowMs: 300}, failure: "train snake: an unknown heading: north"},
  {name: "no heading", turn: {nowMs: 300}, failure: "train snake: an unknown heading: undefined"},
  {name: "a time that is text", turn: {heading: "up", nowMs: "300"}, failure: "nowMs 300 is not a number"},
  {name: "no time", turn: {heading: "up"}, failure: "nowMs undefined is not a number"}
]

const refusedSeeds = [
  {name: "a negative seed", seed: -1, failure: "binding: seed -1 is not a count"},
  {name: "a seed with a fraction", seed: 0.5, failure: "binding: seed 0.5 is not a count"},
  {name: "a seed past 32 bits", seed: SEED_COUNT, failure: `binding: seed ${SEED_COUNT} is not a count`},
  {name: "a seed that is text", seed: "1", failure: "seed 1 is not a number"},
  {name: "no seed", seed: undefined, failure: "seed undefined is not a number"}
]

const timedCalls = [
  {name: "tick", call: trainSnake.tick},
  {name: "pause", call: trainSnake.pause},
  {name: "resume", call: trainSnake.resume}
]

describe("train snake", () => {
  test("the side of the board", () => {
    expect(trainSnake.BOARD_SIDE).toBe(cases.side)
  })

  test.for(cases.newRuns)("a new run of seed $seed", ({seed, platform, randomState}) => {
    const {train} = cases.starts.first
    expect(trainSnake.newRun(seed)).toStrictEqual(unstarted({train, platform, randomState}))
  })

  test.for(played)("$name", ({start, steps, expected}) => {
    const run = playedRun(start, steps)
    expect(run).toStrictEqual(expectedRun(expected, run.randomState))
  })

  test.for(played)("the riders and the heading: $name", ({start, steps, expected}) => {
    const run = playedRun(start, steps)
    const [heading] = expected.train.legs.at(-1)
    expect(trainSnake.riderCount(run)).toBe(expected.riders)
    expect(trainSnake.heading(run)).toBe(Heading[heading])
  })

  test.for(cases.intervals)("the interval after $riders riders", ({train, platform, intervalMs}) => {
    const run = unstarted({train, platform, randomState: 1})
    expect(trainSnake.stepIntervalMs(run)).toBe(intervalMs)
  })

  test.for(seededCases)("where each part was before each step: $name", ({start, steps}) => {
    const {told, held} = trainsBefore({start, steps})
    expect(told).toStrictEqual(held)
  })

  test("a run before its first step was where it is", () => {
    const run = startRun("first")
    expect(trainSnake.previousTrain(run)).toStrictEqual(run.train)
  })

  test.for(frozenParts)("$name is frozen", ({part}) => {
    const isFrozen = Object.isFrozen(part)
    expect(isFrozen).toBe(true)
  })

  test("a call leaves the run it is given as it was", () => {
    const run = openRun()
    const before = structuredClone(run)
    const outcome = trainSnake.tick(run, 380)
    expect(outcome.kind).toBe(OutcomeKind.accepted)
    expect(run).toStrictEqual(before)
  })

  test.for([
    {name: "running", run: open, call: trainSnake.tick},
    {name: "paused", run: pausedOpen, call: trainSnake.resume}
  ])("a $name run copied between threads plays on", ({run, call}) => {
    const copy = structuredClone(run)
    const outcome = call(run, 380)
    expect(outcome.kind).toBe(OutcomeKind.accepted)
    expect(call(copy, 380)).toStrictEqual(outcome)
  })

  test.for(cases.failures)("refused: $name", ({steps, failing, failure}) => {
    const run = playedRun(startRun("first"), steps)
    const call = () => stepped(run, failing)
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  test.for(refusedRuns)("refused: $name", ({change, failure}) => {
    const call = () => trainSnake.riderCount({...open, ...change})
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  // Each browser words the error of a property read from `undefined` its own way.
  test("refused: a run with no phase", () => {
    expect(readUnphasedRun).toThrow(AssertionError)
    expect(readUnphasedRun).toThrow("binding: reading kind threw TypeError")
  })

  test.for(refusedTurns)("refused: $name", ({turn, failure}) => {
    const call = () => trainSnake.turn(open, turn)
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  test.for(refusedSeeds)("refused: $name", ({seed, failure}) => {
    const call = () => trainSnake.newRun(seed)
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  test.for(timedCalls)("refused: a $name at a time that is text", ({call}) => {
    const timed = () => call(open, "300")
    expect(timed).toThrow(AssertionError)
    expect(timed).toThrow(new AssertionError("nowMs 300 is not a number"))
  })
})
