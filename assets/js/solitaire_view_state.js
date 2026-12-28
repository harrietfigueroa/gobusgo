// The rules of Solitaire's view: which screen it shows, which card is picked or
// lifted, where focus is, and what a tap, a key, or a drop sends the games'
// worker. Everything here is pure. Nothing here judges a move: which cards can be
// lifted comes with each board, and every move is sent for the worker to accept
// or refuse.
//
// The worker answers each action with one state, in order. A move, an undo, or
// a new deal is sent only once every action before it is answered, so each is
// made on the board the worker holds. What the rider does until then is held, in
// order, and done on the board of the answer. A pause, a resume, and a catch-up
// are sent at once.
//
// A pause covers the board, and a resume uncovers it, before the worker answers,
// so what is shown follows from what the rider asked for last.

import {assertCondition, unreachable} from "#core/assert.js"
import {SolitaireActionKind, SolitaireMoveKind, SolitairePhase, SolitaireReplyKind, SolitaireStateKind} from "./games_messages.js"
import {NO_PLACE, PlaceKind, STOCK_PLACE, cardPlace, columnPlace, controlOfPile, isControl, isSamePlace, isSameTable, pileOf, runFrom} from "./solitaire_board.js"
import {Direction, neighborOf} from "./solitaire_layout.js"
import {CAUGHT_UP_TEXT, NEW_DEAL_TEXT, NO_TEXT, QUESTION_TEXT, movedText, refusalText, undoneText, wonText} from "./solitaire_view_text.js"

/**
 * What the view holds: the wait for the worker's first state; a deal being
 * searched for; a `board`, the worker's last one; or, each with its `message`, a
 * search that found nothing and a worker that failed.
 */
export const ScreenKind = Object.freeze({preparing: "preparing", dealing: "dealing", board: "board", unavailable: "unavailable", failed: "failed"})

/** What the view shows: a screen as it is, one that a pause covers, or a board that is won. */
export const ShownKind = Object.freeze({
  preparing: "preparing",
  dealing: "dealing",
  dealPaused: "dealPaused",
  playing: "playing",
  paused: "paused",
  won: "won",
  unavailable: "unavailable",
  failed: "failed"
})

/**
 * What reaches the view. A `place` is of a `PlaceKind`.
 *
 * - `{kind: reopened}`: the window is open again.
 * - `{kind: paused}`: the window is closed, or the page hidden.
 * - `{kind: received, state}`: a state of the worker's, a `SolitaireStateKind`.
 * - `{kind: failed}`: the worker was given up.
 * - `{kind: fellBehind}`: a write was answered `behind`, since storage holds a
 *   game that is ahead.
 * - `{kind: tapped, place, isByPointer}`: a click on a control of the board,
 *   made by a pointer or by a key or a screen reader.
 * - `{kind: focused, place}`: focus on a control of the board, which a screen
 *   reader moves with no key and no click.
 * - `{kind: undoPicked}` and `{kind: newDealPicked}`.
 * - `{kind: mainPicked}`: the button of what is shown, which pauses, resumes,
 *   deals, or tries again.
 * - `{kind: keyPressed, key}`: a key by its DOM name that `keyUseOf` gives the
 *   view.
 * - `{kind: pointerPressed, pointerId, place, x, y}`: any pointer that comes
 *   down on the board, with the control under it or `NO_PLACE`, and
 *   `{kind: pointerMoved, pointerId, x, y}`, in pixels.
 * - `{kind: pointerReleased, pointerId, pile}`: a pointer that goes up, with the
 *   pile the lifted card is over, of `dropPlaceOf`, or `NO_PLACE`.
 * - `{kind: pointerCanceled, pointerId}`: a pointer the browser follows no
 *   more, which makes no click.
 * - `{kind: dragStopped}`: the board has another size, or the browser took the
 *   pointer of a drag away from it. The pointer can still be down.
 */
export const ViewEventKind = Object.freeze({
  reopened: "reopened",
  paused: "paused",
  received: "received",
  failed: "failed",
  fellBehind: "fellBehind",
  tapped: "tapped",
  focused: "focused",
  undoPicked: "undoPicked",
  newDealPicked: "newDealPicked",
  mainPicked: "mainPicked",
  keyPressed: "keyPressed",
  pointerPressed: "pointerPressed",
  pointerMoved: "pointerMoved",
  pointerReleased: "pointerReleased",
  pointerCanceled: "pointerCanceled",
  dragStopped: "dragStopped"
})

/**
 * What an event asks for, once its state is drawn:
 *
 * - `{kind: start}`: a session, from what storage holds.
 * - `{kind: act, action}`: an action of a `SolitaireActionKind` for the worker,
 *   a new deal, a resume, and a catch-up without what storage holds, which is
 *   read as they are sent.
 * - `{kind: announce, text}`: words for a screen reader, or none, which empties
 *   the live region so that the next words are news.
 * - `{kind: focus}`: focus on the target `focusTargetOf` gives.
 */
export const ViewEffectKind = Object.freeze({start: "start", act: "act", announce: "announce", focus: "focus"})

/** Where focus belongs: the state's `focus`, a place on the board, the button of what is shown, or the words in the board's place. */
export const FocusTarget = Object.freeze({place: "place", button: "button", cover: "cover"})

/**
 * What becomes of a key as it goes down: the `browser` has it, the `view` acts
 * on it, or it is `dropped`, kept from the browser with nothing done.
 */
export const KeyUse = Object.freeze({browser: "browser", view: "view", dropped: "dropped"})

/** The most acts held while an answer is waited for. */
export const HELD_COUNT_MAX = 16

// What the worker has yet to answer: a move or an undo, whose answer names its
// number, a new deal, whose answer is a search, or any other action.
const AskKind = Object.freeze({change: "change", newDeal: "newDeal", other: "other"})

// What a rider does to the game, one at a time and in order.
const ActKind = Object.freeze({tap: "tap", drop: "drop", undo: "undo", newDeal: "newDeal", putDown: "putDown"})

// A pointer on the board: none; one `pressed` on a card, which has yet to move
// far enough to lift it; one that has `lifted` cards; one that is `spent`, its
// drag ended while it is still down; or one `released` after a drag, whose click
// is still to come.
const GestureKind = Object.freeze({none: "none", pressed: "pressed", lifted: "lifted", spent: "spent", released: "released"})

const NO_EFFECTS = Object.freeze([])
const NOTHING_HELD = Object.freeze([])
const NO_ASKS = Object.freeze([])
const NO_GESTURE = Object.freeze({kind: GestureKind.none})
const RELEASED_GESTURE = Object.freeze({kind: GestureKind.released})
const FOCUS_EFFECT = Object.freeze({kind: ViewEffectKind.focus})
const START_EFFECT = Object.freeze({kind: ViewEffectKind.start})
const PREPARING = Object.freeze({kind: ScreenKind.preparing})
const DEALING = Object.freeze({kind: ScreenKind.dealing})
const UNAVAILABLE = Object.freeze({
  kind: ScreenKind.unavailable,
  message: Object.freeze({headline: "No deal was found", caption: "Try again to look for another."})
})
const FAILED_START = Object.freeze({
  kind: ScreenKind.failed,
  message: Object.freeze({headline: "The game could not start", caption: "Try again, or reload the page."})
})
const FAILED_PLAY = Object.freeze({
  kind: ScreenKind.failed,
  message: Object.freeze({headline: "The game stopped", caption: "Try again to go on from your last move."})
})
const OTHER_ASK = Object.freeze({kind: AskKind.other, isClockPassed: false})
const FIRST_COLUMN = columnPlace(0)
const NUMBER_FIRST = 1
const ENTER_KEY = "Enter"
const SPACE_KEY = " "
const ESCAPE_KEY = "Escape"
// A finger that taps moves by a few pixels.
const DRAG_LENGTH_PX_MIN = 6

const directionsByKey = new Map([
  ["ArrowUp", Direction.up],
  ["ArrowDown", Direction.down],
  ["ArrowLeft", Direction.left],
  ["ArrowRight", Direction.right]
])

/** The first step of the view: a session is started, and its first state waited for. */
export function openedView() {
  return started({nextNumber: NUMBER_FIRST})
}

function started({nextNumber}) {
  const state = {
    screen: PREPARING,
    isClockWanted: true,
    asks: [OTHER_ASK],
    held: NOTHING_HELD,
    nextNumber,
    pick: NO_PLACE,
    focus: FIRST_COLUMN,
    gesture: NO_GESTURE,
    isDealQuestioned: false
  }
  return {state, effects: [START_EFFECT, FOCUS_EFFECT]}
}

/** The `ShownKind` of `state`. */
export function shownKindOf({screen, isClockWanted}) {
  switch (screen.kind) {
    case ScreenKind.preparing:
      return ShownKind.preparing
    case ScreenKind.dealing:
      if (isClockWanted) {
        return ShownKind.dealing
      }

      return ShownKind.dealPaused
    case ScreenKind.board:
      if (screen.board.phase === SolitairePhase.won) {
        return ShownKind.won
      }

      if (isClockWanted) {
        return ShownKind.playing
      }

      return ShownKind.paused
    case ScreenKind.unavailable:
      return ShownKind.unavailable
    case ScreenKind.failed:
      return ShownKind.failed
    default:
      return unreachable(screen.kind, "solitaire view: a screen of unknown kind")
  }
}

/** The `FocusTarget` of what the view shows. */
export function focusTargetOf(state) {
  const shown = shownKindOf(state)

  switch (shown) {
    case ShownKind.preparing:
    case ShownKind.dealing:
      return FocusTarget.cover
    case ShownKind.playing:
      return FocusTarget.place
    case ShownKind.dealPaused:
    case ShownKind.paused:
    case ShownKind.won:
    case ShownKind.unavailable:
    case ShownKind.failed:
      return FocusTarget.button
    default:
      return unreachable(shown, "solitaire view: what is shown is of unknown kind")
  }
}

function isPlaying(state) {
  return shownKindOf(state) === ShownKind.playing
}

/** The picked card and those on it, in order. The first of them is the one that is pressed. */
export function pickedCardsOf({screen, pick}) {
  if (pick.kind === PlaceKind.none) {
    return []
  }

  return runFrom({board: screen.board, card: pick.card})
}

/**
 * The cards drawn away from their places, `{cards, x, y}` for each run, moved by
 * `x` and `y` pixels: those dropped whose move is not answered, and those a
 * pointer holds.
 */
export function liftsOf({asks, held, gesture}) {
  const lifts = []

  for (const ask of asks) {
    if (ask.kind === AskKind.change) {
      addDrop({lifts, act: ask.act})
    }
  }

  for (const act of held) {
    addDrop({lifts, act})
  }

  if (gesture.kind === GestureKind.lifted) {
    const {cards, x, y} = gesture
    lifts.push({cards, x, y})
  }

  return lifts
}

function addDrop({lifts, act}) {
  if (act.kind === ActKind.drop) {
    const {cards, x, y} = act
    lifts.push({cards, x, y})
  }
}

/**
 * The `KeyUse` of `key`, a DOM name, which `isRepeated` while it is held, where
 * focus is on a control of the board, another button, or neither. The arrows
 * move focus on the board, over and over while they are held. Escape is the
 * view's while a card is picked or lifted. The browser clicks the button that
 * has focus at Enter and the space bar. These three act once however long they
 * are held, so a held Escape that puts a card down leaves the window open. A
 * shortcut is the browser's.
 */
export function keyUseOf({state, key, isRepeated, isShortcut, isOnBoard, isOnButton}) {
  if (isShortcut) {
    return KeyUse.browser
  }

  const isArrowHeard = directionsByKey.has(key) && isOnBoard

  if (isArrowHeard) {
    return KeyUse.view
  }

  const isPressKey = key === ENTER_KEY || key === SPACE_KEY
  const isPress = isPressKey && isOnButton
  const isActedOnce = isPress || key === ESCAPE_KEY
  const isDropped = isActedOnce && isRepeated

  if (isDropped) {
    return KeyUse.dropped
  }

  const isCardHeld = state.pick.kind === PlaceKind.card || state.gesture.kind === GestureKind.lifted
  const isPutDown = key === ESCAPE_KEY && isCardHeld

  if (isPutDown) {
    return KeyUse.view
  }

  return KeyUse.browser
}

/** The state after `event`, and the effects it asks for, in order. Focus moves wherever the event changes what is shown. */
export function transition({state, event}) {
  const step = stepOf({state, event})
  const isShownKept = shownKindOf(step.state) === shownKindOf(state)
  const isFocusSettled = isShownKept || step.effects.includes(FOCUS_EFFECT)

  if (isFocusSettled) {
    return step
  }

  return {state: step.state, effects: [...step.effects, FOCUS_EFFECT]}
}

function stepOf({state, event}) {
  switch (event.kind) {
    case ViewEventKind.reopened:
      return onReopened(state)
    case ViewEventKind.paused:
      return onPaused(state)
    case ViewEventKind.received:
      return onReceived({state, received: event.state})
    case ViewEventKind.failed:
      return onFailed(state)
    case ViewEventKind.fellBehind:
      return onFellBehind(state)
    case ViewEventKind.tapped:
      return onTapped({state, place: event.place, isByPointer: event.isByPointer})
    case ViewEventKind.focused:
      return onFocused({state, place: event.place})
    case ViewEventKind.undoPicked:
      return acted({state, act: {kind: ActKind.undo}})
    case ViewEventKind.newDealPicked:
      return acted({state, act: {kind: ActKind.newDeal}})
    case ViewEventKind.mainPicked:
      return onMain(state)
    case ViewEventKind.keyPressed:
      return onKey({state, key: event.key})
    case ViewEventKind.pointerPressed:
      return unchanged(pointerPressed({state, event}))
    case ViewEventKind.pointerMoved:
      return unchanged(pointerMoved({state, event}))
    case ViewEventKind.pointerReleased:
      return onPointerReleased({state, event})
    case ViewEventKind.pointerCanceled:
      return unchanged(pointerCanceled({state, pointerId: event.pointerId}))
    case ViewEventKind.dragStopped:
      return unchanged({...state, gesture: spentGesture(state.gesture)})
    default:
      return unreachable(event.kind, "solitaire view: an event of unknown kind")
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

// `state` with nothing picked, lifted, held, or questioned.
function atRest(state) {
  return {...state, pick: NO_PLACE, held: NOTHING_HELD, gesture: spentGesture(state.gesture), isDealQuestioned: false}
}

// A pointer that is still down as its drag ends is followed until it goes up,
// so that the click it makes there is not taken for a tap.
function spentGesture(gesture) {
  const isHeld = gesture.kind === GestureKind.pressed || gesture.kind === GestureKind.lifted

  if (isHeld) {
    return {kind: GestureKind.spent, pointerId: gesture.pointerId}
  }

  return gesture
}

function asked({state, action}) {
  return {state: {...state, asks: [...state.asks, OTHER_ASK]}, effects: [acting(action)]}
}

function onReopened(state) {
  if (state.screen.kind === ScreenKind.failed) {
    return started(state)
  }

  const {state: next, effects} = onResumed(state)
  return {state: next, effects: [...effects, FOCUS_EFFECT]}
}

function onResumed(state) {
  return asked({state: {...state, isClockWanted: true, isDealQuestioned: false}, action: {kind: SolitaireActionKind.resume}})
}

// The window pauses a game on every close and each time the page is hidden. A
// pause is sent for a search and for a game that waits for its first move too,
// since the worker can have a deal or a first move under way.
function onPaused(state) {
  const isLeftAlone = state.screen.kind === ScreenKind.failed || !state.isClockWanted

  if (isLeftAlone) {
    return unchanged(state)
  }

  return asked({state: {...atRest(state), isClockWanted: false}, action: {kind: SolitaireActionKind.pause}})
}

function onFailed(state) {
  let screen = FAILED_START

  if (state.screen.kind === ScreenKind.board) {
    screen = FAILED_PLAY
  }

  return {state: {...atRest(state), screen, asks: NO_ASKS}, effects: [announcing(screen.message.headline)]}
}

function onFellBehind(state) {
  if (state.screen.kind === ScreenKind.failed) {
    return unchanged(state)
  }

  return asked({state, action: {kind: SolitaireActionKind.catchUp}})
}

function onMain(state) {
  const shown = shownKindOf(state)

  switch (shown) {
    case ShownKind.preparing:
    case ShownKind.dealing:
      return unchanged(state)
    case ShownKind.playing:
      return onPaused(state)
    case ShownKind.paused:
    case ShownKind.dealPaused:
      return onResumed(state)
    case ShownKind.won:
    case ShownKind.unavailable:
      return acted({state, act: {kind: ActKind.newDeal}})
    case ShownKind.failed:
      return started(state)
    default:
      return unreachable(shown, "solitaire view: what is shown is of unknown kind")
  }
}

// Does `act` where every action is answered, and holds it until then otherwise.
function acted({state, act}) {
  if (state.asks.length === 0) {
    return performed({state, act})
  }

  if (state.held.length < HELD_COUNT_MAX) {
    return unchanged({...state, held: [...state.held, act]})
  }

  return unchanged(state)
}

function performed({state, act}) {
  if (act.kind === ActKind.newDeal) {
    return performedNewDeal(state)
  }

  if (!isPlaying(state)) {
    return unchanged(state)
  }

  const answered = {...state, isDealQuestioned: false}

  switch (act.kind) {
    case ActKind.tap:
      return performedTap({state: answered, act})
    case ActKind.drop:
      return performedDrop({state: answered, act})
    case ActKind.undo:
      return performedUndo({state: answered, act})
    case ActKind.putDown:
      return unchanged({...answered, pick: NO_PLACE})
    default:
      return unreachable(act.kind, "solitaire view: an act of unknown kind")
  }
}

// Sends `action`, a play or an undo, under the next number. The live region is
// emptied first, since a second refusal in the same words is news too.
function sentChange({state, act, action}) {
  const {nextNumber: number, asks} = state
  const next = {...state, nextNumber: number + 1, asks: [...asks, {kind: AskKind.change, number, act}]}
  return {state: next, effects: [announcing(NO_TEXT), acting({...action, number})]}
}

function sentMove({state, act, move}) {
  return sentChange({state, act, action: {kind: SolitaireActionKind.play, move}})
}

function performedUndo({state, act}) {
  if (!state.screen.board.canUndo) {
    return unchanged(state)
  }

  return sentChange({state: {...state, pick: NO_PLACE}, act, action: {kind: SolitaireActionKind.undo}})
}

// A deal asked for over a won game, over a search that ended, or before the
// first move ends no game that the rider plays.
function performedNewDeal(state) {
  const shown = shownKindOf(state)
  const isBetweenSessions = shown === ShownKind.preparing || shown === ShownKind.failed
  const isRefused = isBetweenSessions || shown === ShownKind.dealing

  if (isRefused) {
    return unchanged(state)
  }

  const isInPlay = shown === ShownKind.playing || shown === ShownKind.paused
  const isStarted = isInPlay && state.screen.board.phase !== SolitairePhase.ready
  const isQuestionDue = isStarted && !state.isDealQuestioned

  if (isQuestionDue) {
    return {state: {...state, isDealQuestioned: true}, effects: [announcing(QUESTION_TEXT)]}
  }

  const next = {...atRest(state), screen: DEALING, isClockWanted: true, asks: [...state.asks, {kind: AskKind.newDeal}]}
  return {state: next, effects: [acting({kind: SolitaireActionKind.newDeal})]}
}

// `place` as a pick: a card the worker says can be lifted, or none.
function pickAt({board, place}) {
  const isPickable = place.kind === PlaceKind.card && board.liftableCards.includes(place.card)

  if (isPickable) {
    return place
  }

  return NO_PLACE
}

function isTarget(pile) {
  return pile.kind === PlaceKind.foundation || pile.kind === PlaceKind.column
}

// The move that carries `card` and those on it to `target`, its ends as the
// worker takes them.
function carrying({board, card, target}) {
  const pile = pileOf({board, place: cardPlace(card)})

  if (pile.kind === PlaceKind.column) {
    const {length: cardCount} = runFrom({board, card})
    return {kind: SolitaireMoveKind.carry, source: {...pile, cardCount}, target}
  }

  return {kind: SolitaireMoveKind.carry, source: pile, target}
}

function turningStock({stockCount}) {
  if (stockCount > 0) {
    return {kind: SolitaireMoveKind.turnStock}
  }

  return {kind: SolitaireMoveKind.turnWasteOver}
}

// The picked card stays picked until its move is answered.
function performedTap({state, act}) {
  const {pick} = state
  const {board} = state.screen
  const {place} = act

  if (place.kind === PlaceKind.stock) {
    return sentMove({state: {...state, pick: NO_PLACE}, act, move: turningStock(board)})
  }

  if (pick.kind === PlaceKind.none) {
    return unchanged({...state, pick: pickAt({board, place})})
  }

  if (isSamePlace({place, other: pick})) {
    return unchanged({...state, pick: NO_PLACE})
  }

  const target = pileOf({board, place})

  if (isTarget(target)) {
    return sentMove({state, act, move: carrying({board, card: pick.card, target})})
  }

  return unchanged({...state, pick: pickAt({board, place})})
}

function areSameCards({cards, others}) {
  return cards.join() === others.join()
}

// Whether `cards` can still be lifted together on `board`.
function isRunLiftable({board, cards}) {
  const [card] = cards
  const isLiftable = board.liftableCards.includes(card)
  return isLiftable && areSameCards({cards, others: runFrom({board, card})})
}

// A drop held for an answer that took its cards apart moves nothing.
function performedDrop({state, act}) {
  const {board} = state.screen
  const {cards, pile} = act

  if (!isRunLiftable({board, cards})) {
    return unchanged(state)
  }

  return sentMove({state: {...state, pick: NO_PLACE}, act, move: carrying({board, card: cards[0], target: pile})})
}

// The browser clicks a control that a pointer is let go on, after a drag too.
function onTapped({state, place, isByPointer}) {
  const isDragEnd = isByPointer && state.gesture.kind === GestureKind.released

  if (isDragEnd) {
    return unchanged({...state, gesture: NO_GESTURE})
  }

  if (!isPlaying(state)) {
    return unchanged(state)
  }

  return acted({state: {...state, focus: place}, act: {kind: ActKind.tap, place}})
}

function onFocused({state, place}) {
  if (!isPlaying(state)) {
    return unchanged(state)
  }

  return unchanged({...state, focus: place})
}

function onKey({state, key}) {
  if (!isPlaying(state)) {
    return unchanged(state)
  }

  if (key === ESCAPE_KEY) {
    return acted({state: {...state, gesture: spentGesture(state.gesture)}, act: {kind: ActKind.putDown}})
  }

  const direction = directionsByKey.get(key)
  assertCondition(direction !== undefined, `solitaire view: the key ${String(key)} is one the view hears`)
  const focus = neighborOf({board: state.screen.board, place: state.focus, direction})
  return {state: {...state, focus, isDealQuestioned: false}, effects: [FOCUS_EFFECT]}
}

function isOfPointer({gesture, pointerId}) {
  const isFollowed = gesture.kind !== GestureKind.none && gesture.kind !== GestureKind.released
  return isFollowed && gesture.pointerId === pointerId
}

// A second finger ends the drag of the first, and starts none.
function pointerPressed({state, event}) {
  const {gesture} = state
  const {pointerId, place, x, y} = event
  const isHeld = gesture.kind === GestureKind.pressed || gesture.kind === GestureKind.lifted
  const isSecond = isHeld && gesture.pointerId !== pointerId

  if (isSecond) {
    return {...state, gesture: spentGesture(gesture)}
  }

  const isOnLiftable = isPlaying(state) && pickAt({board: state.screen.board, place}).kind === PlaceKind.card

  if (isOnLiftable) {
    return {...state, gesture: {kind: GestureKind.pressed, pointerId, card: place.card, startX: x, startY: y}}
  }

  return {...state, gesture: NO_GESTURE}
}

function pointerMoved({state, event}) {
  const {gesture} = state

  if (!isOfPointer({gesture, pointerId: event.pointerId})) {
    return state
  }

  const x = event.x - gesture.startX
  const y = event.y - gesture.startY

  switch (gesture.kind) {
    case GestureKind.pressed:
      return liftedAt({state, x, y})
    case GestureKind.lifted:
      return {...state, gesture: {...gesture, x, y}}
    case GestureKind.spent:
      return state
    default:
      return unreachable(gesture.kind, "solitaire view: a pointer of unknown gesture")
  }
}

// The state with the pressed card lifted, where the pointer is `x` and `y` from
// its start, far enough to be a drag, and the card can still be lifted.
function liftedAt({state, x, y}) {
  const {gesture} = state
  const {board} = state.screen
  const place = cardPlace(gesture.card)
  const isFar = Math.hypot(x, y) >= DRAG_LENGTH_PX_MIN
  const isLifted = isFar && pickAt({board, place}).kind === PlaceKind.card

  if (!isLifted) {
    return state
  }

  const cards = runFrom({board, card: gesture.card})
  const pile = pileOf({board, place})
  return {...state, pick: NO_PLACE, focus: place, isDealQuestioned: false, gesture: {...gesture, kind: GestureKind.lifted, cards, pile, x, y}}
}

function onPointerReleased({state, event}) {
  const {gesture} = state

  if (!isOfPointer({gesture, pointerId: event.pointerId})) {
    return unchanged(state)
  }

  switch (gesture.kind) {
    case GestureKind.pressed:
      return unchanged({...state, gesture: NO_GESTURE})
    case GestureKind.spent:
      return unchanged({...state, gesture: RELEASED_GESTURE})
    case GestureKind.lifted:
      return dropped({state: {...state, gesture: RELEASED_GESTURE}, gesture, pile: event.pile})
    default:
      return unreachable(gesture.kind, "solitaire view: a pointer of unknown gesture")
  }
}

function dropped({state, gesture, pile}) {
  if (pile.kind === PlaceKind.none) {
    return {state, effects: [FOCUS_EFFECT]}
  }

  const {cards, x, y} = gesture
  const step = acted({state, act: {kind: ActKind.drop, place: cardPlace(gesture.card), cards, x, y, pile}})
  return {state: step.state, effects: [...step.effects, FOCUS_EFFECT]}
}

// No click follows a pointer that is canceled.
function pointerCanceled({state, pointerId}) {
  if (isOfPointer({gesture: state.gesture, pointerId})) {
    return {...state, gesture: NO_GESTURE}
  }

  return state
}

function onReceived({state, received}) {
  const asks = asksAfter({state, received})
  const next = {...state, asks}

  // A state of the game before, sent before the worker heard of the new deal.
  if (asks.some(isNewDealAsk)) {
    return unchanged(next)
  }

  switch (received.kind) {
    case SolitaireStateKind.dealing:
    case SolitaireStateKind.dealPaused:
      return unchanged({...atRest(next), screen: DEALING})
    case SolitaireStateKind.unavailable:
      return onUnavailable(next)
    case SolitaireStateKind.board:
      return onBoard({state: next, board: received, settled: settledChange({before: state.asks, after: asks})})
    default:
      return unreachable(received.kind, "solitaire view: a state of unknown kind")
  }
}

// Each action over a search that found nothing is answered with it again.
function onUnavailable(state) {
  const next = {...atRest(state), screen: UNAVAILABLE}

  if (state.screen.kind === ScreenKind.unavailable) {
    return unchanged(next)
  }

  return {state: next, effects: [announcing(UNAVAILABLE.message.headline)]}
}

function isNewDealAsk({kind}) {
  return kind === AskKind.newDeal
}

// What the worker has yet to answer once `received` has arrived. The states that
// answer nothing are the clock's and the end of a search.
function asksAfter({state, received}) {
  const {asks} = state

  if (asks.length === 0) {
    return asks
  }

  const [ask, ...rest] = asks

  switch (ask.kind) {
    case AskKind.change:
      if (received.reply.number === ask.number) {
        return rest
      }

      return asks
    case AskKind.newDeal:
      if (received.kind === SolitaireStateKind.dealing) {
        return rest
      }

      return asks
    case AskKind.other:
      return asksAfterOther({state, received})
    default:
      return unreachable(ask.kind, "solitaire view: an ask of unknown kind")
  }
}

// A state with no number that looks like the clock's is passed over once: the
// clock sends one a second, so a second one cannot be on its way as well. A game
// taken from storage with these cards and more time looks the same, and is then
// answered for by the clock's next state.
function asksAfterOther({state, received}) {
  const [ask, ...rest] = state.asks
  const isPassed = !ask.isClockPassed && isClockState({screen: state.screen, received})

  if (isPassed) {
    return [{...ask, isClockPassed: true}, ...rest]
  }

  return rest
}

function isClockState({screen, received}) {
  const isBoardKept = screen.kind === ScreenKind.board && received.kind === SolitaireStateKind.board

  if (!isBoardKept) {
    return false
  }

  const {board} = screen
  const isRunning = board.phase === SolitairePhase.running && received.phase === SolitairePhase.running
  const isLater = isRunning && received.elapsedMs > board.elapsedMs
  return isLater && isSameTable({board, other: received})
}

// The change that the last state answered, as a list of one or none.
function settledChange({before, after}) {
  const [ask] = before
  const isSettled = before.length > after.length && ask.kind === AskKind.change

  if (isSettled) {
    return [ask]
  }

  return []
}

function onBoard({state, board, settled}) {
  const {screen} = state
  const {step, isFocusMoved} = placedOn({state, board, settled})
  const effects = announcementsOf({screen, board, settled})

  if (isFocusMoved) {
    effects.push(FOCUS_EFFECT)
  }

  const isStanding = step.isClockWanted && board.phase === SolitairePhase.paused
  const isClockDue = isStanding && step.asks.length === 0

  if (isClockDue) {
    const resumed = asked({state: step, action: {kind: SolitaireActionKind.resume}})
    return {state: resumed.state, effects: [...effects, ...resumed.effects]}
  }

  return withHeldDone({state: step, effects})
}

// Does what is held, in order. An act that sends something has the rest held
// again behind it.
function withHeldDone({state, effects}) {
  if (state.asks.length > 0) {
    return {state, effects}
  }

  let next = {...state, held: NOTHING_HELD}
  const done = Array.from(effects)

  for (const act of state.held) {
    const step = acted({state: next, act})
    next = step.state

    for (const effect of step.effects) {
      done.push(effect)
    }
  }

  return {state: next, effects: done}
}

// The state drawn on `board`, with what was picked, lifted, and focused on the
// board before it, and whether focus went with a card that moved.
function placedOn({state, board, settled}) {
  const {screen} = state
  const next = {...state, screen: {kind: ScreenKind.board, board}, pick: pickOn({state, board, settled})}

  if (screen.kind !== ScreenKind.board) {
    return {step: {...next, focus: controlOfPile({board, pile: FIRST_COLUMN})}, isFocusMoved: false}
  }

  const isSame = isSameTable({board: screen.board, other: board})
  const followed = followedPlace({state, settled, board})
  const isFocusMoved = followed.kind !== PlaceKind.none
  let place = state.focus

  if (isFocusMoved) {
    place = followed
  }

  const focus = focusOn({before: screen.board, after: board, place})
  const isDealQuestioned = state.isDealQuestioned && isSame
  return {step: {...next, focus, isDealQuestioned, gesture: gestureOn({gesture: state.gesture, board})}, isFocusMoved}
}

// What is picked on `board`: after a refused tap the card tapped, where it can
// be lifted, and after any other change nothing.
function pickOn({state, board, settled}) {
  const {screen, pick} = state

  for (const {act} of settled) {
    const isRefusedTap = act.kind === ActKind.tap && board.reply.kind === SolitaireReplyKind.refused

    if (isRefusedTap) {
      return pickAt({board, place: act.place})
    }

    return NO_PLACE
  }

  const isKept = screen.kind === ScreenKind.board && isSameTable({board: screen.board, other: board})

  if (isKept) {
    return pick
  }

  return NO_PLACE
}

// The card whose accepted move takes focus with it, unless the rider has moved
// focus on since, or no place.
function followedPlace({state, settled, board}) {
  const isAccepted = board.reply.kind === SolitaireReplyKind.accepted

  for (const {act} of settled) {
    const isCarry = act.kind === ActKind.drop || act.kind === ActKind.tap
    const isFocusLeft = isCarry && isSamePlace({place: state.focus, other: act.place})
    const isFollowed = isAccepted && isFocusLeft

    if (isFollowed) {
      return carriedPlace({state, act})
    }
  }

  return NO_PLACE
}

// The card a tap or a drop carried. A tap on the stock carries none.
function carriedPlace({state, act}) {
  if (act.kind === ActKind.drop) {
    return act.place
  }

  return state.pick
}

// `place` where a rider reaches it on the board `after`, and otherwise what is
// reached at the pile it was in.
function focusOn({before, after, place}) {
  if (isControl({board: after, place})) {
    return place
  }

  const pile = pileOf({board: before, place})

  if (pile.kind === PlaceKind.none) {
    return STOCK_PLACE
  }

  return controlOfPile({board: after, pile})
}

// A drag goes on over a board on which its cards stand as they did.
function gestureOn({gesture, board}) {
  if (gesture.kind !== GestureKind.lifted) {
    return gesture
  }

  const {cards, pile} = gesture
  const pileNow = pileOf({board, place: cardPlace(gesture.card)})
  const isStanding = isSamePlace({place: pileNow, other: pile}) && isRunLiftable({board, cards})

  if (isStanding) {
    return gesture
  }

  return spentGesture(gesture)
}

function announcementsOf({screen, board, settled}) {
  const text = announcedText({screen, board, settled})

  if (text === NO_TEXT) {
    return []
  }

  return [announcing(text)]
}

// What is said of `board`, drawn over `screen`. A board with other cards that
// answers no change is another tab's.
function announcedText({screen, board, settled}) {
  if (screen.kind === ScreenKind.dealing) {
    return NEW_DEAL_TEXT
  }

  if (screen.kind !== ScreenKind.board) {
    return NO_TEXT
  }

  const isWonNow = board.phase === SolitairePhase.won && screen.board.phase !== SolitairePhase.won

  if (isWonNow) {
    return wonText(board)
  }

  for (const {act} of settled) {
    return changeText({act, before: screen.board, after: board})
  }

  if (isSameTable({board: screen.board, other: board})) {
    return NO_TEXT
  }

  return CAUGHT_UP_TEXT
}

function changeText({act, before, after}) {
  const {reply} = after

  if (reply.kind === SolitaireReplyKind.refused) {
    return refusalText(reply.reason)
  }

  if (act.kind === ActKind.undo) {
    return undoneText({before, after})
  }

  return movedText({before, after})
}
