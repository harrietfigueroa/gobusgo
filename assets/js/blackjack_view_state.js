// The rules of Blackjack's view: which screen it shows, which bet is picked, what
// a press sends the games' worker, what a screen reader is told, and where focus
// goes. Everything here is pure, and each event brings its time by the page's
// clock. Nothing here judges a hand: which bets and moves a table takes comes with
// it, and an action it does not offer is not sent.
//
// The worker answers the start and each action with one state, in order, which
// names its number. A press is heard only where every one of them is answered and
// the rider has had time to see the table, and one that is not heard is dropped,
// so none acts on cards that were not on the screen as it was made.
//
// A write that is `behind` means that storage holds a run another window has
// stored since. The states sent before the worker heard of it can show a card that
// was never stored, so none is drawn until the one that answers `takeStored`.
// Every other state is drawn, one that a later action follows too, since it can
// be the one that says a run was taken from another window.

import {assertCondition, unreachable} from "#core/assert.js"
import {RunWriteKind} from "./blackjack_progress.js"
import {NO_TEXT, QUESTION_TEXT, TAKEN_TEXT, UNSAVED_TEXT, changeText, joinedText, refusalText, tableText, takenText} from "./blackjack_view_text.js"
import {BlackjackActionKind, BlackjackMove, BlackjackReplyKind, BlackjackStateKind} from "./games_messages.js"

/**
 * What the view holds: the wait for the worker's first state; a `table`, the
 * worker's last one that is drawn, with the `bet` that is picked; or a worker that
 * failed, with its `message`.
 */
export const ScreenKind = Object.freeze({preparing: "preparing", table: "table", failed: "failed"})

/** What the view shows: the wait, a table in one of the phases of its run, or the failure. */
export const ShownKind = Object.freeze({preparing: "preparing", betting: "betting", playing: "playing", over: "over", failed: "failed"})

/**
 * What reaches the view, each with `atMs`, its time by the page's clock:
 *
 * - `{kind: reopened}`: the window is open again.
 * - `{kind: paused}`: the window is closed, or the page hidden.
 * - `{kind: received, state}`: a state of the worker's, a `BlackjackStateKind`.
 * - `{kind: wrote, outcome}`: a value to store was written, with the
 *   `RunWriteKind` that came of it.
 * - `{kind: failed}`: the worker was given up.
 * - `{kind: betPicked, bet}`, `{kind: dealPicked}`, `{kind: movePicked, move}`,
 *   `{kind: newRunPicked}`, and `{kind: retryPicked}`: a press of a button, of one
 *   that offers nothing too.
 */
export const ViewEventKind = Object.freeze({
  reopened: "reopened",
  paused: "paused",
  received: "received",
  wrote: "wrote",
  failed: "failed",
  betPicked: "betPicked",
  dealPicked: "dealPicked",
  movePicked: "movePicked",
  newRunPicked: "newRunPicked",
  retryPicked: "retryPicked"
})

/**
 * What an event asks for, once its state is drawn:
 *
 * - `{kind: start, number}`: a session, from what storage holds.
 * - `{kind: act, action}`: an action of a `BlackjackActionKind` for the worker,
 *   without what storage holds, which is read as it is sent.
 * - `{kind: announce, text}`: words for a screen reader, or none, which empties
 *   the live region so that the next words are news.
 * - `{kind: focus}`: focus on the target `focusTargetOf` gives.
 */
export const ViewEffectKind = Object.freeze({start: "start", act: "act", announce: "announce", focus: "focus"})

/**
 * Where focus belongs: the words in the table's place, the button that tries
 * again, or the button of a deal, of a `bet`, of a `move`, or of a new run.
 */
export const FocusKind = Object.freeze({cover: "cover", retry: "retry", deal: "deal", bet: "bet", move: "move", newRun: "newRun"})

/** What becomes of a key as it goes down: the `browser` has it, or it is `dropped`, kept from the browser with nothing done. */
export const KeyUse = Object.freeze({browser: "browser", dropped: "dropped"})

/**
 * How long no press is heard after a drawing that changed what a press does. It is
 * the default time of a double click on Windows, so the second click of one falls
 * in it.
 * https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setdoubleclicktime — checked 2026-12-29
 */
export const PRESS_GUARD_MS = 500

// What came of the last value to store: none was written, or a `RunWriteKind`.
const SavingKind = Object.freeze({none: "none", ...RunWriteKind})

// Words written into the live region over others this soon after them would be all
// that a screen reader says, so the two are written together.
const SAID_TOGETHER_MS = 1000

const NUMBER_FIRST = 1
const ENTER_KEY = "Enter"
const SPACE_KEY = " "
const NO_EFFECTS = Object.freeze([])
const FOCUS_EFFECT = Object.freeze({kind: ViewEffectKind.focus})
const HUSH_EFFECT = Object.freeze({kind: ViewEffectKind.announce, text: NO_TEXT})
const NOTHING_SAID = Object.freeze({text: NO_TEXT, atMs: 0})
const PREPARING = Object.freeze({kind: ScreenKind.preparing})
const NO_CONTROLS = Object.freeze({bets: Object.freeze([]), moves: Object.freeze([]), isNewRunOffered: false})
const COVER_FOCUS = Object.freeze({kind: FocusKind.cover})
const RETRY_FOCUS = Object.freeze({kind: FocusKind.retry})
const DEAL_FOCUS = Object.freeze({kind: FocusKind.deal})
const HIT_FOCUS = Object.freeze({kind: FocusKind.move, move: BlackjackMove.hit})
const NEW_RUN_FOCUS = Object.freeze({kind: FocusKind.newRun})
const START_FAILURE = Object.freeze({headline: "The game could not start", caption: "Try again, or reload the page."})
const STOP_HEADLINE = "The game stopped"

/** The first step of the view: a session is started, and its first state waited for. */
export function openedView({atMs}) {
  return started({number: NUMBER_FIRST, atMs})
}

// The numbers of a session go on from those of the one before it.
function started({number, atMs}) {
  const state = {
    screen: PREPARING,
    nextNumber: number + 1,
    answeredNumber: number - 1,
    drawnNumberMin: number,
    saving: SavingKind.none,
    isUnsavedSaid: false,
    isRunQuestioned: false,
    isTaken: false,
    isAway: false,
    unheardText: NO_TEXT,
    said: NOTHING_SAID,
    guardedAtMs: atMs,
    focus: COVER_FOCUS
  }
  return {state, effects: [HUSH_EFFECT, {kind: ViewEffectKind.start, number}, FOCUS_EFFECT]}
}

/** The `ShownKind` of `state`. */
export function shownKindOf({screen}) {
  switch (screen.kind) {
    case ScreenKind.preparing:
      return ShownKind.preparing
    case ScreenKind.table:
      return shownTableKind(screen.table)
    case ScreenKind.failed:
      return ShownKind.failed
    default:
      return unreachable(screen.kind, "blackjack view: a screen of unknown kind")
  }
}

function shownTableKind({kind}) {
  switch (kind) {
    case BlackjackStateKind.betting:
      return ShownKind.betting
    case BlackjackStateKind.playing:
      return ShownKind.playing
    case BlackjackStateKind.over:
      return ShownKind.over
    default:
      return unreachable(kind, "blackjack view: a table in an unknown phase")
  }
}

/** Where focus belongs, `{kind}` of a `FocusKind`, with the `bet` or the `move` of its button. */
export function focusTargetOf({focus}) {
  return focus
}

/**
 * The controls of what `state` shows: `bets`, each `{bet, isPicked, isOffered}`,
 * `moves`, each `{move, isOffered}`, and whether a new run is offered. A table
 * that waits for a deal takes one of the picked bet, which is always offered.
 */
export function controlsOf({screen}) {
  if (screen.kind !== ScreenKind.table) {
    return NO_CONTROLS
  }

  const {table, bet: pickedBet} = screen
  const bets = []
  const moves = []

  for (const {bet, isOffered} of table.bets) {
    bets.push({bet, isPicked: bet === pickedBet, isOffered})
  }

  for (const move of Object.values(BlackjackMove)) {
    moves.push({move, isOffered: table.moves.includes(move)})
  }

  return {bets, moves, isNewRunOffered: isDealt(table)}
}

/** The lines that stand under the message: that the table is another window's, and that the run is not saved. */
export function noticeTextOf({isTaken, saving}) {
  const lines = []

  if (isTaken) {
    lines.push(TAKEN_TEXT)
  }

  if (saving === SavingKind.failed) {
    lines.push(UNSAVED_TEXT)
  }

  return joinedText(lines)
}

/**
 * The `KeyUse` of `key`, a DOM name, which `isRepeated` while it is held. The
 * browser clicks the button that has focus at Enter and the space bar, and a held
 * one clicks it once, however the buttons change under it. Every other key and
 * every shortcut is the browser's.
 */
export function keyUseOf({key, isRepeated, isShortcut, isOnButton}) {
  const isPressKey = key === ENTER_KEY || key === SPACE_KEY
  const isPress = isPressKey && isOnButton
  const isHeldPress = isPress && isRepeated
  const isDropped = isHeldPress && !isShortcut

  if (isDropped) {
    return KeyUse.dropped
  }

  return KeyUse.browser
}

/** The state after `event`, and the effects it asks for, in order. */
export function transition({state, event}) {
  const {atMs} = event

  switch (event.kind) {
    case ViewEventKind.reopened:
      return onReopened({state, atMs})
    case ViewEventKind.paused:
      return onPaused({state, atMs})
    case ViewEventKind.received:
      return onReceived({state, table: event.state, atMs})
    case ViewEventKind.wrote:
      return onWrote({state, outcome: event.outcome})
    case ViewEventKind.failed:
      return onFailed({state, atMs})
    case ViewEventKind.betPicked:
      return onBet({state, bet: event.bet, atMs})
    case ViewEventKind.dealPicked:
      return onDeal({state, atMs})
    case ViewEventKind.movePicked:
      return onMove({state, move: event.move, atMs})
    case ViewEventKind.newRunPicked:
      return onNewRun({state, atMs})
    case ViewEventKind.retryPicked:
      return onRetry({state, atMs})
    default:
      return unreachable(event.kind, "blackjack view: an event of unknown kind")
  }
}

function unchanged(state) {
  return {state, effects: NO_EFFECTS}
}

function isDealt({handBet}) {
  return handBet !== null
}

function isSameTable({table, other}) {
  const shown = {...table, reply: null}
  const otherShown = {...other, reply: null}
  return JSON.stringify(shown) === JSON.stringify(otherShown)
}

// `state` with `action` sent under the next number.
function asked({state, action}) {
  const {nextNumber: number} = state
  return {state: {...state, nextNumber: number + 1}, effects: [{kind: ViewEffectKind.act, action: {...action, number}}]}
}

// `state` with `text` in the live region. What is said while the window is closed
// or the page hidden is kept too, and is said again at the next opening of the
// window, unless a press comes first. A page seen again with the window still open
// says nothing, and the next press drops what is kept.
function saying({state, text, atMs}) {
  const news = joinedText([state.unheardText, text])
  const isStanding = state.isAway && text === NO_TEXT
  const isSilent = isStanding || news === NO_TEXT

  if (isSilent) {
    return unchanged(state)
  }

  if (state.isAway) {
    return {state: {...state, unheardText: news}, effects: [{kind: ViewEffectKind.announce, text: news}]}
  }

  const {said} = state
  let whole = news

  if (atMs - said.atMs < SAID_TOGETHER_MS) {
    whole = joinedText([said.text, news])
  }

  return {state: {...state, unheardText: NO_TEXT, said: {text: whole, atMs}}, effects: [{kind: ViewEffectKind.announce, text: whole}]}
}

function onReopened({state, atMs}) {
  if (state.screen.kind === ScreenKind.failed) {
    return started({number: state.nextNumber, atMs})
  }

  // The click that opened the window can be the first of two.
  const opened = {...state, isAway: false, isRunQuestioned: false, said: NOTHING_SAID, guardedAtMs: atMs}
  const step = asked({state: opened, action: {kind: BlackjackActionKind.reopen}})
  return {state: step.state, effects: [HUSH_EFFECT, ...step.effects, FOCUS_EFFECT]}
}

function onPaused({state, atMs}) {
  const {said, isRunQuestioned} = state
  const left = {...state, isAway: true, isRunQuestioned: false, said: NOTHING_SAID}

  if (isRunQuestioned) {
    return {state: left, effects: [HUSH_EFFECT]}
  }

  // Words said as the window closes are cut short.
  if (atMs - said.atMs < SAID_TOGETHER_MS) {
    return unchanged({...left, unheardText: joinedText([state.unheardText, said.text])})
  }

  return unchanged(left)
}

// The message of a failure says what a new session finds in storage.
function failureMessageOf({screen, saving}) {
  if (screen.kind !== ScreenKind.table) {
    return START_FAILURE
  }

  switch (saving) {
    case SavingKind.failed:
      return {headline: STOP_HEADLINE, caption: "This run could not be saved. Try again to start a new one."}
    case SavingKind.behind:
      return {headline: STOP_HEADLINE, caption: "Try again to go on with the run from your other window."}
    case SavingKind.stored:
      return {headline: STOP_HEADLINE, caption: "Try again to go on from your last saved action."}
    case SavingKind.none:
      if (isDealt(screen.table)) {
        return {headline: STOP_HEADLINE, caption: "Try again to go on from your last saved action."}
      }

      return {headline: STOP_HEADLINE, caption: "Try again to start your run."}
    default:
      return unreachable(saving, "blackjack view: a write of unknown outcome")
  }
}

function onFailed({state, atMs}) {
  if (state.screen.kind === ScreenKind.failed) {
    return unchanged(state)
  }

  const message = failureMessageOf(state)
  const failed = {...state, screen: {kind: ScreenKind.failed, message}, isRunQuestioned: false, isTaken: false, saving: SavingKind.none, guardedAtMs: atMs, focus: RETRY_FOCUS}
  const step = saying({state: failed, text: `${message.headline}. ${message.caption}`, atMs})
  return {state: step.state, effects: [...step.effects, FOCUS_EFFECT]}
}

function onWrote({state, outcome}) {
  if (state.screen.kind === ScreenKind.failed) {
    return unchanged(state)
  }

  switch (outcome) {
    case RunWriteKind.stored:
      return unchanged({...state, saving: outcome, isUnsavedSaid: false})
    case RunWriteKind.failed:
      return unchanged({...state, saving: outcome})
    case RunWriteKind.behind: {
      const {nextNumber: drawnNumberMin} = state
      const behind = {...state, saving: outcome, isUnsavedSaid: false, drawnNumberMin}
      return asked({state: behind, action: {kind: BlackjackActionKind.takeStored}})
    }
    default:
      return unreachable(outcome, "blackjack view: a write of unknown outcome")
  }
}

function onReceived({state, table, atMs}) {
  if (state.screen.kind === ScreenKind.failed) {
    return unchanged(state)
  }

  const {number} = table.reply
  assertCondition(number === state.answeredNumber + 1, `blackjack view: the answer ${String(number)} follows ${state.answeredNumber}`)
  const answered = {...state, answeredNumber: number}

  if (number < state.drawnNumberMin) {
    return unchanged(answered)
  }

  return onDrawn({state: answered, table, atMs})
}

function onDrawn({state, table, atMs}) {
  const {screen} = state
  const isTakenNow = table.reply.kind === BlackjackReplyKind.playedElsewhere
  const isKept = screen.kind === ScreenKind.table && isSameTable({table: screen.table, other: table})
  const isNews = isTakenNow || !isKept
  let next = {...state, focus: focusOn({focus: state.focus, table}), isRunQuestioned: false}

  if (isKept) {
    next.screen = {...screen, table}
  } else {
    next.screen = {kind: ScreenKind.table, table, bet: betOn(table)}
  }

  if (isNews) {
    next = {...next, isTaken: isTakenNow, guardedAtMs: atMs}
  }

  // A run that is taken is the one that storage holds.
  if (isTakenNow) {
    next = {...next, saving: SavingKind.stored, isUnsavedSaid: false}
  }

  const texts = [drawnText({screen, table, isKept})]
  const isUnsavedNews = next.saving === SavingKind.failed && !next.isUnsavedSaid

  if (isUnsavedNews) {
    texts.push(UNSAVED_TEXT)
    next = {...next, isUnsavedSaid: true}
  }

  const step = saying({state: next, text: joinedText(texts), atMs})

  if (isSameTarget({target: state.focus, other: next.focus})) {
    return step
  }

  return {state: step.state, effects: [...step.effects, FOCUS_EFFECT]}
}

// What is said of `table`, drawn over `screen`. A hand that is found as the game
// opens is told whole.
function drawnText({screen, table, isKept}) {
  const {reply} = table

  switch (reply.kind) {
    case BlackjackReplyKind.playedElsewhere:
      return takenText(table)
    case BlackjackReplyKind.refused:
      return refusalText(reply.reason)
    case BlackjackReplyKind.accepted:
      if (isKept) {
        return NO_TEXT
      }

      if (screen.kind === ScreenKind.table) {
        return changeText({before: screen.table, after: table})
      }

      if (isDealt(table)) {
        return tableText(table)
      }

      return NO_TEXT
    default:
      return unreachable(reply.kind, "blackjack view: a reply of unknown kind")
  }
}

function isOfferedBet({isOffered}) {
  return isOffered
}

// The bet that is picked as `table` comes: the last hand's, or the lowest in a new
// run, and the highest offered where the chips no longer cover that.
function betOn({kind, bets, handBet}) {
  if (handBet === null) {
    return bets[0].bet
  }

  const offered = bets.filter(isOfferedBet)
  const isUncovered = kind === BlackjackStateKind.betting && !offered.some(({bet}) => bet === handBet)

  if (!isUncovered) {
    return handBet
  }

  const highest = offered[offered.length - 1]
  assertCondition(highest !== undefined, "blackjack view: a table that waits for a deal offers a bet")
  return highest.bet
}

function isSameTarget({target, other}) {
  const isSameKind = target.kind === other.kind
  const isSameButton = target.bet === other.bet && target.move === other.move
  return isSameKind && isSameButton
}

// Whether `table` offers the button that `focus` names.
function isOfferedBy({focus, table}) {
  switch (focus.kind) {
    case FocusKind.cover:
    case FocusKind.retry:
      return false
    case FocusKind.deal:
      return table.kind === BlackjackStateKind.betting
    case FocusKind.bet:
      return table.bets.some(({bet, isOffered}) => isOffered && bet === focus.bet)
    case FocusKind.move:
      return table.moves.includes(focus.move)
    case FocusKind.newRun:
      return isDealt(table)
    default:
      return unreachable(focus.kind, "blackjack view: a button of unknown kind")
  }
}

// The button that has focus over `table`: the one that had it while it is offered,
// and otherwise the one that goes on with the run.
function focusOn({focus, table}) {
  if (isOfferedBy({focus, table})) {
    return focus
  }

  switch (table.kind) {
    case BlackjackStateKind.betting:
      return DEAL_FOCUS
    case BlackjackStateKind.playing:
      return HIT_FOCUS
    case BlackjackStateKind.over:
      return NEW_RUN_FOCUS
    default:
      return unreachable(table.kind, "blackjack view: a table in an unknown phase")
  }
}

function isGuarded({state, atMs}) {
  return atMs - state.guardedAtMs < PRESS_GUARD_MS
}

// The table a press made `atMs` acts on, as a list of one, or of none where no
// press is heard.
function tablesHeard({state, atMs}) {
  const {screen, answeredNumber, nextNumber} = state
  const isAnswered = answeredNumber === nextNumber - 1
  const isSettled = isAnswered && !isGuarded({state, atMs})
  const isHeard = isSettled && screen.kind === ScreenKind.table

  if (isHeard) {
    return [screen.table]
  }

  return []
}

// `state` after a press of the button `focus`, whose rider is here and has heard
// what there was to hear.
function pressed({state, focus}) {
  return {...state, focus, isAway: false, isRunQuestioned: false, isTaken: false, unheardText: NO_TEXT, said: NOTHING_SAID}
}

// The live region is emptied first, since a second answer in the same words is
// news too.
function sent({state, focus, action}) {
  const step = asked({state: pressed({state, focus}), action})
  return {state: step.state, effects: [HUSH_EFFECT, ...step.effects]}
}

function onBet({state, bet, atMs}) {
  const focus = {kind: FocusKind.bet, bet}
  const {screen, isRunQuestioned} = state
  const tables = tablesHeard({state, atMs})
  const isTakenOn = tables.some((table) => isOfferedBy({focus, table}))

  if (!isTakenOn) {
    return unchanged(state)
  }

  const next = {...pressed({state, focus}), screen: {...screen, bet}}

  if (isRunQuestioned) {
    return {state: next, effects: [HUSH_EFFECT]}
  }

  // Nothing is said of a bet, so the words before it can still be read out.
  return unchanged({...next, said: state.said})
}

function onDeal({state, atMs}) {
  const focus = DEAL_FOCUS

  for (const table of tablesHeard({state, atMs})) {
    if (isOfferedBy({focus, table})) {
      return sent({state, focus, action: {kind: BlackjackActionKind.deal, bet: state.screen.bet}})
    }
  }

  return unchanged(state)
}

function onMove({state, move, atMs}) {
  const focus = {kind: FocusKind.move, move}

  for (const table of tablesHeard({state, atMs})) {
    if (isOfferedBy({focus, table})) {
      return sent({state, focus, action: {kind: BlackjackActionKind.play, move}})
    }
  }

  return unchanged(state)
}

// A run that is not over is ended by a second press, over the question.
function onNewRun({state, atMs}) {
  const focus = NEW_RUN_FOCUS

  for (const table of tablesHeard({state, atMs})) {
    if (!isOfferedBy({focus, table})) {
      return unchanged(state)
    }

    const isAgreed = state.isRunQuestioned || table.kind === BlackjackStateKind.over

    if (isAgreed) {
      return sent({state, focus, action: {kind: BlackjackActionKind.newRun}})
    }

    const questioned = {...pressed({state, focus}), isRunQuestioned: true, guardedAtMs: atMs}
    return saying({state: questioned, text: QUESTION_TEXT, atMs})
  }

  return unchanged(state)
}

function onRetry({state, atMs}) {
  const isHeard = state.screen.kind === ScreenKind.failed && !isGuarded({state, atMs})

  if (isHeard) {
    return started({number: state.nextNumber, atMs})
  }

  return unchanged(state)
}
