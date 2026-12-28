// The pointers of Solitaire's board, heard on the whole page and handed on as
// the view's events, in pixels from the board's corner, so that a card stays
// under its pointer in a window that scrolls. Which of them lifts a card, and
// what a release does, is worked out by the view's transition.
//
// The board takes the pointer of a drag as the card is lifted and no sooner,
// since a press that turns out to be a tap is clicked on the control under it.

import {NO_PLACE} from "./solitaire_board.js"
import {ShownKind, ViewEventKind, liftsOf, shownKindOf} from "./solitaire_view_state.js"

const MAIN_BUTTON = 0
// A bit of `buttons`, and its value with none held.
const MAIN_BUTTON_HELD = 1
const NO_BUTTONS = 0
const MOUSE_POINTER_TYPE = "mouse"
const NOTHING_DROPPED = Object.freeze({asks: Object.freeze([]), held: Object.freeze([])})

// The cards a pointer holds, `{cards, x, y}`, as a list of one or none.
function heldLiftsOf({gesture}) {
  return liftsOf({...NOTHING_DROPPED, gesture})
}

function isLifting(state) {
  return heldLiftsOf(state).length > 0
}

/**
 * Hears the pointers of the page until `signal` is aborted, for the board of
 * `table`, whose root is never moved.
 *
 * - `placeOf(target)`: the place of the control `target`, or `NO_PLACE`.
 * - `readState()`: the view's state.
 * - `track(event)`: takes a move of a pointer, whose drawing can wait for the
 *   next frame.
 * - `send(event)`: takes any other event of the view, drawn at once.
 */
export function hearDrags({table, signal, placeOf, readState, track, send}) {
  const {root: board} = table
  // Each pointer that is down, by its id: its `type`, and where it was last.
  const pointers = new Map()

  function pointOnBoard({x, y}) {
    const {left, top} = board.getBoundingClientRect()
    return {x: x - left, y: y - top}
  }

  // A pointer that comes down beside the board ends a drag too.
  function press(event) {
    if (shownKindOf(readState()) !== ShownKind.playing) {
      return
    }

    const {pointerId, pointerType: type, clientX: x, clientY: y} = event
    let place = NO_PLACE

    if (event.button === MAIN_BUTTON) {
      place = placeOf(event.target)
      pointers.set(pointerId, {type, x, y})
    }

    send({kind: ViewEventKind.pointerPressed, pointerId, place, ...pointOnBoard({x, y})})
  }

  function follow({pointerId, x, y}) {
    const wasLifting = isLifting(readState())
    track({kind: ViewEventKind.pointerMoved, pointerId, ...pointOnBoard({x, y})})
    const isLiftedNow = !wasLifting && isLifting(readState())

    if (isLiftedNow) {
      board.setPointerCapture(pointerId)
    }
  }

  // The browser tells of no release where another button of the mouse is held,
  // nor where it missed the release, which is no drop.
  function move(event) {
    const {pointerId, clientX: x, clientY: y, buttons} = event

    if (!pointers.has(pointerId)) {
      return
    }

    if (buttons === NO_BUTTONS) {
      cancel(event)
      return
    }

    if ((buttons & MAIN_BUTTON_HELD) === 0) {
      release(event)
      return
    }

    pointers.set(pointerId, {...pointers.get(pointerId), x, y})
    follow({pointerId, x, y})
  }

  function pileUnderHeld() {
    for (const {cards: [card], x, y} of heldLiftsOf(readState())) {
      return table.pileUnder({card, x, y})
    }

    return NO_PLACE
  }

  function release(event) {
    const {pointerId, clientX: x, clientY: y} = event

    if (pointers.delete(pointerId)) {
      track({kind: ViewEventKind.pointerMoved, pointerId, ...pointOnBoard({x, y})})
      send({kind: ViewEventKind.pointerReleased, pointerId, pile: pileUnderHeld()})
    }
  }

  function cancel({pointerId}) {
    if (pointers.delete(pointerId)) {
      send({kind: ViewEventKind.pointerCanceled, pointerId})
    }
  }

  // A finger's pointer belongs to the card it came down on until the board
  // takes it, and the card loses it then.
  function loseCapture({pointerId}) {
    const isLost = pointers.has(pointerId) && !board.hasPointerCapture(pointerId)

    if (isLost) {
      send({kind: ViewEventKind.dragStopped})
    }
  }

  function scroll() {
    if (!isLifting(readState())) {
      return
    }

    for (const [pointerId, {x, y}] of pointers) {
      follow({pointerId, x, y})
    }
  }

  function isFingerDown() {
    for (const {type} of pointers.values()) {
      if (type !== MOUSE_POINTER_TYPE) {
        return true
      }
    }

    return false
  }

  // A finger that rests on a card asks some browsers for a menu, which would
  // take the finger from the card. A mouse whose press opened a menu is let go
  // there, unheard.
  function openMenu(event) {
    const isRest = isFingerDown() && board.contains(event.target)
    const isRefused = isLifting(readState()) || isRest

    if (isRefused) {
      event.preventDefault()
      return
    }

    for (const pointerId of Array.from(pointers.keys())) {
      cancel({pointerId})
    }
  }

  const listeners = {
    pointerdown: press,
    pointermove: move,
    pointerup: release,
    pointercancel: cancel,
    lostpointercapture: loseCapture,
    contextmenu: openMenu
  }

  for (const [name, listener] of Object.entries(listeners)) {
    document.addEventListener(name, listener, {signal})
  }

  // A scroll of an element does not rise to the page.
  document.addEventListener("scroll", scroll, {signal, capture: true})
}
