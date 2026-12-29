// Checks what Train Snake's view does next: its state and the effects it asks
// for after each thing the rider, the window of the games, or the games'
// worker does, the use made of each key, the way made of a step it draws, when
// it asks for frames, the heading of a swipe, and which clicks a pointer made.
// The worker's states are written out by hand. Run it
// with `node test/scripts/train_snake_view_state_check.mjs`; it exits non-zero
// on the first case that differs.

import {deepStrictEqual, ok, strictEqual} from "node:assert/strict"
import {isPointerClick} from "../../assets/js/game_view_parts.js"
import {TrainSnakeActionKind, TrainSnakeEnding, TrainSnakeHeading, TrainSnakeStateKind} from "../../assets/js/games_messages.js"
import {
  FocusTarget,
  KeyUse,
  ShownKind,
  SwipeKind,
  ViewEffectKind,
  ViewEventKind,
  focusTargetOf,
  isTrainMoving,
  keyUseOf,
  openedView,
  progressOf,
  shownKindOf,
  swipeOf,
  transition
} from "../../assets/js/train_snake_view_state.js"

const {up, down, left, right} = TrainSnakeHeading
const FOCUS = {kind: ViewEffectKind.focus}
const START = {kind: ViewEffectKind.start}
const BEST = 7
const INTERVAL_MS = 200
const QUARTER_STEP_MS = 50
const HALF_STEP_MS = 100
const QUARTER = 0.25
const RECEIVED_AT_MS = 10_000
const PAUSED_AT_MS = 10_060
const CELLS = Object.freeze({next: 5, front: 4, middle: 3, rear: 2})
const TRAIN = [CELLS.next, CELLS.front, CELLS.middle]
const PREVIOUS_TRAIN = [CELLS.front, CELLS.middle, CELLS.rear]

function acting(action) {
  return {kind: ViewEffectKind.act, action}
}

function announcing(text) {
  return {kind: ViewEffectKind.announce, text}
}

const PAUSE = acting({kind: TrainSnakeActionKind.pause})
const RESUME = acting({kind: TrainSnakeActionKind.resume})
const NEW_RUN = acting({kind: TrainSnakeActionKind.newRun})
const REOPEN = acting({kind: TrainSnakeActionKind.reopen})

function turning(heading) {
  return acting({kind: TrainSnakeActionKind.turn, heading})
}

function runOf({kind, riderCount = 0, bestRiderCount = BEST, stepAgeMs = 0, ending} = {}) {
  return {
    kind,
    train: TRAIN,
    previousTrain: PREVIOUS_TRAIN,
    heading: right,
    platform: 40,
    stepIntervalMs: INTERVAL_MS,
    stepAgeMs,
    riderCount,
    bestRiderCount,
    isBestRun: false,
    ending
  }
}

const READY = runOf({kind: TrainSnakeStateKind.ready})
const RUNNING = runOf({kind: TrainSnakeStateKind.running})
const PAUSED = runOf({kind: TrainSnakeStateKind.paused, stepAgeMs: 50})
const OVER = runOf({kind: TrainSnakeStateKind.over, stepAgeMs: INTERVAL_MS, ending: TrainSnakeEnding.crashed})

function received(run, atMs = RECEIVED_AT_MS) {
  return {kind: ViewEventKind.received, run, atMs}
}

function pausedAt(atMs) {
  return {kind: ViewEventKind.paused, atMs}
}

function mainPicked(atMs = RECEIVED_AT_MS) {
  return {kind: ViewEventKind.mainPicked, atMs}
}

function turned(heading) {
  return {kind: ViewEventKind.turned, heading}
}

function pressed(key, atMs = RECEIVED_AT_MS) {
  return {kind: ViewEventKind.keyPressed, key, atMs}
}

// The last step of `events`, in order, over `state`.
function after({state, events}) {
  let step = {state, effects: []}

  for (const event of events) {
    step = transition({state: step.state, event})
  }

  return step
}

const opened = openedView({bestRiderCount: BEST})
const ready = after({state: opened.state, events: [received(READY)]}).state
const running = after({state: ready, events: [received(RUNNING)]}).state
const paused = after({state: running, events: [pausedAt(RECEIVED_AT_MS), received(PAUSED)]}).state
const over = after({state: running, events: [received(OVER)]}).state
const failed = after({state: running, events: [{kind: ViewEventKind.failed}]}).state

// The first open.
{
  deepStrictEqual(opened.effects, [START, FOCUS], "an open starts a session and takes focus")
  strictEqual(shownKindOf(opened.state), ShownKind.preparing, "an open waits for the worker")
  strictEqual(opened.state.bestRiderCount, BEST, "the best run is there before the worker answers")
  const step = transition({state: opened.state, event: received(READY)})
  deepStrictEqual(step.effects, [], "a first state says nothing")
  strictEqual(shownKindOf(step.state), ShownKind.ready, "the run waits for a first turn")
}

// What each state shows and where focus belongs in it.
{
  const cases = [
    {state: opened.state, shown: ShownKind.preparing, focus: FocusTarget.cover},
    {state: ready, shown: ShownKind.ready, focus: FocusTarget.button},
    {state: running, shown: ShownKind.running, focus: FocusTarget.board},
    {state: paused, shown: ShownKind.paused, focus: FocusTarget.button},
    {state: over, shown: ShownKind.over, focus: FocusTarget.button},
    {state: failed, shown: ShownKind.failed, focus: FocusTarget.button}
  ]

  for (const {state, shown, focus} of cases) {
    strictEqual(shownKindOf(state), shown, `the ${shown} state shows itself`)
    strictEqual(focusTargetOf(state), focus, `focus in the ${shown} state`)
  }
}

// A turn, a swipe and a key alike, is sent wherever there is a run, and the
// rules judge it.
{
  for (const state of [ready, running, paused, over]) {
    const step = transition({state, event: turned(up)})
    deepStrictEqual(step, {state, effects: [turning(up)]}, "a turn is sent and changes nothing here")
  }

  for (const state of [opened.state, failed]) {
    deepStrictEqual(transition({state, event: turned(up)}).effects, [], "with no run a turn goes nowhere")
  }

  const keys = [["ArrowUp", up], ["ArrowDown", down], ["ArrowLeft", left], ["ArrowRight", right], ["w", up], ["s", down], ["a", left], ["d", right], ["W", up]]

  for (const [key, heading] of keys) {
    deepStrictEqual(transition({state: running, event: pressed(key)}).effects, [turning(heading)], `${key} turns ${heading}`)
  }

  for (const key of ["Enter", "Tab", "Escape", "q", "1", "PageDown"]) {
    deepStrictEqual(transition({state: running, event: pressed(key)}), {state: running, effects: []}, `${key} does nothing`)
  }
}

// Who has each key as it goes down, and as it repeats while it is held. A key
// pressed on the board can repeat on a button that took focus since.
{
  const steering = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d", "W"]
  const others = ["Tab", "Escape", "q", "1", "PageDown"]
  const cases = [
    {place: "the board", isOnButton: false, keys: [...steering, " "], first: KeyUse.view, repeat: KeyUse.dropped},
    {place: "the board", isOnButton: false, keys: [...others, "Enter"], first: KeyUse.browser, repeat: KeyUse.browser},
    {place: "a button", isOnButton: true, keys: steering, first: KeyUse.view, repeat: KeyUse.dropped},
    {place: "a button", isOnButton: true, keys: [" ", "Enter"], first: KeyUse.browser, repeat: KeyUse.dropped},
    {place: "a button", isOnButton: true, keys: others, first: KeyUse.browser, repeat: KeyUse.browser}
  ]

  for (const {place, isOnButton, keys, first, repeat} of cases) {
    for (const key of keys) {
      strictEqual(keyUseOf({key, isRepeated: false, isShortcut: false, isOnButton}), first, `"${key}" pressed on ${place}`)
      strictEqual(keyUseOf({key, isRepeated: true, isShortcut: false, isOnButton}), repeat, `"${key}" held on ${place}`)
      strictEqual(keyUseOf({key, isRepeated: false, isShortcut: true, isOnButton}), KeyUse.browser, `"${key}" in a shortcut on ${place}`)
    }
  }
}

// The clicks a pointer made, whose press has turned the train by then, and
// those that turn it themselves.
{
  ok(isPointerClick({detail: 1, pointerType: "mouse"}), "a click of a pointer")
  ok(isPointerClick({detail: 2, pointerType: "mouse"}), "the second click of a double click")
  ok(isPointerClick({detail: 1}), "a counted click whose event names no pointer type")
  ok(!isPointerClick({detail: 0, pointerType: ""}), "a click of a keyboard")
  ok(!isPointerClick({detail: 0}), "an uncounted click whose event names no pointer type")
  ok(!isPointerClick({detail: 1, pointerType: ""}), "a press through Firefox's accessibility service")
}

// The one button that starts, pauses, resumes, plays again, and tries again,
// and the space bar, which does the same.
{
  const cases = [
    {state: opened.state, effects: []},
    {state: ready, effects: [turning(right)]},
    {state: running, effects: [PAUSE]},
    {state: paused, effects: [RESUME]},
    {state: over, effects: [NEW_RUN]},
    {state: failed, effects: [START]}
  ]

  for (const {state, effects} of cases) {
    const shown = shownKindOf(state)
    deepStrictEqual(transition({state, event: mainPicked()}).effects, effects, `the button in the ${shown} state`)
    deepStrictEqual(transition({state, event: pressed(" ")}).effects, effects, `the space bar in the ${shown} state`)
  }

  strictEqual(shownKindOf(transition({state: failed, event: mainPicked()}).state), ShownKind.preparing, "another try waits for the worker")
}

// A pause shows at once, and the worker's answers bring no other screen.
{
  const asked = transition({state: running, event: pausedAt(PAUSED_AT_MS)})
  deepStrictEqual(asked.effects, [PAUSE], "a pause is sent")
  strictEqual(shownKindOf(asked.state), ShownKind.paused, "a pause shows before the worker answers")
  const stepped = after({state: asked.state, events: [received(RUNNING, PAUSED_AT_MS + 1)]}).state
  strictEqual(shownKindOf(stepped), ShownKind.paused, "a step under way at the pause shows no running train")
  const answered = after({state: stepped, events: [received(PAUSED, PAUSED_AT_MS + 1)]}).state
  strictEqual(shownKindOf(answered), ShownKind.paused, "the answer is a paused run")
  deepStrictEqual(transition({state: asked.state, event: pausedAt(PAUSED_AT_MS + 1)}), {state: asked.state, effects: []}, "a second pause sends nothing")
  deepStrictEqual(transition({state: paused, event: pausedAt(RECEIVED_AT_MS)}), {state: paused, effects: []}, "nor does one of a paused run")
  deepStrictEqual(transition({state: over, event: pausedAt(RECEIVED_AT_MS)}).effects, [], "nor one of a run that is over")
}

// A resume is over once the worker's run runs.
{
  const asked = transition({state: paused, event: mainPicked()})
  strictEqual(shownKindOf(asked.state), ShownKind.running, "a resume takes the cover away at once")
  const progress = progressOf({state: asked.state, nowMs: RECEIVED_AT_MS + QUARTER_STEP_MS, isMotionReduced: false})
  strictEqual(progress, QUARTER, "the train stands until the worker answers")
  const answered = after({state: asked.state, events: [received(RUNNING)]}).state
  strictEqual(shownKindOf(answered), ShownKind.running, "the train runs")
  const again = after({state: answered, events: [received(PAUSED)]}).state
  strictEqual(shownKindOf(again), ShownKind.paused, "a paused run that no resume was asked for is paused")
}

// A pause and a resume, and a resume and a pause, before the worker answers
// either: the last one asked for is what shows in the end.
{
  const answers = [received(PAUSED), received(RUNNING)]
  const resumed = after({state: running, events: [pausedAt(RECEIVED_AT_MS), mainPicked(), ...answers]}).state
  strictEqual(shownKindOf(resumed), ShownKind.running, "a pause and a resume")
  const late = after({state: running, events: [pausedAt(RECEIVED_AT_MS), mainPicked(), received(RUNNING), ...answers]}).state
  strictEqual(shownKindOf(late), ShownKind.running, "a pause and a resume with a step under way")
  const stopped = after({state: paused, events: [mainPicked(), pausedAt(RECEIVED_AT_MS), received(RUNNING), received(PAUSED)]})
  strictEqual(shownKindOf(stopped.state), ShownKind.paused, "a resume and a pause")
  const between = after({state: paused, events: [mainPicked(), pausedAt(RECEIVED_AT_MS), received(RUNNING)]}).state
  strictEqual(shownKindOf(between), ShownKind.paused, "the resume's answer brings no running train")
}

// A window closed on a first turn that the worker has not answered pauses it,
// and a run that waits stays as it is.
{
  const closed = transition({state: ready, event: pausedAt(RECEIVED_AT_MS)})
  deepStrictEqual(closed.effects, [PAUSE], "a pause is sent in case a turn is under way")
  strictEqual(shownKindOf(closed.state), ShownKind.ready, "a run that waits has nothing to pause")
  const started = after({state: closed.state, events: [received(RUNNING), received(PAUSED)]}).state
  strictEqual(shownKindOf(started), ShownKind.paused, "a run that had begun is paused")
  const played = after({state: closed.state, events: [turned(up), received(RUNNING)]}).state
  strictEqual(shownKindOf(played), ShownKind.running, "a later first turn begins the run")
}

// The window opened again.
{
  const reopened = {kind: ViewEventKind.reopened}

  for (const state of [ready, paused, over]) {
    const step = transition({state, event: reopened})
    deepStrictEqual(step, {state, effects: [REOPEN, FOCUS]}, `a reopen in the ${shownKindOf(state)} state draws the run again and starts nothing`)
  }

  deepStrictEqual(transition({state: opened.state, event: reopened}).effects, [FOCUS], "a reopen before the first state waits for it")
  const step = transition({state: failed, event: reopened})
  deepStrictEqual(step.effects, [START, FOCUS], "a reopen after a failure tries again")
}

// What is announced, and the best run.
{
  const boarded = transition({state: running, event: received({...RUNNING, riderCount: 1, bestRiderCount: BEST + 1})})
  deepStrictEqual(boarded.effects, [announcing("1 rider")], "a rider is announced")
  strictEqual(boarded.state.bestRiderCount, BEST + 1, "the best run follows the worker's")
  const ended = transition({state: running, event: received(OVER)})
  deepStrictEqual(ended.effects, [announcing("End of the line: 0 riders. Best run: 7 riders.")], "an end is announced")
  const next = transition({state: ended.state, event: received(READY)})
  deepStrictEqual(next.effects, [announcing("")], "a new run empties the region, so the same end is news again")
  deepStrictEqual(transition({state: running, event: received(RUNNING)}).effects, [], "a step is not announced")
}

// A failure, before the first state and in a run.
{
  const first = transition({state: opened.state, event: {kind: ViewEventKind.failed}})
  deepStrictEqual(first.effects, [announcing("The game could not start")], "a failure is announced")
  const {message: startMessage} = first.state.screen
  strictEqual(startMessage.caption, "Try again, or reload the page.", "a game that did not start names a reload")
  const {message: playMessage} = failed.screen
  deepStrictEqual(playMessage, {headline: "The game stopped", caption: "Try again to start a new run."}, "a game that stopped names a new run")
  strictEqual(failed.bestRiderCount, BEST, "the best run stands")
}

// The way made of a step, and when a frame is due.
{
  function drawnAt({state, nowMs, isMotionReduced = false}) {
    const progress = progressOf({state, nowMs, isMotionReduced})
    return {progress, isMoving: isTrainMoving({state, progress})}
  }

  const aged = after({state: ready, events: [received({...RUNNING, stepAgeMs: QUARTER_STEP_MS})]}).state
  deepStrictEqual(drawnAt({state: aged, nowMs: RECEIVED_AT_MS}), {progress: 0.25, isMoving: true}, "a step is placed at its age on arrival")
  deepStrictEqual(drawnAt({state: aged, nowMs: RECEIVED_AT_MS + QUARTER_STEP_MS}), {progress: 0.5, isMoving: true}, "it goes on by the page's clock")
  deepStrictEqual(drawnAt({state: aged, nowMs: RECEIVED_AT_MS + INTERVAL_MS}), {progress: 1, isMoving: false}, "a train in its cells asks for no frame")
  deepStrictEqual(drawnAt({state: aged, nowMs: RECEIVED_AT_MS, isMotionReduced: true}), {progress: 1, isMoving: false}, "reduced motion goes from cell to cell")
  deepStrictEqual(drawnAt({state: ready, nowMs: RECEIVED_AT_MS + QUARTER_STEP_MS}), {progress: 0, isMoving: false}, "a run that waits stands")
  deepStrictEqual(drawnAt({state: paused, nowMs: RECEIVED_AT_MS + INTERVAL_MS}), {progress: 0.25, isMoving: false}, "a paused run stands between two cells")
  deepStrictEqual(drawnAt({state: over, nowMs: RECEIVED_AT_MS}), {progress: 1, isMoving: false}, "a crashed train stands in its cells")

  const full = after({state: running, events: [received({...OVER, stepAgeMs: 0, ending: TrainSnakeEnding.boardFull})]}).state
  deepStrictEqual(drawnAt({state: full, nowMs: RECEIVED_AT_MS + HALF_STEP_MS}), {progress: 0.5, isMoving: true}, "the step that fills the board is drawn to its end")

  const stopped = after({state: aged, events: [pausedAt(RECEIVED_AT_MS + QUARTER_STEP_MS)]}).state
  deepStrictEqual(drawnAt({state: stopped, nowMs: RECEIVED_AT_MS + INTERVAL_MS}), {progress: 0.5, isMoving: false}, "a pause stops the train where it is, before the worker answers")
}

// A swipe.
{
  const cases = [
    {x: 40, y: 5, heading: right},
    {x: -40, y: 5, heading: left},
    {x: 5, y: 40, heading: down},
    {x: 5, y: -40, heading: up}
  ]

  for (const {x, y, heading} of cases) {
    deepStrictEqual(swipeOf({x, y}), {kind: SwipeKind.turn, heading}, `a swipe ${heading}`)
  }

  deepStrictEqual(swipeOf({x: 9, y: -9}), {kind: SwipeKind.short}, "a finger that has hardly moved turns nothing")
}

console.log("train_snake_view_state_check: every case holds")
