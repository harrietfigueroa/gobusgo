// Checks a session of Train Snake as the games' worker plays it, over the
// rules of the core through the games' WebAssembly binding: each step is
// handed what the rider did or that its wake is due, with a time and the seeds
// of its runs written out by hand, and the check compares what it sends to
// draw and to store and when it next wakes. Run it after
// `mix gobusgo.assets.core` with `node test/scripts/train_snake_session_check.mjs`;
// it exits non-zero on the first case that differs.

import {deepStrictEqual, fail, notDeepStrictEqual, ok, strictEqual, throws} from "node:assert/strict"
import {readFileSync} from "node:fs"
import {
  AnswerKind,
  FinishKind,
  HighScoreList,
  TRAIN_SNAKE_BOARD_SIDE,
  TrainSnakeActionKind,
  TrainSnakeEnding,
  TrainSnakeHeading,
  TrainSnakeStateKind,
  TrainSnakeValueKind
} from "../../assets/js/games_messages.js"
import {WakeKind} from "../../assets/js/games_worker_sessions.js"
import {trainSnakeGame} from "../../assets/js/train_snake_session.js"
import * as binding from "../../priv/static/assets/games/gobusgo_games.js"

const MODULE_URL = new URL("../../priv/static/assets/games/gobusgo_games_bg.wasm", import.meta.url)
const FIRST_SEED = 7
const SECOND_SEED = 4_294_967_295
const RUN_ID = "a run"
const NO_FINISH = Object.freeze({kind: FinishKind.none})
const INTERVAL_MS_FIRST = 190
const INTERVAL_MS_AFTER_ONE = 186
const START_MS = 1000
const LONG_MS = 5000
// The best run of another tab, more than any run here picks up.
const OTHER_BEST = 5
// The rows of the board filled one way and then the other.
const WAY_COUNT = 2
const NO_WAKE = Object.freeze({kind: WakeKind.none})
// More than the steps between two platforms, times the riders of a case.
const STEP_COUNT_MAX = 200
const {up: UP, down: DOWN, left: LEFT, right: RIGHT} = TrainSnakeHeading
const OPPOSITES = Object.freeze({[UP]: DOWN, [DOWN]: UP, [LEFT]: RIGHT, [RIGHT]: LEFT})

const module = readFileSync(MODULE_URL)
binding.initSync({module})
const AssertionError = binding.assertionErrorClass()
// The train of a new run, which heads right.
const trainFirst = Array.from(binding.trainSnakeNewRun(FIRST_SEED).train)
const [frontFirst] = trainFirst
const trainStepped = movedTo({train: trainFirst, front: frontFirst + 1})
const trainTurnedUp = movedTo({train: trainStepped, front: frontFirst + 1 - TRAIN_SNAKE_BOARD_SIDE})

// `train` one cell on, its locomotive in the cell `front`.
function movedTo({train, front}) {
  const followers = Array.from(train)
  followers.pop()
  return [front, ...followers]
}

function drawFirstSeed() {
  return FIRST_SEED
}

function drawRunId() {
  return RUN_ID
}

function finishOfRiders(score) {
  return {kind: FinishKind.finished, finishId: RUN_ID, list: HighScoreList.trainSnake, score}
}

// A game whose runs take `seeds` in order.
function gameOf(seeds) {
  const remaining = Array.from(seeds)

  function drawSeed() {
    ok(remaining.length > 0, "a seed is drawn for each run and for nothing else")
    return remaining.shift()
  }

  return trainSnakeGame({binding, drawSeed, drawRunId})
}

function started({seeds = [FIRST_SEED], bestRiderCount = 0} = {}) {
  const game = gameOf(seeds)
  const step = game.start({options: {bestRiderCount}, nowMs: 0})
  return {game, step}
}

function act({game, step, action, nowMs}) {
  return game.act({session: step.session, action, nowMs})
}

function turn({game, step, heading, nowMs}) {
  return act({game, step, action: {kind: TrainSnakeActionKind.turn, heading}, nowMs})
}

function woken({game, step}) {
  return game.wake({session: step.session, nowMs: step.wake.atMs})
}

function running({seeds, bestRiderCount, heading = RIGHT} = {}) {
  const {game, step} = started({seeds, bestRiderCount})
  const first = turn({game, step, heading, nowMs: START_MS})
  return {game, step: first}
}

function kindOf({kind}) {
  return kind
}

function kindsOf(step) {
  return Array.from(step.answers, kindOf)
}

function isStateAnswer({kind}) {
  return kind === AnswerKind.state
}

function isStoreAnswer({kind}) {
  return kind === AnswerKind.store
}

function stateOf(step) {
  return step.answers.find(isStateAnswer).state
}

function storeOf(step) {
  return step.answers.find(isStoreAnswer).value
}

function placeOf(cell) {
  return {column: cell % TRAIN_SNAKE_BOARD_SIDE, row: Math.floor(cell / TRAIN_SNAKE_BOARD_SIDE)}
}

// The headings that bring the locomotive nearer to the platform.
function headingsToPlatform({train, platform}) {
  const front = placeOf(train[0])
  const goal = placeOf(platform)
  const ways = [
    {heading: RIGHT, isNearer: goal.column > front.column},
    {heading: LEFT, isNearer: goal.column < front.column},
    {heading: DOWN, isNearer: goal.row > front.row},
    {heading: UP, isNearer: goal.row < front.row}
  ]
  const nearer = []

  for (const {heading, isNearer} of ways) {
    if (isNearer) {
      nearer.push(heading)
    }
  }

  return nearer
}

// The heading of the next step on the way to the platform: straight on where
// that is nearer, and to a side with room where the way there is behind.
function headingNext(state) {
  const nearer = headingsToPlatform(state)

  if (nearer.includes(state.heading)) {
    return state.heading
  }

  const [ahead] = nearer.filter((heading) => heading !== OPPOSITES[state.heading])

  if (ahead !== undefined) {
    return ahead
  }

  const {column, row} = placeOf(state.train[0])
  const isVertical = state.heading === UP || state.heading === DOWN

  if (isVertical) {
    return sideWithRoom({position: column, before: LEFT, after: RIGHT})
  }

  return sideWithRoom({position: row, before: UP, after: DOWN})
}

function sideWithRoom({position, before, after}) {
  if (position > 0) {
    return before
  }

  return after
}

// Rides from platform to platform and gives each step that a rider boarded in,
// `riderCount` of them.
function boardings({game, step, riderCount}) {
  const boarded = []
  let drawn = step

  for (let stepCount = 0; stepCount < STEP_COUNT_MAX; stepCount += 1) {
    const state = stateOf(drawn)
    strictEqual(state.kind, TrainSnakeStateKind.running, "the ride goes on")
    const turned = turn({game, step: drawn, heading: headingNext(state), nowMs: drawn.wake.atMs - 1})
    drawn = woken({game, step: turned})

    if (stateOf(drawn).riderCount > state.riderCount) {
      boarded.push(drawn)
    }

    if (boarded.length === riderCount) {
      return boarded
    }
  }

  return fail("the ride went on past its bound")
}

// Rides straight on to the end of the run.
function crashed({game, step}) {
  let drawn = step

  for (let stepCount = 0; stepCount < STEP_COUNT_MAX; stepCount += 1) {
    drawn = woken({game, step: drawn})

    if (stateOf(drawn).kind === TrainSnakeStateKind.over) {
      return drawn
    }
  }

  return fail("the run went on past its bound")
}

// The page's names and the side of its board are the core's.
deepStrictEqual({...binding.trainSnakeHeadingNames()}, {...TrainSnakeHeading}, "the headings are the core's")
deepStrictEqual({...binding.trainSnakePhaseKindNames()}, {...TrainSnakeStateKind}, "the kinds of a state are the core's phases")
deepStrictEqual({...binding.trainSnakeEndingNames()}, {...TrainSnakeEnding}, "the endings are the core's")
strictEqual(TRAIN_SNAKE_BOARD_SIDE, binding.trainSnakeBoardSide(), "the side of the board is the core's")

// A start draws the run of its seed, which waits for the first press.
{
  const {step} = started()
  const expected = {
    kind: TrainSnakeStateKind.ready,
    train: trainFirst,
    previousTrain: trainFirst,
    heading: RIGHT,
    platform: binding.trainSnakeNewRun(FIRST_SEED).platform,
    riderCount: 0,
    stepIntervalMs: INTERVAL_MS_FIRST,
    stepAgeMs: 0,
    bestRiderCount: 0,
    isBestRun: false
  }
  deepStrictEqual(step.answers, [{kind: AnswerKind.state, state: expected}], "a new run is drawn, in plain arrays, and nothing is stored of it")
  deepStrictEqual(step.wake, NO_WAKE, "a run that waits for a press wakes for nothing")
  const {step: other} = started({seeds: [SECOND_SEED]})
  strictEqual(stateOf(other).platform, binding.trainSnakeNewRun(SECOND_SEED).platform, "another seed gives its own run")
  notDeepStrictEqual(stateOf(other).platform, expected.platform, "with its platform elsewhere")
}

// What a run that waits refuses.
{
  const {game, step} = started()
  const refused = [
    {kind: TrainSnakeActionKind.turn, heading: LEFT},
    {kind: TrainSnakeActionKind.pause},
    {kind: TrainSnakeActionKind.resume},
    {kind: TrainSnakeActionKind.newRun, bestRiderCount: 9}
  ]

  for (const action of refused) {
    deepStrictEqual(act({game, step, action, nowMs: 5}), {...step, answers: []}, `a ${action.kind} before the first press changes nothing`)
  }
}

// The steps.
{
  const {game, step: ready} = started()
  const first = turn({game, step: ready, heading: RIGHT, nowMs: START_MS})
  strictEqual(stateOf(first).kind, TrainSnakeStateKind.running, "a press starts the run")
  deepStrictEqual(kindsOf(first), [AnswerKind.state], "and stores nothing")
  deepStrictEqual(stateOf(first).train, trainFirst, "with the train where it stood")
  strictEqual(stateOf(first).stepAgeMs, 0, "its interval begins at the press")
  deepStrictEqual(first.wake, {kind: WakeKind.due, atMs: START_MS + INTERVAL_MS_FIRST}, "the first step is due an interval later")

  const stepped = woken({game, step: first})
  deepStrictEqual(kindsOf(stepped), [AnswerKind.state], "a step is drawn, and stores nothing")
  deepStrictEqual(stateOf(stepped).train, trainStepped, "the train is one cell on")
  deepStrictEqual(stateOf(stepped).previousTrain, trainFirst, "and each part's cell before is told")
  strictEqual(stateOf(stepped).stepAgeMs, 0, "a step drawn as it is made has no age")
  deepStrictEqual(stepped.wake, {kind: WakeKind.due, atMs: first.wake.atMs + INTERVAL_MS_FIRST}, "the next step is due an interval after it")

  const lateMs = 5000.75
  const late = game.wake({session: first.session, nowMs: lateMs})
  deepStrictEqual(stateOf(late).train, trainStepped, "a late wake makes one step")
  strictEqual(stateOf(late).stepAgeMs, lateMs % 1, "a step counts from its whole millisecond")
  deepStrictEqual(late.wake, {kind: WakeKind.due, atMs: Math.floor(lateMs) + INTERVAL_MS_FIRST}, "and the next is due an interval after it, the rest dropped")

  const early = game.wake({session: first.session, nowMs: first.wake.atMs - 1})
  deepStrictEqual(early, {...first, answers: []}, "a wake before the step is due sleeps again until it is")
}

// A turn while the train runs is queued for its next step, which draws it.
{
  const {game, step} = running()
  const nowMs = step.wake.atMs - 1
  const queued = turn({game, step, heading: UP, nowMs})
  deepStrictEqual(queued.answers, [], "a queued turn draws nothing by itself")
  deepStrictEqual(queued.wake, step.wake, "and leaves the next step when it was due")
  const second = turn({game, step: queued, heading: LEFT, nowMs})
  const full = turn({game, step: second, heading: DOWN, nowMs})
  deepStrictEqual(full, {...second, answers: []}, "a third turn changes nothing")
  const again = act({game, step: queued, action: {kind: TrainSnakeActionKind.resume}, nowMs})
  deepStrictEqual(again, {...queued, answers: []}, "a resume of a running run changes nothing")
  const anew = act({game, step: queued, action: {kind: TrainSnakeActionKind.newRun, bestRiderCount: 9}, nowMs})
  deepStrictEqual(anew, {...queued, answers: []}, "nor does a new run")
  const straight = woken({game, step: running({heading: UP}).step})
  strictEqual(stateOf(straight).train[0], frontFirst - TRAIN_SNAKE_BOARD_SIDE, "a first press to a side turns the first step")
  const stepped = woken({game, step})
  const turnedUp = turn({game, step: stepped, heading: UP, nowMs: stepped.wake.atMs - 1})
  const drawn = woken({game, step: turnedUp})
  deepStrictEqual(stateOf(drawn).train, trainTurnedUp, "the turn is taken at the next step")
  strictEqual(stateOf(drawn).heading, UP, "and its heading told")
}

// A pause and a resume.
{
  const waitedMs = 60
  const resumedMs = 9000
  const {game, step} = running()
  const paused = act({game, step, action: {kind: TrainSnakeActionKind.pause}, nowMs: START_MS + waitedMs})
  strictEqual(stateOf(paused).kind, TrainSnakeStateKind.paused, "a pause is drawn")
  strictEqual(stateOf(paused).stepAgeMs, waitedMs, "with the part of the interval that had passed")
  deepStrictEqual(kindsOf(paused), [AnswerKind.state], "and stores nothing")
  deepStrictEqual(paused.wake, NO_WAKE, "a paused run wakes for nothing")

  const refused = [
    {kind: TrainSnakeActionKind.turn, heading: UP},
    {kind: TrainSnakeActionKind.pause},
    {kind: TrainSnakeActionKind.newRun, bestRiderCount: 9}
  ]

  for (const action of refused) {
    deepStrictEqual(act({game, step: paused, action, nowMs: 8000}), {...paused, answers: []}, `a ${action.kind} of a paused run changes nothing`)
  }

  const resumed = act({game, step: paused, action: {kind: TrainSnakeActionKind.resume}, nowMs: resumedMs})
  strictEqual(stateOf(resumed).kind, TrainSnakeStateKind.running, "a resume sets it going")
  deepStrictEqual(stateOf(resumed).train, trainFirst, "and moves nothing by itself")
  strictEqual(stateOf(resumed).stepAgeMs, waitedMs, "from where it stood between two cells")
  deepStrictEqual(resumed.wake, {kind: WakeKind.due, atMs: resumedMs + INTERVAL_MS_FIRST - waitedMs}, "with the rest of the interval to go")

  const overdue = act({game, step, action: {kind: TrainSnakeActionKind.pause}, nowMs: START_MS + LONG_MS})
  strictEqual(stateOf(overdue).stepAgeMs, INTERVAL_MS_FIRST, "a step's age is at most its interval")
}

// Riders: each one shortens the interval, and one past the best run is stored.
{
  const {game, step} = running({bestRiderCount: 1})
  const [one, two, three] = boardings({game, step, riderCount: 3})
  strictEqual(stateOf(one).stepIntervalMs, INTERVAL_MS_AFTER_ONE, "a rider shortens the interval")
  deepStrictEqual(one.wake, {kind: WakeKind.due, atMs: one.session.run.phase.steppedAtMs + INTERVAL_MS_AFTER_ONE}, "and the next step comes sooner")
  strictEqual(stateOf(one).train.length, stateOf(one).previousTrain.length, "the car a rider adds has a cell before too")
  deepStrictEqual(kindsOf(one), [AnswerKind.state], "a run no better than the best stores nothing")
  strictEqual(stateOf(one).bestRiderCount, 1, "the best run is told")
  strictEqual(stateOf(one).isBestRun, false, "and that another run set it")
  deepStrictEqual(kindsOf(two), [AnswerKind.state, AnswerKind.store], "a rider past the best run is stored")
  deepStrictEqual(storeOf(two), {kind: TrainSnakeValueKind.best, riderCount: 2}, "as the best run's riders, and nothing else of the run")
  deepStrictEqual(two.answers.find(isStoreAnswer).finish, NO_FINISH, "which goes on")
  strictEqual(stateOf(two).bestRiderCount, stateOf(two).riderCount, "this run is the best")
  strictEqual(stateOf(two).isBestRun, true, "and is told as such")
  deepStrictEqual(storeOf(three), {kind: TrainSnakeValueKind.best, riderCount: 3}, "each further rider is stored")
  const onward = woken({game, step: three})
  deepStrictEqual(kindsOf(onward), [AnswerKind.state], "a step with no rider stores nothing")
}

// The end of a run, and the run after it.
{
  const {game, step} = running({seeds: [FIRST_SEED, SECOND_SEED]})
  const [boarded] = boardings({game, step, riderCount: 1})
  const over = crashed({game, step: boarded})
  const {ending, kind, stepAgeMs, stepIntervalMs, riderCount, bestRiderCount, isBestRun} = stateOf(over)
  strictEqual(kind, TrainSnakeStateKind.over, "a wall ends the run")
  strictEqual(ending, TrainSnakeEnding.crashed, "as a crash")
  strictEqual(stepAgeMs, stepIntervalMs, "with the train arrived in its cells")
  deepStrictEqual({riderCount, bestRiderCount, isBestRun}, {riderCount: 1, bestRiderCount: 1, isBestRun: true}, "with its riders, the best run, and that this run set it")
  deepStrictEqual(kindsOf(over), [AnswerKind.state, AnswerKind.store], "the end is drawn, and its finish sent")
  const endStore = over.answers.find(isStoreAnswer)
  const endFinish = finishOfRiders(1)
  deepStrictEqual(endStore, {kind: AnswerKind.store, value: {kind: TrainSnakeValueKind.none}, finish: endFinish}, "with nothing to store, since the best run was stored before the crash")
  deepStrictEqual(over.wake, NO_WAKE, "a run that is over wakes for nothing")
  const reopened = act({game, step: over, action: {kind: TrainSnakeActionKind.reopen, bestRiderCount: 1}, nowMs: 80_000})
  deepStrictEqual(stateOf(reopened), stateOf(over), "a run opened again long after its end is drawn as it ended")
  deepStrictEqual(kindsOf(reopened), [AnswerKind.state], "and sends its finish no more")

  const refused = [
    {kind: TrainSnakeActionKind.turn, heading: UP},
    {kind: TrainSnakeActionKind.pause},
    {kind: TrainSnakeActionKind.resume}
  ]

  for (const action of refused) {
    deepStrictEqual(act({game, step: over, action, nowMs: 90_000}), {...over, answers: []}, `a ${action.kind} after the end changes nothing`)
  }

  const anew = act({game, step: over, action: {kind: TrainSnakeActionKind.newRun, bestRiderCount: 0}, nowMs: 90_000})
  strictEqual(stateOf(anew).kind, TrainSnakeStateKind.ready, "a new run waits for its first press")
  strictEqual(stateOf(anew).platform, binding.trainSnakeNewRun(SECOND_SEED).platform, "and is of a seed of its own")
  strictEqual(stateOf(anew).riderCount, 0, "with no rider")
  strictEqual(stateOf(anew).bestRiderCount, 1, "the best run is kept where storage gives none, as blocked storage does")
  strictEqual(stateOf(anew).isBestRun, false, "and is no longer this run")
  deepStrictEqual(anew.wake, NO_WAKE, "and wakes for nothing")
}

// An end with no rider, and one of a run that another beat.
{
  const {game, step} = running()
  const empty = crashed({game, step})
  deepStrictEqual(kindsOf(empty), [AnswerKind.state], "a run with no rider has no finish")
  const {game: other, step: begun} = running({bestRiderCount: OTHER_BEST})
  const [boarded] = boardings({game: other, step: begun, riderCount: 1})
  const over = crashed({game: other, step: boarded})
  deepStrictEqual(over.answers.find(isStoreAnswer).finish, finishOfRiders(1), "a run that is not the best has one all the same")
}

// The best run other tabs stored since, over a run with two riders that the
// session holds as the best of its own.
{
  const {game, step} = running()
  const [, boarded] = boardings({game, step, riderCount: 2})
  const cases = [
    {name: "a higher one", bestRiderCount: OTHER_BEST, expected: {bestRiderCount: OTHER_BEST, isBestRun: false}},
    {name: "its own", bestRiderCount: 2, expected: {bestRiderCount: 2, isBestRun: true}},
    {name: "a lower one", bestRiderCount: 1, expected: {bestRiderCount: 2, isBestRun: true}},
    {name: "none", bestRiderCount: 0, expected: {bestRiderCount: 2, isBestRun: true}}
  ]

  for (const {name, bestRiderCount, expected} of cases) {
    const reopened = act({game, step: boarded, action: {kind: TrainSnakeActionKind.reopen, bestRiderCount}, nowMs: boarded.wake.atMs - 1})
    const {bestRiderCount: best, isBestRun, kind, train} = stateOf(reopened)
    deepStrictEqual({bestRiderCount: best, isBestRun}, expected, `a reopen over ${name}`)
    deepStrictEqual({kind, train}, {kind: TrainSnakeStateKind.running, train: stateOf(boarded).train}, `a reopen over ${name} draws the run as it is`)
    deepStrictEqual(kindsOf(reopened), [AnswerKind.state], `a reopen over ${name} stores nothing`)
    deepStrictEqual(reopened.wake, boarded.wake, `a reopen over ${name} leaves the next step when it was due`)
  }

  const {game: behind, step: waiting} = started({bestRiderCount: OTHER_BEST})
  const lower = act({game: behind, step: waiting, action: {kind: TrainSnakeActionKind.reopen, bestRiderCount: 3}, nowMs: 5})
  strictEqual(stateOf(lower).bestRiderCount, OTHER_BEST, "a reopen never lowers the best run")

  const {game: other, step: begun} = running({seeds: [FIRST_SEED, SECOND_SEED]})
  const over = crashed({game: other, step: begun})
  const anew = act({game: other, step: over, action: {kind: TrainSnakeActionKind.newRun, bestRiderCount: OTHER_BEST}, nowMs: 90_000})
  strictEqual(stateOf(anew).bestRiderCount, OTHER_BEST, "a new run takes the best another tab stored")
}

// The whole board, over a run one step from it, which the rules are made to
// begin with here: the train goes to and fro along the rows, and its last cell
// has the platform.
{
  const cellCount = TRAIN_SNAKE_BOARD_SIDE * TRAIN_SNAKE_BOARD_SIDE
  const cells = []

  for (let index = 0; index < cellCount; index += 1) {
    const {column, row} = placeOf(index)

    if (row % WAY_COUNT === 0) {
      cells.push(index)
    } else {
      cells.push(row * TRAIN_SNAKE_BOARD_SIDE + TRAIN_SNAKE_BOARD_SIDE - 1 - column)
    }
  }

  const platform = cells.pop()
  cells.reverse()
  const nearlyFull = {...binding.trainSnakeNewRun(FIRST_SEED), train: Uint16Array.from(cells), platform}
  const game = trainSnakeGame({binding: {...binding, trainSnakeNewRun: () => nearlyFull}, drawSeed: drawFirstSeed, drawRunId})
  const ready = game.start({options: {bestRiderCount: 0}, nowMs: 0})
  const step = turn({game, step: ready, heading: RIGHT, nowMs: START_MS})
  const full = woken({game, step})
  const {kind, ending, stepAgeMs, riderCount} = stateOf(full)
  deepStrictEqual({kind, ending}, {kind: TrainSnakeStateKind.over, ending: TrainSnakeEnding.boardFull}, "a full board ends the run")
  strictEqual(stateOf(full).platform, null, "with no platform left")
  strictEqual(stepAgeMs, 0, "and its last step still to draw")
  deepStrictEqual(full.answers.slice(1), [
    {kind: AnswerKind.store, value: {kind: TrainSnakeValueKind.best, riderCount}, finish: NO_FINISH},
    {kind: AnswerKind.store, value: {kind: TrainSnakeValueKind.none}, finish: finishOfRiders(riderCount)}
  ], "the last rider is stored, and then the finish is sent")
  deepStrictEqual(full.wake, NO_WAKE, "and nothing wakes")
}

// Calls no page makes.
{
  const {game, step} = started()
  const sessionFailure = {name: "Error", message: /train snake session/}
  throws(() => act({game, step, action: {kind: "shuffle"}, nowMs: 0}), sessionFailure, "an unknown action")
  throws(() => turn({game, step, heading: "north", nowMs: 0}), AssertionError, "an unknown heading")
  throws(() => game.wake({session: step.session, nowMs: 0}), sessionFailure, "a wake of a run that waits")

  const refusedBests = [
    {name: "no value", bestRiderCount: null},
    {name: "text", bestRiderCount: "3"},
    {name: "a negative count", bestRiderCount: -1},
    {name: "a fraction", bestRiderCount: 1.5}
  ]

  for (const {name, bestRiderCount} of refusedBests) {
    throws(() => started({bestRiderCount}), sessionFailure, `a best run of ${name}`)
  }
}

console.log("train snake session: all cases pass")
