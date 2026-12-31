// Solitaire as the window of the games plays it: the page of a session, which
// draws the states the games' worker sends and sends it what the rider does.
// This module holds the elements around the board, moves focus, hears keys, and
// reads and writes storage. What each tap, key, and drag does next is worked out
// by a pure transition, whose effects are applied here.

import {button, element} from "./dom_element.js"
import {finishOffer} from "./finish_offer.js"
import {timeText} from "./game_time_text.js"
import {
  HIDDEN_TEXT_CLASS_NAME,
  RESUME_TEXT,
  drawClockButton,
  focusOn,
  gameHeader,
  hearPress,
  isOutOfReach,
  isPointerClick,
  isShortcut,
  keepFocusedInView,
  writeAttribute,
  writeText
} from "./game_view_parts.js"
import {startGame} from "./games_client.js"
import {GameName, SolitaireActionKind} from "./games_messages.js"
import {gamesStore} from "./games_store.js"
import {writeMessage} from "./message.js"
import {NO_PLACE, isSamePlace} from "./solitaire_board.js"
import {hearDrags} from "./solitaire_drag.js"
import {GameWriteKind} from "./solitaire_progress.js"
import {createTable} from "./solitaire_table.js"
import {
  FocusTarget,
  KeyUse,
  ScreenKind,
  ShownKind,
  ViewEffectKind,
  ViewEventKind,
  focusTargetOf,
  keyUseOf,
  liftsOf,
  openedView,
  pickedCardsOf,
  shownKindOf,
  transition
} from "./solitaire_view_state.js"
import {CAPTION_TEXT, NO_TEXT, newDealText, wonText} from "./solitaire_view_text.js"
import {storedSettings} from "./stored_settings.js"
import {unreachable} from "#core/assert.js"

const TITLE = "Solitaire"
const DEALING_TEXT = "Dealing the cards"
const PAUSED_TEXT = "Paused"
const RETRY_TEXT = "Try again"
const UNDO_TEXT = "Undo"
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"
const TIME_NONE_MS = 0
// The number no request of an animation frame has.
const NO_FRAME = 0
const NOT_QUESTIONED = Object.freeze({isDealQuestioned: false})

// The actions with which the worker takes on the newer of its own game and the
// one storage holds.
const storedActionKinds = Object.freeze([SolitaireActionKind.newDeal, SolitaireActionKind.resume, SolitaireActionKind.catchUp])

const boardShownKinds = Object.freeze([ShownKind.playing, ShownKind.won])
const pausedKinds = Object.freeze([ShownKind.paused, ShownKind.dealPaused])
const dealingKinds = Object.freeze([ShownKind.preparing, ShownKind.dealing])
const captionlessKinds = Object.freeze([ShownKind.won, ShownKind.unavailable, ShownKind.failed])

function coverElements() {
  const root = element({tag: "div", className: "solitaire-cover"})
  root.tabIndex = -1
  const text = element({tag: "p", className: "solitaire-message"})
  const coverButton = button({className: "game-view-primary"})
  root.append(text, coverButton)
  return {root, text, coverButton}
}

function controlElements() {
  const root = element({tag: "div", className: "solitaire-controls"})
  const undo = button({className: "solitaire-control", text: UNDO_TEXT})
  const newDeal = button({className: "solitaire-control"})
  root.append(undo, newDeal)
  return {root, undo, newDeal}
}

function viewElements({hearControl}) {
  // A press on a part of the game that takes no focus gives it to the root, so
  // the arrows are still heard.
  const root = element({tag: "div", className: "solitaire"})
  root.tabIndex = -1
  const header = gameHeader({title: TITLE})
  // The room a board has, which a board can be higher than.
  const room = element({tag: "div", className: "solitaire-room"})
  const table = createTable({hearControl})
  const cover = coverElements()
  const controls = controlElements()
  const status = element({tag: "p", className: HIDDEN_TEXT_CLASS_NAME})
  status.setAttribute("role", "status")

  const stage = element({tag: "div", className: "solitaire-stage"})
  stage.append(room, table.root, cover.root)
  const body = element({tag: "div", className: "solitaire-body"})
  body.append(stage, controls.root)
  root.append(header.root, body, status)
  return {root, header, body, room, table, cover, controls, status}
}

function elapsedMsOf({screen}) {
  if (screen.kind === ScreenKind.board) {
    return screen.board.elapsedMs
  }

  return TIME_NONE_MS
}

// The caption keeps its room where it is not shown, so nothing under it moves.
function drawHeader({header, state, shown}) {
  writeText({target: header.caption, text: CAPTION_TEXT})
  header.caption.toggleAttribute("data-unseen", captionlessKinds.includes(shown))
  const elapsedMs = elapsedMsOf(state)
  writeText({target: header.reading, text: timeText(elapsedMs)})
  const isStopped = pausedKinds.includes(shown)
  const isRunnable = isStopped || shown === ShownKind.playing
  drawClockButton({header, isRunnable, isStopped})
}

// A closed window has no room, and the board is drawn once it has one again.
function drawTable({elements, state, shown, isMotionReduced}) {
  const {table, room} = elements
  const {clientWidth: width, clientHeight: height} = room
  const isDrawn = boardShownKinds.includes(shown) && width > 0

  if (!isDrawn) {
    table.hide()
    return
  }

  table.root.toggleAttribute("inert", shown === ShownKind.won)
  const {screen: {board}, focus} = state
  table.draw({board, focus, pickedCards: pickedCardsOf(state), lifts: liftsOf(state), width, height, isMotionReduced})
}

function drawCover({cover, state, shown}) {
  const {root, text, coverButton} = cover
  root.hidden = shown === ShownKind.playing
  coverButton.hidden = dealingKinds.includes(shown)
  writeAttribute({target: root, name: "data-cover", value: shown})

  switch (shown) {
    case ShownKind.playing:
      break
    case ShownKind.preparing:
    case ShownKind.dealing:
      writeText({target: text, text: DEALING_TEXT})
      break
    case ShownKind.dealPaused:
    case ShownKind.paused:
      writeText({target: text, text: PAUSED_TEXT})
      writeText({target: coverButton, text: RESUME_TEXT})
      break
    case ShownKind.won:
      writeText({target: text, text: wonText(state.screen.board)})
      writeText({target: coverButton, text: newDealText(NOT_QUESTIONED)})
      break
    case ShownKind.unavailable:
    case ShownKind.failed:
      writeMessage({element: text, message: state.screen.message})
      writeText({target: coverButton, text: RETRY_TEXT})
      break
    default:
      unreachable(shown, "solitaire view: what is shown is of unknown kind")
  }
}

// A button that took back the last change, or asked for the deal being made,
// keeps focus, which a disabled one loses.
function drawControls({controls, state, shown}) {
  const {undo, newDeal} = controls
  const isUndoable = shown === ShownKind.playing && state.screen.board.canUndo
  const isWaiting = dealingKinds.includes(shown) || shown === ShownKind.failed
  writeAttribute({target: undo, name: "aria-disabled", value: !isUndoable})
  writeAttribute({target: newDeal, name: "aria-disabled", value: isWaiting})
  writeText({target: newDeal, text: newDealText(state)})
}

function focusTargetElement({elements, state}) {
  const target = focusTargetOf(state)

  switch (target) {
    case FocusTarget.place:
      return elements.table.controlAt(state.focus)
    case FocusTarget.button:
      return elements.cover.coverButton
    case FocusTarget.cover:
      return elements.cover.root
    case FocusTarget.newDeal:
      return elements.controls.newDeal
    default:
      return unreachable(target, "solitaire view: a focus target of unknown kind")
  }
}

function withStored(action) {
  if (storedActionKinds.includes(action.kind)) {
    return {...action, stored: storedSettings.readSolitaireGame()}
  }

  return action
}

function start({container}) {
  const placesByControl = new WeakMap()
  const elements = viewElements({hearControl})
  const reducedMotion = window.matchMedia(REDUCED_MOTION_QUERY)
  const listening = new AbortController()
  const roomResizes = new ResizeObserver(() => { send({kind: ViewEventKind.dragStopped}) })
  const opened = openedView()
  const offer = finishOffer({name: GameName.solitaire, takeFocus})
  let {state} = opened
  let session = null
  let frame = NO_FRAME

  function draw() {
    cancelAnimationFrame(frame)
    frame = NO_FRAME
    const {header, cover, controls} = elements
    const shown = shownKindOf(state)
    drawHeader({header, state, shown})
    drawCover({cover, state, shown})
    drawControls({controls, state, shown})
    drawTable({elements, state, shown, isMotionReduced: reducedMotion.matches})
  }

  function follow(step) {
    const focused = document.activeElement
    const isHeld = elements.root.contains(focused)
    state = step.state
    draw()
    offer.show(state.screen.board)

    if (isHeld) {
      settleFocus(focused)
    }

    for (const effect of step.effects) {
      applyEffect(effect)
    }
  }

  // Moves focus on where `focused`, which held it, lost it as it was moved in
  // the page or is out of reach, or is the words that hold it only while there
  // is no control to take it.
  function settleFocus(focused) {
    const target = focusTargetElement({elements, state})
    const isResting = focused === elements.cover.root && focused !== target
    const isLost = document.activeElement !== focused || isOutOfReach(focused)
    const isMovedOn = isResting || isLost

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

  // Takes a move of a pointer, which asks for no effect and can come more often
  // than a frame, and has it drawn in the next one.
  function track(event) {
    const {state: next} = transition({state, event})
    const isDrawingDue = next !== state && frame === NO_FRAME
    state = next

    if (isDrawingDue) {
      frame = requestAnimationFrame(draw)
    }
  }

  // Where another window's game is ahead, this one goes on from there.
  function store(answer) {
    const change = gamesStore.storeSolitaire(answer)

    if (change === GameWriteKind.behind) {
      send({kind: ViewEventKind.fellBehind})
    }
  }

  // The live region is emptied, since a second failure in the same words is
  // news too.
  function startSession(number) {
    elements.status.textContent = NO_TEXT
    session = startGame({
      game: GameName.solitaire,
      options: {number, stored: storedSettings.readSolitaireGame()},
      onState(received) { send({kind: ViewEventKind.received, state: received}) },
      onStore: store,
      onFailure() { send({kind: ViewEventKind.failed}) }
    })
  }

  function applyEffect(effect) {
    switch (effect.kind) {
      case ViewEffectKind.start:
        startSession(effect.number)
        break
      case ViewEffectKind.act:
        session.act(withStored(effect.action))
        break
      case ViewEffectKind.announce:
        elements.status.textContent = effect.text
        break
      case ViewEffectKind.focus:
        takeFocus()
        break
      default:
        unreachable(effect.kind, "solitaire view: an effect of unknown kind")
    }
  }

  function followFocus(place) {
    if (!isSamePlace({place, other: state.focus})) {
      send({kind: ViewEventKind.focused, place})
    }
  }

  function hearControl({control, place}) {
    placesByControl.set(control, place)
    control.addEventListener("focus", () => { followFocus(place) })
    control.addEventListener("click", (event) => {
      control.focus()
      send({kind: ViewEventKind.tapped, place, isByPointer: isPointerClick(event)})
    })
  }

  function placeOf(target) {
    if (placesByControl.has(target)) {
      return placesByControl.get(target)
    }

    return NO_PLACE
  }

  // While the game is played the page behind the window is inert, and a press
  // beside the game leaves focus on nothing, so the keys are heard on the whole
  // document then. A browser closes the window at the keydown of Escape, and
  // leaves it open where that is canceled.
  function pressKey(event) {
    const {target} = event
    const {root, table} = elements
    const isInGame = root.contains(target)
    const isHeard = isInGame || shownKindOf(state) === ShownKind.playing

    if (!isHeard) {
      return
    }

    const use = keyUseOf({
      state,
      key: event.key,
      isRepeated: event.repeat,
      isShortcut: isShortcut(event),
      isOnBoard: target === root || table.root.contains(target),
      isOnButton: isInGame && target instanceof HTMLButtonElement
    })

    switch (use) {
      case KeyUse.browser:
        break
      case KeyUse.dropped:
        event.preventDefault()
        break
      case KeyUse.view:
        event.preventDefault()
        send({kind: ViewEventKind.keyPressed, key: event.key})
        break
      default:
        unreachable(use, "solitaire view: a key of unknown use")
    }
  }

  function listen() {
    const {header, room, table, cover, controls} = elements
    document.addEventListener("keydown", pressKey, {signal: listening.signal})
    hearDrags({table, signal: listening.signal, placeOf, readState() { return state }, track, send})
    roomResizes.observe(room)
    hearPress(header.clockButton, () => { send({kind: ViewEventKind.mainPicked}) })
    hearPress(cover.coverButton, () => { send({kind: ViewEventKind.mainPicked}) })
    hearPress(controls.undo, () => { send({kind: ViewEventKind.undoPicked}) })
    hearPress(controls.newDeal, () => { send({kind: ViewEventKind.newDealPicked}) })
  }

  listen()
  elements.cover.root.append(offer.button, offer.note)
  const endKeeping = keepFocusedInView({root: elements.root, header: elements.header.root, body: elements.body})
  container.append(elements.root)
  follow(opened)
  return {
    pause() { send({kind: ViewEventKind.paused}) },
    resume() { send({kind: ViewEventKind.reopened}) },
    // Every other listener is on an element of this session, which leaves the
    // page with it.
    destroy() {
      offer.end()
      listening.abort()
      cancelAnimationFrame(frame)
      roomResizes.disconnect()
      endKeeping()
      session.destroy()
    }
  }
}

/** The Solitaire game: its `name` and its `start` call, which returns the session. */
export const solitaire = Object.freeze({name: GameName.solitaire, start})
