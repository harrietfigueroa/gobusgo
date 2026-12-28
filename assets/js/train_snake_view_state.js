// The rules of Train Snake's view: which screen it shows, what a press, a
// key, or a swipe sends the games' worker, and how much of a step the train
// is drawn to have made. Everything here is pure, and times come in by the
// page's clock. Nothing here judges the game: a turn is sent whatever the run
// is doing, and the run is drawn as the worker sends it.
//
// A pause covers the board and stops the train at once, before the worker
// answers it, and a resume takes the cover away at once. So what is shown
// follows from the worker's last state and from what the rider asked for since.

import {assertCondition, unreachable} from "#core/assert.js"
import {TrainSnakeActionKind, TrainSnakeHeading, TrainSnakeStateKind} from "./games_messages.js"
import {stepProgress} from "./train_snake_drawing.js"
import {NO_TEXT, changeText} from "./train_snake_view_text.js"

/**
 * What the view holds: the wait for the worker's first state; a `run`, the
 * worker's last state, with `steppedAtMs`, the time of its last step; or a
 * worker that failed, with its `message`.
 */
export const ScreenKind = Object.freeze({preparing: "preparing", run: "run", failed: "failed"})

/** What the view shows: the wait, a run in one of its phases, or the failure. */
export const ShownKind = Object.freeze({
  preparing: "preparing",
  ready: "ready",
  running: "running",
  paused: "paused",
  over: "over",
  failed: "failed"
})

/**
 * What reaches the view, each `atMs` its time by the page's clock:
 *
 * - `{kind: reopened}`: the window is open again.
 * - `{kind: paused, atMs}`: the window is closed, or the page hidden.
 * - `{kind: received, run, atMs}`: a state of the worker's, a
 *   `TrainSnakeStateKind`.
 * - `{kind: failed}`: the worker was given up.
 * - `{kind: turned, heading}`: a press of an arrow on the page, or a swipe.
 * - `{kind: mainPicked, atMs}`: the button of what is shown, which starts,
 *   pauses, resumes, plays again, or tries again.
 * - `{kind: keyPressed, key, atMs}`: a key by its DOM name.
 */
export const ViewEventKind = Object.freeze({
  reopened: "reopened",
  paused: "paused",
  received: "received",
  failed: "failed",
  turned: "turned",
  mainPicked: "mainPicked",
  keyPressed: "keyPressed"
})

/**
 * What an event asks for, once its state is drawn:
 *
 * - `{kind: start}`: a session.
 * - `{kind: act, action}`: an action of a `TrainSnakeActionKind` for the
 *   worker, a new run and a reopen without the best run, which is read as they
 *   are sent.
 * - `{kind: announce, text}`: words for a screen reader.
 * - `{kind: focus}`: focus on the target `focusTargetOf` gives.
 */
export const ViewEffectKind = Object.freeze({start: "start", act: "act", announce: "announce", focus: "focus"})

/** Where focus belongs: the board, the button over it, or the words in its place. */
export const FocusTarget = Object.freeze({board: "board", button: "button", cover: "cover"})

/**
 * What becomes of a key as it goes down: the `browser` has it, the `view` acts
 * on it, or it is `dropped`, kept from the browser with nothing done.
 */
export const KeyUse = Object.freeze({browser: "browser", view: "view", dropped: "dropped"})

/** What a finger's way over the board is: too short to say, or a turn, with its `heading`. */
export const SwipeKind = Object.freeze({short: "short", turn: "turn"})

// What the rider asked for that the worker has not answered: nothing, a pause
// at `atMs`, or a resume.
const AskKind = Object.freeze({none: "none", pause: "pause", resume: "resume"})

const NO_EFFECTS = Object.freeze([])
const NO_ASK = Object.freeze({kind: AskKind.none})
const RESUME_ASK = Object.freeze({kind: AskKind.resume})
const FOCUS_EFFECT = Object.freeze({kind: ViewEffectKind.focus})
const START_EFFECT = Object.freeze({kind: ViewEffectKind.start})
const PREPARING = Object.freeze({kind: ScreenKind.preparing})
const FAILED_START = Object.freeze({
  kind: ScreenKind.failed,
  message: Object.freeze({headline: "The game could not start", caption: "Try again, or reload the page."})
})
const FAILED_PLAY = Object.freeze({
  kind: ScreenKind.failed,
  message: Object.freeze({headline: "The game stopped", caption: "Try again to start a new run."})
})
const WAY_WHOLE = 1
const NO_CLICK_COUNT = 0
const NO_POINTER_TYPE = ""
// The space bar does what the button of what is shown does.
const MAIN_KEY = " "
const ENTER_KEY = "Enter"
// A finger that taps moves by a few pixels, and one that swipes passes this
// within a few frames.
const SWIPE_LENGTH_PX_MIN = 16

// The heading of each key that steers. A letter key's name is in upper case
// while Shift or Caps Lock is on.
const headingsByKey = new Map([
  ["arrowup", TrainSnakeHeading.up],
  ["arrowdown", TrainSnakeHeading.down],
  ["arrowleft", TrainSnakeHeading.left],
  ["arrowright", TrainSnakeHeading.right],
  ["w", TrainSnakeHeading.up],
  ["s", TrainSnakeHeading.down],
  ["a", TrainSnakeHeading.left],
  ["d", TrainSnakeHeading.right]
])

/** The first step of the view, with the riders of the best run in storage. */
export function openedView({bestRiderCount}) {
  const {state, effects} = started({bestRiderCount, screen: PREPARING, ask: NO_ASK})
  return {state, effects: [...effects, FOCUS_EFFECT]}
}

/** The `ShownKind` of `state`. */
export function shownKindOf({screen, ask}) {
  switch (screen.kind) {
    case ScreenKind.preparing:
      return ShownKind.preparing
    case ScreenKind.failed:
      return ShownKind.failed
    case ScreenKind.run:
      return shownRunKind({run: screen.run, ask})
    default:
      return unreachable(screen.kind, "train snake view: a screen of unknown kind")
  }
}

function shownRunKind({run, ask}) {
  switch (run.kind) {
    case TrainSnakeStateKind.ready:
      return ShownKind.ready
    case TrainSnakeStateKind.running:
      if (ask.kind === AskKind.pause) {
        return ShownKind.paused
      }

      return ShownKind.running
    case TrainSnakeStateKind.paused:
      if (ask.kind === AskKind.resume) {
        return ShownKind.running
      }

      return ShownKind.paused
    case TrainSnakeStateKind.over:
      return ShownKind.over
    default:
      return unreachable(run.kind, "train snake view: a run in an unknown phase")
  }
}

/** The `FocusTarget` of what the view shows. */
export function focusTargetOf(state) {
  const shown = shownKindOf(state)

  switch (shown) {
    case ShownKind.preparing:
      return FocusTarget.cover
    case ShownKind.running:
      return FocusTarget.board
    case ShownKind.ready:
    case ShownKind.paused:
    case ShownKind.over:
    case ShownKind.failed:
      return FocusTarget.button
    default:
      return unreachable(shown, "train snake view: a screen of unknown kind")
  }
}

/**
 * How much of its last step the train of a run is drawn to have made at
 * `nowMs`, 0 to 1. With `isMotionReduced` it stands in its cells.
 */
export function progressOf({state, nowMs, isMotionReduced}) {
  const {screen, ask} = state
  assertCondition(screen.kind === ScreenKind.run, `train snake view: a train on the ${String(screen.kind)} screen`)
  const {run, steppedAtMs} = screen
  const {stepIntervalMs, stepAgeMs} = run

  if (isMotionReduced) {
    return WAY_WHOLE
  }

  switch (run.kind) {
    case TrainSnakeStateKind.ready:
    case TrainSnakeStateKind.paused:
      return stepProgress({steppedAtMs: 0, stepIntervalMs, nowMs: stepAgeMs})
    case TrainSnakeStateKind.running:
    case TrainSnakeStateKind.over:
      if (ask.kind === AskKind.pause) {
        return stepProgress({steppedAtMs, stepIntervalMs, nowMs: ask.atMs})
      }

      return stepProgress({steppedAtMs, stepIntervalMs, nowMs})
    default:
      return unreachable(run.kind, "train snake view: a run in an unknown phase")
  }
}

/** Whether the train of a run, drawn at `progress` of its step, goes on from there. */
export function isTrainMoving({state, progress}) {
  const {run} = state.screen
  const isUnderWay = run.kind === TrainSnakeStateKind.running || run.kind === TrainSnakeStateKind.over
  const isLetGo = isUnderWay && state.ask.kind !== AskKind.pause
  return isLetGo && progress < WAY_WHOLE
}

/** What a finger that has gone `x` pixels to the right and `y` down asks for. */
export function swipeOf({x, y}) {
  const width = Math.abs(x)
  const height = Math.abs(y)

  if (Math.max(width, height) < SWIPE_LENGTH_PX_MIN) {
    return {kind: SwipeKind.short}
  }

  return {kind: SwipeKind.turn, heading: headingAlong({x, y})}
}

// The heading of the longer side of a way, the vertical one of two alike.
function headingAlong({x, y}) {
  if (Math.abs(x) > Math.abs(y)) {
    if (x > 0) {
      return TrainSnakeHeading.right
    }

    return TrainSnakeHeading.left
  }

  if (y > 0) {
    return TrainSnakeHeading.down
  }

  return TrainSnakeHeading.up
}

function isViewKey(key) {
  return key === MAIN_KEY || headingsByKey.has(key.toLowerCase())
}

// Whether a browser presses the button that has focus at `key`.
function isButtonKey(key) {
  return key === MAIN_KEY || key === ENTER_KEY
}

/**
 * The `KeyUse` of `key`, a DOM name, which `isRepeated` while it is held. The
 * view acts on an arrow, W, A, S, D, and the space bar, and a button that has
 * focus is pressed by the space bar and Enter, each once however long it is
 * held. A shortcut is the browser's.
 */
export function keyUseOf({key, isRepeated, isShortcut, isOnButton}) {
  const isPress = isOnButton && isButtonKey(key)
  const isActedOn = isPress || isViewKey(key)
  const isHeard = isActedOn && !isShortcut

  if (!isHeard) {
    return KeyUse.browser
  }

  if (isRepeated) {
    return KeyUse.dropped
  }

  // The browser clicks the button for it.
  if (isPress) {
    return KeyUse.browser
  }

  return KeyUse.view
}

/**
 * Whether a click was made with a pointer, by its `detail`, which counts a
 * pointer's clicks from 1, and its `pointerType`, which is empty for a click no
 * pointing device made. A keyboard and a script make a click that counts none.
 * A press through Firefox's accessibility service makes one with a `detail` of
 * 1 and an empty `pointerType`. A click whose event has no `pointerType`, as an
 * older browser sends, is judged by its `detail` alone.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/UIEvent/detail — checked 2026-12-27
 * https://www.w3.org/TR/pointerevents3/#event-attributes — checked 2026-12-27
 */
export function isPointerClick({detail, pointerType}) {
  const isCounted = detail !== NO_CLICK_COUNT
  const isOfPointerType = pointerType !== NO_POINTER_TYPE
  return isCounted && isOfPointerType
}

/** The state after `event`, and the effects it asks for, in order. */
export function transition({state, event}) {
  switch (event.kind) {
    case ViewEventKind.reopened:
      return onReopened(state)
    case ViewEventKind.paused:
      return onPaused({state, atMs: event.atMs})
    case ViewEventKind.received:
      return onReceived({state, run: event.run, atMs: event.atMs})
    case ViewEventKind.failed:
      return onFailed(state)
    case ViewEventKind.turned:
      return onTurned({state, heading: event.heading})
    case ViewEventKind.mainPicked:
      return onMain({state, atMs: event.atMs})
    case ViewEventKind.keyPressed:
      return onKey({state, key: event.key, atMs: event.atMs})
    default:
      return unreachable(event.kind, "train snake view: an event of unknown kind")
  }
}

function acting(action) {
  return {kind: ViewEffectKind.act, action}
}

function announcing(text) {
  return {kind: ViewEffectKind.announce, text}
}

function unchanged(state) {
  return {state, effects: NO_EFFECTS}
}

function sent({state, action}) {
  return {state, effects: [acting(action)]}
}

function started(state) {
  return {state: {...state, screen: PREPARING, ask: NO_ASK}, effects: [START_EFFECT]}
}

// A run is drawn again as it stands, so a paused one waits for the rider.
function onReopened(state) {
  switch (state.screen.kind) {
    case ScreenKind.preparing:
      return {state, effects: [FOCUS_EFFECT]}
    case ScreenKind.run:
      return {state, effects: [acting({kind: TrainSnakeActionKind.reopen}), FOCUS_EFFECT]}
    case ScreenKind.failed: {
      const step = started(state)
      return {state: step.state, effects: [...step.effects, FOCUS_EFFECT]}
    }
    default:
      return unreachable(state.screen.kind, "train snake view: a screen of unknown kind")
  }
}

// The window pauses a game on every close and each time the page is hidden.
// A run that waits can have had its first turn sent, which the worker has not
// answered, so a pause is sent for it too, and is refused where nothing runs.
function onPaused({state, atMs}) {
  const shown = shownKindOf(state)

  switch (shown) {
    case ShownKind.ready:
      return sent({state, action: {kind: TrainSnakeActionKind.pause}})
    case ShownKind.running:
      return sent({state: {...state, ask: {kind: AskKind.pause, atMs}}, action: {kind: TrainSnakeActionKind.pause}})
    case ShownKind.preparing:
    case ShownKind.paused:
    case ShownKind.over:
    case ShownKind.failed:
      return unchanged(state)
    default:
      return unreachable(shown, "train snake view: a screen of unknown kind")
  }
}

// What is still asked for once `run` has arrived. A step made before the
// worker heard of a pause can come first, and so can the pause's own answer
// before a resume's.
function askAfter({ask, run}) {
  const isPauseUnderWay = ask.kind === AskKind.pause && run.kind === TrainSnakeStateKind.running
  const isResumeUnderWay = ask.kind === AskKind.resume && run.kind === TrainSnakeStateKind.paused

  const isUnderWay = isPauseUnderWay || isResumeUnderWay

  if (isUnderWay) {
    return ask
  }

  return NO_ASK
}

function onReceived({state, run, atMs}) {
  const {screen, ask} = state
  const received = {kind: ScreenKind.run, run, steppedAtMs: atMs - run.stepAgeMs}
  const next = {screen: received, bestRiderCount: run.bestRiderCount, ask: askAfter({ask, run})}
  return {state: next, effects: announcementsOf({screen, run})}
}

// A run that waits says nothing, and takes the words of the last one's end out
// of the live region, since a next end in the same words is news too.
function announcementsOf({screen, run}) {
  if (screen.kind !== ScreenKind.run) {
    return NO_EFFECTS
  }

  const isNewRun = screen.run.kind === TrainSnakeStateKind.over && run.kind === TrainSnakeStateKind.ready

  if (isNewRun) {
    return [announcing(NO_TEXT)]
  }

  const text = changeText({before: screen.run, after: run})

  if (text === NO_TEXT) {
    return NO_EFFECTS
  }

  return [announcing(text)]
}

function onFailed(state) {
  let screen = FAILED_START

  if (state.screen.kind === ScreenKind.run) {
    screen = FAILED_PLAY
  }

  return {state: {...state, screen, ask: NO_ASK}, effects: [announcing(screen.message.headline)]}
}

function onTurned({state, heading}) {
  if (state.screen.kind !== ScreenKind.run) {
    return unchanged(state)
  }

  return sent({state, action: {kind: TrainSnakeActionKind.turn, heading}})
}

// A run that waits starts at a turn in the train's own heading.
function onMain({state, atMs}) {
  const shown = shownKindOf(state)

  switch (shown) {
    case ShownKind.preparing:
      return unchanged(state)
    case ShownKind.ready:
      return onTurned({state, heading: state.screen.run.heading})
    case ShownKind.running:
      return onPaused({state, atMs})
    case ShownKind.paused:
      return sent({state: {...state, ask: RESUME_ASK}, action: {kind: TrainSnakeActionKind.resume}})
    case ShownKind.over:
      return sent({state, action: {kind: TrainSnakeActionKind.newRun}})
    case ShownKind.failed:
      return started(state)
    default:
      return unreachable(shown, "train snake view: a screen of unknown kind")
  }
}

function onKey({state, key, atMs}) {
  if (key === MAIN_KEY) {
    return onMain({state, atMs})
  }

  const heading = headingsByKey.get(key.toLowerCase())

  if (heading === undefined) {
    return unchanged(state)
  }

  return onTurned({state, heading})
}
