// Train Snake as the window of the games plays it, which riders see as
// "Train": the page of a session, which draws the states the games' worker
// sends and sends it what the rider does. This module holds the elements,
// moves focus, hears keys and fingers, asks for frames, and reads and writes
// storage; what each of these does next, and where the train stands, is worked
// out by pure functions.
//
// The worker makes a step and tells how long ago it was. The view draws the
// train on its way from there, a frame at a time, until it is in its cells, and
// then asks for no frame before the next state comes.

import {button, element} from "./dom_element.js"
import {finishOffer} from "./finish_offer.js"
import {
  HIDDEN_TEXT_CLASS_NAME,
  RESUME_TEXT,
  drawClockButton,
  focusOn,
  gameHeader,
  group,
  hearPress,
  isOutOfReach,
  isPointerClick,
  isShortcut,
  keepFocusedInView,
  svgElement,
  writeAttribute,
  writeText
} from "./game_view_parts.js"
import {startGame} from "./games_client.js"
import {GameName, TRAIN_SNAKE_BOARD_SIDE, TrainSnakeActionKind, TrainSnakeHeading} from "./games_messages.js"
import {BestWriteKind, gamesStore} from "./games_store.js"
import {writeMessage} from "./message.js"
import {storedSettings} from "./stored_settings.js"
import {STREETS_PATH, cellTransform, trainDrawing} from "./train_snake_drawing.js"
import {
  FocusTarget,
  KeyUse,
  ScreenKind,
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
} from "./train_snake_view_state.js"
import {NO_TEXT, bestRunText, bestText, endText, scoreText} from "./train_snake_view_text.js"
import {unreachable} from "#core/assert.js"

const TITLE = "Train"
const HINT_TEXT = "Steer with the arrow keys or W, A, S, D. Space pauses."
const HINT_ID = "train-snake-hint"
const PREPARING_TEXT = "Getting the train ready"
const READY_TEXT = "Pick up the riders"
const START_TEXT = "Start"
const PAUSED_TEXT = "Paused"
const NEW_RUN_TEXT = "Play again"
const RETRY_TEXT = "Try again"
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"
const NO_RIDERS = 0
const NO_FRAME = 0
const MAIN_POINTER_BUTTON = 0
const NO_POINTER_BUTTONS = 0

// The arrows on the page, in the order the Tab key reaches them.
const STEERING = Object.freeze([
  Object.freeze({heading: TrainSnakeHeading.up, name: "Turn up", icon: "M5 15L12 8L19 15"}),
  Object.freeze({heading: TrainSnakeHeading.left, name: "Turn left", icon: "M15 5L8 12L15 19"}),
  Object.freeze({heading: TrainSnakeHeading.right, name: "Turn right", icon: "M9 5L16 12L9 19"}),
  Object.freeze({heading: TrainSnakeHeading.down, name: "Turn down", icon: "M5 9L12 16L19 9"})
])

// Whether a finger or a held mouse button is on its way to a swipe.
const DragKind = Object.freeze({none: "none", held: "held"})
const NO_DRAG = Object.freeze({kind: DragKind.none})

function shape({tag, className, ...attributes}) {
  return svgElement({tag, attributes: {class: className, ...attributes}})
}

// A rider on a platform, around the origin.
function platformElement() {
  const platform = svgElement({tag: "g", attributes: {}})
  platform.append(
    shape({tag: "rect", className: "train-snake-platform", x: -0.46, y: -0.46, width: 0.92, height: 0.92, rx: 0.18}),
    shape({tag: "circle", className: "train-snake-rider", cy: -0.17, r: 0.15}),
    shape({tag: "path", className: "train-snake-rider", d: "M-0.26 0.33V0.25A0.26 0.23 0 0 1 0.26 0.25V0.33Z"})
  )
  return platform
}

// The locomotive from above, around the origin and pointing right.
function locomotiveElement() {
  const locomotive = svgElement({tag: "g", attributes: {}})
  locomotive.append(
    shape({tag: "path", className: "train-snake-locomotive", d: "M-0.43 -0.36H0.1C0.36 -0.36 0.5 -0.18 0.5 0S0.36 0.36 0.1 0.36H-0.43Z"}),
    shape({tag: "path", className: "train-snake-windshield", d: "M0.08 -0.21C0.2 -0.16 0.24 -0.08 0.24 0S0.2 0.16 0.08 0.21Z"}),
    shape({tag: "path", className: "train-snake-roof", d: "M-0.3 0H-0.08"}),
    shape({tag: "circle", className: "train-snake-lamp", cx: 0.36, cy: -0.17, r: 0.06}),
    shape({tag: "circle", className: "train-snake-lamp", cx: 0.36, cy: 0.17, r: 0.06})
  )
  return locomotive
}

function boardElements() {
  const viewBox = `0 0 ${TRAIN_SNAKE_BOARD_SIDE} ${TRAIN_SNAKE_BOARD_SIDE}`
  const root = shape({
    tag: "svg",
    className: "train-snake-board",
    viewBox,
    tabindex: 0,
    role: "application",
    "aria-label": "Train board",
    "aria-describedby": HINT_ID
  })
  const land = shape({tag: "rect", className: "train-snake-land", width: TRAIN_SNAKE_BOARD_SIDE, height: TRAIN_SNAKE_BOARD_SIDE})
  const streets = shape({tag: "path", className: "train-snake-streets", d: STREETS_PATH})
  const platform = platformElement()
  const couplings = shape({tag: "path", className: "train-snake-couplings"})
  const casings = shape({tag: "path", className: "train-snake-casings"})
  const cars = shape({tag: "path", className: "train-snake-cars"})
  const windows = shape({tag: "path", className: "train-snake-windows"})
  const locomotive = locomotiveElement()
  root.append(land, streets, platform, couplings, casings, cars, windows, locomotive)
  return {root, platform, couplings, casings, cars, windows, locomotive}
}

function coverElements() {
  const root = element({tag: "div", className: "train-snake-cover"})
  root.tabIndex = -1
  const text = element({tag: "p", className: "train-snake-message"})
  const best = element({tag: "p", className: "train-snake-best"})
  const coverButton = button({className: "game-view-primary"})
  root.append(text, best, coverButton)
  return {root, text, best, coverButton}
}

function steeringElements() {
  const root = group({className: "train-snake-steering", label: "Steer"})
  const buttons = new Map()

  for (const {heading, name, icon} of STEERING) {
    const steerButton = button({className: "train-snake-steer"})
    steerButton.setAttribute("aria-label", name)
    steerButton.dataset.heading = heading
    const picture = shape({tag: "svg", className: "train-snake-steer-icon", viewBox: "0 0 24 24", "aria-hidden": "true"})
    const arrow = svgElement({tag: "path", attributes: {d: icon}})
    picture.append(arrow)
    steerButton.append(picture)
    root.append(steerButton)
    buttons.set(heading, steerButton)
  }

  return {root, buttons}
}

function viewElements() {
  // A press on a part of the game that takes no focus gives it to the root, so
  // the keys are still heard.
  const root = element({tag: "div", className: "train-snake"})
  root.tabIndex = -1
  const header = gameHeader({title: TITLE})
  const board = boardElements()
  const cover = coverElements()
  const steering = steeringElements()
  const hint = element({tag: "p", className: "train-snake-hint", text: HINT_TEXT})
  hint.id = HINT_ID
  const status = element({tag: "p", className: HIDDEN_TEXT_CLASS_NAME})
  status.setAttribute("role", "status")

  const stage = element({tag: "div", className: "train-snake-stage"})
  stage.append(board.root, cover.root)
  const side = element({tag: "div", className: "train-snake-side"})
  side.append(hint, steering.root)
  const body = element({tag: "div", className: "train-snake-body"})
  body.append(stage, side)
  root.append(header.root, body, status)
  return {root, header, body, stage, side, board, cover, steering, status}
}

function riderCountOf({screen}) {
  if (screen.kind === ScreenKind.run) {
    return screen.run.riderCount
  }

  return NO_RIDERS
}

function drawHeader({header, state, shown}) {
  const riderCount = riderCountOf(state)
  writeText({target: header.caption, text: bestText(state.bestRiderCount)})
  writeText({target: header.reading, text: scoreText(riderCount)})
  const isStopped = shown === ShownKind.paused
  const isRunnable = isStopped || shown === ShownKind.running
  drawClockButton({header, isRunnable, isStopped})
}

function drawBoard({board, state}) {
  const {screen} = state
  const isShown = screen.kind === ScreenKind.run
  board.root.toggleAttribute("hidden", !isShown)

  if (!isShown) {
    return
  }

  const {platform} = screen.run
  board.platform.toggleAttribute("hidden", platform === null)

  if (platform !== null) {
    writeAttribute({target: board.platform, name: "transform", value: cellTransform(platform)})
  }
}

function drawTrain({board, run, progress}) {
  const {train, previousTrain} = run
  const drawing = trainDrawing({train, previousTrain, progress})
  board.locomotive.setAttribute("transform", drawing.locomotive)
  board.couplings.setAttribute("d", drawing.couplings)
  board.casings.setAttribute("d", drawing.cars)
  board.cars.setAttribute("d", drawing.cars)
  board.windows.setAttribute("d", drawing.windows)
}

function drawCover({cover, state, shown}) {
  const {root, text, best, coverButton} = cover
  root.hidden = shown === ShownKind.running
  coverButton.hidden = shown === ShownKind.preparing
  writeAttribute({target: root, name: "data-cover", value: shown})
  let bestLine = NO_TEXT

  switch (shown) {
    case ShownKind.running:
      break
    case ShownKind.preparing:
      writeText({target: text, text: PREPARING_TEXT})
      break
    case ShownKind.ready:
      writeText({target: text, text: READY_TEXT})
      writeText({target: coverButton, text: START_TEXT})
      break
    case ShownKind.paused:
      writeText({target: text, text: PAUSED_TEXT})
      writeText({target: coverButton, text: RESUME_TEXT})
      break
    case ShownKind.over:
      writeText({target: text, text: endText(state.screen.run)})
      bestLine = bestRunText(state.screen.run)
      writeText({target: coverButton, text: NEW_RUN_TEXT})
      break
    case ShownKind.failed:
      writeMessage({element: text, message: state.screen.message})
      writeText({target: coverButton, text: RETRY_TEXT})
      break
    default:
      unreachable(shown, "train snake view: a screen of unknown kind")
  }

  writeText({target: best, text: bestLine})
  best.hidden = bestLine === NO_TEXT
}

function draw({elements, state}) {
  const {header, board, cover, steering} = elements
  const shown = shownKindOf(state)
  drawHeader({header, state, shown})
  drawBoard({board, state})
  drawCover({cover, state, shown})
  // A run that waits starts at a turn, and no other one that stands takes any.
  const isSteerable = shown === ShownKind.ready || shown === ShownKind.running
  steering.root.toggleAttribute("inert", !isSteerable)
}

function focusTargetElement({elements, state}) {
  const target = focusTargetOf(state)

  switch (target) {
    case FocusTarget.board:
      return elements.board.root
    case FocusTarget.button:
      return elements.cover.coverButton
    case FocusTarget.cover:
      return elements.cover.root
    default:
      return unreachable(target, "train snake view: a focus target of unknown kind")
  }
}

// The worker holds the best run it was told of last, so the actions that can
// follow another tab's run carry the one in storage as they are sent.
function withBest(action) {
  const isFollowing = action.kind === TrainSnakeActionKind.newRun || action.kind === TrainSnakeActionKind.reopen

  if (isFollowing) {
    return {...action, bestRiderCount: storedSettings.readTrainSnakeBest()}
  }

  return action
}

function keepFocus(event) {
  event.preventDefault()
}

// Calls `press` as a finger or the main mouse button comes down on
// `steerButton`, as a key acts when it is pressed, and at a click with no
// pointer in it. A press that slides off the button makes no click. Focus stays
// where it is, so a mouse leaves it on the board.
function hearSteering(steerButton, press) {
  steerButton.addEventListener("mousedown", keepFocus)
  steerButton.addEventListener("pointerdown", (event) => {
    if (event.button === MAIN_POINTER_BUTTON) {
      press()
    }
  })
  steerButton.addEventListener("click", (event) => {
    if (!isPointerClick(event)) {
      press()
    }
  })
}

function start({container}) {
  const elements = viewElements()
  const reducedMotion = window.matchMedia(REDUCED_MOTION_QUERY)
  const opened = openedView({bestRiderCount: storedSettings.readTrainSnakeBest()})
  const offer = finishOffer({name: GameName.trainSnake, takeFocus})
  let {state} = opened
  let session = null
  let frame = NO_FRAME
  let drag = NO_DRAG

  function follow(step) {
    const focused = document.activeElement
    const isHeld = elements.root.contains(focused)
    state = step.state
    draw({elements, state})
    offer.show(state.screen.run)
    placeTrain()

    if (isHeld) {
      settleFocus(focused)
    }

    for (const effect of step.effects) {
      applyEffect(effect)
    }
  }

  // Moves focus on where `focused`, which holds it, is out of reach, or is a
  // place that holds it only while no control is to take it.
  function settleFocus(focused) {
    const {root, board, cover} = elements
    const resting = [root, board.root, cover.root]
    const target = focusTargetElement({elements, state})
    const isResting = resting.includes(focused) && focused !== target

    const isMovedOn = isResting || isOutOfReach(focused)

    if (isMovedOn) {
      focusOn(target)
    }
  }

  function takeFocus() {
    focusOn(focusTargetElement({elements, state}))
  }

  function send(event) {
    follow(transition({state, event}))
  }

  // Draws the train where it is now, and asks for the next frame only while it
  // is on its way to its cells.
  function placeTrain() {
    cancelAnimationFrame(frame)
    frame = NO_FRAME

    if (state.screen.kind !== ScreenKind.run) {
      return
    }

    const progress = progressOf({state, nowMs: performance.now(), isMotionReduced: reducedMotion.matches})
    drawTrain({board: elements.board, run: state.screen.run, progress})

    if (isTrainMoving({state, progress})) {
      frame = requestAnimationFrame(placeTrain)
    }
  }

  function reopenSession(bestRiderCount) {
    session.act({kind: TrainSnakeActionKind.reopen, bestRiderCount})
  }

  // Where another tab's run is ahead, this one is told of it.
  function store(answer) {
    const write = gamesStore.storeTrainSnake(answer)

    if (write.kind === BestWriteKind.outdone) {
      reopenSession(write.bestRiderCount)
    }
  }

  // The live region is emptied, since a second failure in the same words is
  // news too.
  function startSession() {
    elements.status.textContent = NO_TEXT
    session = startGame({
      game: GameName.trainSnake,
      options: {bestRiderCount: storedSettings.readTrainSnakeBest()},
      onState(run) { send({kind: ViewEventKind.received, run, atMs: performance.now()}) },
      onStore: store,
      onFailure() { send({kind: ViewEventKind.failed}) }
    })
  }

  function applyEffect(effect) {
    switch (effect.kind) {
      case ViewEffectKind.start:
        startSession()
        break
      case ViewEffectKind.act:
        session.act(withBest(effect.action))
        break
      case ViewEffectKind.announce:
        elements.status.textContent = effect.text
        break
      case ViewEffectKind.focus:
        takeFocus()
        break
      default:
        unreachable(effect.kind, "train snake view: an effect of unknown kind")
    }
  }

  function pickMain() {
    send({kind: ViewEventKind.mainPicked, atMs: performance.now()})
  }

  function turn(heading) {
    send({kind: ViewEventKind.turned, heading})
  }

  // A browser scrolls the window at an arrow and at the space bar, and a held
  // key presses the button that has focus, even one that went down elsewhere.
  function pressKey(event) {
    const use = keyUseOf({
      key: event.key,
      isRepeated: event.repeat,
      isShortcut: isShortcut(event),
      isOnButton: event.target instanceof HTMLButtonElement
    })

    switch (use) {
      case KeyUse.browser:
        break
      case KeyUse.dropped:
        event.preventDefault()
        break
      case KeyUse.view:
        event.preventDefault()
        send({kind: ViewEventKind.keyPressed, key: event.key, atMs: performance.now()})
        break
      default:
        unreachable(use, "train snake view: a key of unknown use")
    }
  }

  // The newest finger on the board steers, since a second one comes down
  // before the first is up. One that starts on the button over the board
  // presses it.
  function startDrag(event) {
    const isOnButton = event.target instanceof HTMLButtonElement
    const isDrag = event.button === MAIN_POINTER_BUTTON && !isOnButton

    if (isDrag) {
      drag = {kind: DragKind.held, pointerId: event.pointerId, x: event.clientX, y: event.clientY}
    }
  }

  function endDrag() {
    drag = NO_DRAG
  }

  // Turns the train as soon as the finger has gone far enough, once for each
  // time it comes down. A mouse button let go outside the board ends its drag
  // when the pointer is back over it.
  function followDrag(event) {
    const isDragged = drag.kind === DragKind.held && drag.pointerId === event.pointerId

    if (!isDragged) {
      return
    }

    if (event.buttons === NO_POINTER_BUTTONS) {
      endDrag()
      return
    }

    const swipe = swipeOf({x: event.clientX - drag.x, y: event.clientY - drag.y})

    if (swipe.kind === SwipeKind.turn) {
      endDrag()
      turn(swipe.heading)
    }
  }

  function listen() {
    const {root, header, stage, cover, steering} = elements
    root.addEventListener("keydown", pressKey)
    stage.addEventListener("pointerdown", startDrag)
    stage.addEventListener("pointermove", followDrag)
    stage.addEventListener("pointercancel", endDrag)
    hearPress(header.clockButton, pickMain)
    hearPress(cover.coverButton, pickMain)

    for (const [heading, steerButton] of steering.buttons) {
      hearSteering(steerButton, () => { turn(heading) })
    }
  }

  listen()
  elements.cover.root.append(offer.button)
  elements.side.prepend(offer.note)
  const endKeeping = keepFocusedInView({root: elements.root, header: elements.header.root, body: elements.body})
  container.append(elements.root)
  follow(opened)
  return {
    pause() { send({kind: ViewEventKind.paused, atMs: performance.now()}) },
    resume() { send({kind: ViewEventKind.reopened}) },
    // Every listener is on an element of this session, which leaves the page
    // with it.
    destroy() {
      offer.end()
      cancelAnimationFrame(frame)
      endKeeping()
      session.destroy()
    }
  }
}

/** The Train Snake game: its `name` and its `start` call, which returns the session. */
export const trainSnake = Object.freeze({name: GameName.trainSnake, start})
