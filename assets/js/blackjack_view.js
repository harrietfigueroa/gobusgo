// Blackjack as the window of the games plays it: the page of a session, which
// draws the states the games' worker sends and sends it what the rider does. This
// module holds the elements around the table, moves focus, hears presses, and
// reads and writes storage. What each press does next is worked out by a pure
// transition, whose effects are applied here.

import {createTable} from "./blackjack_table.js"
import {
  FocusKind,
  KeyUse,
  ShownKind,
  ViewEffectKind,
  ViewEventKind,
  controlsOf,
  focusTargetOf,
  keyUseOf,
  noticeTextOf,
  openedView,
  shownKindOf,
  transition
} from "./blackjack_view_state.js"
import {DEAL_TEXT, betText, chipsText, handCountText, moveText, newRunText} from "./blackjack_view_text.js"
import {button, element} from "./dom_element.js"
import {finishOffer} from "./finish_offer.js"
import {
  HIDDEN_TEXT_CLASS_NAME,
  focusOn,
  gameHeader,
  group,
  hearPress,
  isOutOfReach,
  isShortcut,
  keepFocusedInView,
  showInView,
  writeAttribute,
  writeText
} from "./game_view_parts.js"
import {startGame} from "./games_client.js"
import {BlackjackMove, GameName} from "./games_messages.js"
import {gamesStore} from "./games_store.js"
import {writeMessage} from "./message.js"
import {storedSettings} from "./stored_settings.js"
import {unreachable} from "#core/assert.js"

const TITLE = "Blackjack"
const PREPARING_TEXT = "Setting the table"
const RETRY_TEXT = "Try again"
const BETS_NAME = "Bet"
const MOVES_NAME = "Moves"
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)"
const CONTROL_CLASS_NAME = "blackjack-control"
const PRIMARY_CLASS_NAME = "game-view-primary"
const PRIMARY_CONTROL_CLASS_NAME = `${CONTROL_CLASS_NAME} ${PRIMARY_CLASS_NAME}`

const primaryMoves = Object.freeze([BlackjackMove.hit, BlackjackMove.stand])
const coveredKinds = Object.freeze([ShownKind.preparing, ShownKind.failed])

function now() {
  return performance.now()
}

function coverElements() {
  const root = element({tag: "div", className: "blackjack-cover"})
  root.tabIndex = -1
  const text = element({tag: "p", className: "blackjack-cover-message"})
  const retry = button({className: PRIMARY_CLASS_NAME, text: RETRY_TEXT})
  root.append(text, retry)
  return {root, text, retry}
}

function moveButton(move) {
  if (primaryMoves.includes(move)) {
    return button({className: PRIMARY_CONTROL_CLASS_NAME, text: moveText(move)})
  }

  return button({className: CONTROL_CLASS_NAME, text: moveText(move)})
}

function controlElements() {
  const root = element({tag: "div", className: "blackjack-controls"})
  const betting = element({tag: "div", className: "blackjack-betting"})
  const bets = group({className: "blackjack-bets", label: BETS_NAME})
  const deal = button({className: PRIMARY_CONTROL_CLASS_NAME, text: DEAL_TEXT})
  betting.append(bets, deal)
  const moves = group({className: "blackjack-moves", label: MOVES_NAME})
  const moveButtons = new Map()

  for (const move of Object.values(BlackjackMove)) {
    const created = moveButton(move)
    moveButtons.set(move, created)
    moves.append(created)
  }

  const newRun = button({className: CONTROL_CLASS_NAME})
  root.append(betting, moves, newRun)
  // The bets come with the first table.
  return {root, betting, bets, betButtons: new Map(), deal, moves, moveButtons, newRun}
}

function viewElements() {
  // A press on a part of the game that takes no focus gives it to the root, so
  // the next Tab goes on from there.
  const root = element({tag: "div", className: "blackjack"})
  root.tabIndex = -1
  const header = gameHeader({title: TITLE})
  header.clockButton.hidden = true
  // Its room is kept before the first table, so the title stays where it is.
  writeText({target: header.caption, text: handCountText({handNumber: 1})})
  const cover = coverElements()
  const table = createTable()
  const controls = controlElements()
  const status = element({tag: "p", className: HIDDEN_TEXT_CLASS_NAME})
  status.setAttribute("role", "status")

  const stage = element({tag: "div", className: "blackjack-stage"})
  stage.append(cover.root, table.root)
  const body = element({tag: "div", className: "blackjack-body"})
  body.append(stage, controls.root)
  root.append(header.root, body, status)
  return {root, header, body, cover, table, controls, status}
}

function drawCover({cover, state, shown}) {
  const {root, text, retry} = cover
  root.hidden = !coveredKinds.includes(shown)
  retry.hidden = shown !== ShownKind.failed
  switch (shown) {
    case ShownKind.preparing:
      writeText({target: text, text: PREPARING_TEXT})
      break
    case ShownKind.failed:
      writeMessage({element: text, message: state.screen.message})
      break
    case ShownKind.betting:
    case ShownKind.playing:
    case ShownKind.over:
      break
    default:
      unreachable(shown, "blackjack view: what is shown is of unknown kind")
  }
}

function drawTable({elements, state, shown, isMotionReduced}) {
  const {header, table} = elements

  if (coveredKinds.includes(shown)) {
    table.hide()
    return
  }

  const {screen: {table: shownTable}} = state
  writeText({target: header.caption, text: handCountText(shownTable)})
  writeText({target: header.reading, text: chipsText(shownTable.chips)})
  table.draw({table: shownTable, noticeText: noticeTextOf(state), isMotionReduced})
}

// A button that is not offered keeps the focus that a disabled one loses.
function drawControls({controls, betButtonOf, state, shown}) {
  const {root, betting, moves, moveButtons, newRun} = controls
  const {bets, moves: moveControls, isNewRunOffered} = controlsOf(state)
  root.hidden = shown === ShownKind.failed
  betting.hidden = shown !== ShownKind.betting
  moves.hidden = shown !== ShownKind.playing
  newRun.hidden = !isNewRunOffered
  newRun.classList.toggle(PRIMARY_CLASS_NAME, shown === ShownKind.over)
  writeText({target: newRun, text: newRunText(state)})

  for (const {bet, isPicked, isOffered} of bets) {
    const betButton = betButtonOf(bet)
    writeAttribute({target: betButton, name: "aria-pressed", value: isPicked})
    writeAttribute({target: betButton, name: "aria-disabled", value: !isOffered})
  }

  for (const {move, isOffered} of moveControls) {
    writeAttribute({target: moveButtons.get(move), name: "aria-disabled", value: !isOffered})
  }
}

function focusTargetElement({elements, state}) {
  const {cover, controls} = elements
  const target = focusTargetOf(state)

  switch (target.kind) {
    case FocusKind.cover:
      return cover.root
    case FocusKind.retry:
      return cover.retry
    case FocusKind.deal:
      return controls.deal
    case FocusKind.bet:
      return controls.betButtons.get(target.bet)
    case FocusKind.move:
      return controls.moveButtons.get(target.move)
    case FocusKind.newRun:
      return controls.newRun
    default:
      return unreachable(target.kind, "blackjack view: a focus target of unknown kind")
  }
}

function start({container}) {
  const elements = viewElements()
  const reducedMotion = window.matchMedia(REDUCED_MOTION_QUERY)
  const roomResizes = new ResizeObserver(draw)
  const opened = openedView({atMs: now()})
  const offer = finishOffer({name: GameName.blackjack, takeFocus})
  let {state} = opened
  let session = null

  function draw() {
    const {root, cover, controls} = elements
    const shown = shownKindOf(state)
    writeAttribute({target: root, name: "data-shown", value: shown})
    drawCover({cover, state, shown})
    drawTable({elements, state, shown, isMotionReduced: reducedMotion.matches})
    drawControls({controls, betButtonOf, state, shown})
  }

  function betButtonOf(bet) {
    const {bets, betButtons} = elements.controls

    if (!betButtons.has(bet)) {
      const created = button({className: "blackjack-bet", text: betText(bet)})
      hearPress(created, () => { send({kind: ViewEventKind.betPicked, bet}) })
      betButtons.set(bet, created)
      bets.append(created)
    }

    return betButtons.get(bet)
  }

  function follow(step) {
    const focused = document.activeElement
    const isHeld = elements.root.contains(focused)
    state = step.state
    draw()
    offer.show(state.screen.table)

    if (isHeld) {
      settleFocus(focused)
    }

    for (const effect of step.effects) {
      applyEffect(effect)
    }
  }

  // Moves focus on where `focused`, which held it, is out of reach now. The table
  // can have grown above a control that keeps it.
  function settleFocus(focused) {
    if (isOutOfReach(focused)) {
      takeFocus()
      return
    }

    if (elements.body.contains(focused)) {
      showInView(focused)
    }
  }

  function takeFocus() {
    focusOn(focusTargetElement({elements, state}))
  }

  function send(event) {
    follow(transition({state, event: {...event, atMs: now()}}))
  }

  function startSession(number) {
    session = startGame({
      game: GameName.blackjack,
      options: {number, stored: storedSettings.readBlackjackRun()},
      onState(received) { send({kind: ViewEventKind.received, state: received}) },
      onStore(answer) { send({kind: ViewEventKind.wrote, outcome: gamesStore.storeBlackjack(answer)}) },
      onFailure() { send({kind: ViewEventKind.failed}) }
    })
  }

  function applyEffect(effect) {
    switch (effect.kind) {
      case ViewEffectKind.start:
        startSession(effect.number)
        break
      case ViewEffectKind.act:
        session.act({...effect.action, stored: storedSettings.readBlackjackRun()})
        break
      case ViewEffectKind.announce:
        elements.status.textContent = effect.text
        break
      case ViewEffectKind.focus:
        takeFocus()
        break
      default:
        unreachable(effect.kind, "blackjack view: an effect of unknown kind")
    }
  }

  function pressKey(event) {
    const use = keyUseOf({
      key: event.key,
      isRepeated: event.repeat,
      isShortcut: isShortcut(event),
      isOnButton: event.target instanceof HTMLButtonElement
    })

    if (use === KeyUse.dropped) {
      event.preventDefault()
    }
  }

  function listen() {
    const {root, cover, table, controls} = elements
    root.addEventListener("keydown", pressKey)
    roomResizes.observe(table.room)
    hearPress(cover.retry, () => { send({kind: ViewEventKind.retryPicked}) })
    hearPress(controls.deal, () => { send({kind: ViewEventKind.dealPicked}) })
    hearPress(controls.newRun, () => { send({kind: ViewEventKind.newRunPicked}) })

    for (const [move, moveControl] of controls.moveButtons) {
      hearPress(moveControl, () => { send({kind: ViewEventKind.movePicked, move}) })
    }
  }

  listen()
  elements.controls.newRun.after(offer.button)
  elements.controls.root.prepend(offer.note)
  const endKeeping = keepFocusedInView({root: elements.root, header: elements.header.root, body: elements.body})
  container.append(elements.root)
  follow(opened)
  return {
    pause() { send({kind: ViewEventKind.paused}) },
    resume() { send({kind: ViewEventKind.reopened}) },
    // Every listener is on an element of this session, which leaves the page
    // with it.
    destroy() {
      offer.end()
      roomResizes.disconnect()
      endKeeping()
      session.destroy()
    }
  }
}

/** The Blackjack game: its `name` and its `start` call, which returns the session. */
export const blackjack = Object.freeze({name: GameName.blackjack, start})
