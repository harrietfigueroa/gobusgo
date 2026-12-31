// The window the games open in, as the hook of the list of games: a press
// of a game's row opens the modal dialog on that game, and its close button
// or Escape closes it and gives focus back to the row. This module decides
// nothing of what an event does: it asks for the next state and applies the
// effects to the page.
//
// The high scores are one more session of the window, with no row in the list. Their
// events go to the server through this hook while it is mounted, and it shows their
// button and the line about the scores that wait for their initials under the list.
//
// After an offline start LiveView mounts another instance of the hook on
// the same list, which takes over the window's state and its live sessions,
// so a game in play goes on.

import {ConnectionKind} from "./connection_rules.js"
import {CONNECTION_CHANGE_EVENT_NAME, connectionState} from "./connection_state"
import {SessionKind, createGameSessions} from "./game_sessions"
import {isOutOfReach, writeText} from "./game_view_parts.js"
import {EffectKind, WindowEventKind, WindowKind, closedWindow, isOpenOn, isReloadShown, isRowShown, transition} from "./game_window_state"
import {games} from "./games"
import {HIGH_SCORES_NAME, OPEN_EVENT_NAME, highScores, openHighScores} from "./high_scores_session.js"
import {LinkKind} from "./high_scores_state.js"
import {HEADING_TEXT, offerText} from "./high_scores_text.js"
import {highScoresSession} from "./high_scores_view.js"
import {HandoffKind, NO_HANDOFF, takeHandoffState} from "./hook_handoff"
import {writeMessage} from "./message"
import {pageEvents} from "./page_events"
import {StorageKey} from "./stored_settings.js"
import {unreachable} from "#core/assert.js"

const WINDOW_ID = "game-window"
const CLOSE_BUTTON_ID = "game-window-close"
const SESSIONS_ID = "game-window-sessions"
const RELOAD_LINE_ID = "games-reload"
const ROW_ID_PREFIX = "game-row-"
const OPEN_BUTTON_ID_PREFIX = "game-open-"
const SESSION_ID_PREFIX = "game-session-"
const OPEN_BUTTON_SELECTOR = "button[data-game]"
const TITLE_SELECTOR = "[data-game-title]"
const FAILURE_CLASS_NAME = "game-window-failure"
const SCORES_BUTTON_ID = "high-scores-open"
const OFFER_ID = "high-scores-offer"
const OFFER_TEXT_ID = "high-scores-offer-text"
const OFFER_BUTTON_ID = "high-scores-offer-open"
const SCORES_BUTTONS_SELECTOR = `#${SCORES_BUTTON_ID}, #${OFFER_BUTTON_ID}`
const NO_ID = ""
const RETRY_CAPTION = "Close it and open it again to retry."
const SERVED_ATTRIBUTE_NAME = "data-high-scores"
const ANSWER_EVENT_NAME = "high-scores:answer"

// The words of the window around a game, and around the high scores.
const GAME_WORDS = Object.freeze({closeText: "Close the game", failureHeadline: "This game did not start"})
const HIGH_SCORES_WORDS = Object.freeze({closeText: "Close high scores", failureHeadline: "High scores did not open"})

const sessions = Object.freeze([...games, highScoresSession])
const gameNames = Array.from(games, nameOf)
const sessionNames = Array.from(sessions, nameOf)

function nameOf(game) {
  return game.name
}

function wordsOf(name) {
  if (name === HIGH_SCORES_NAME) {
    return HIGH_SCORES_WORDS
  }

  return GAME_WORDS
}

function titleOf(name) {
  if (name === HIGH_SCORES_NAME) {
    return HEADING_TEXT
  }

  return document.getElementById(OPEN_BUTTON_ID_PREFIX + name).querySelector(TITLE_SELECTOR).textContent
}

// What the page can ask of the server behind `list`, the list of games. One of a
// release before the high scores knows none of their events.
function linkOf(list) {
  if (connectionState().kind !== ConnectionKind.live) {
    return LinkKind.offline
  }

  if (list.hasAttribute(SERVED_ATTRIBUTE_NAME)) {
    return LinkKind.live
  }

  return LinkKind.unserved
}

// A window that clears all of storage names no key.
function isHighScoresChange({key}) {
  return key === StorageKey.highScores || key === null
}

function followScores() {
  highScores.follow()
}

function followStorage(event) {
  if (isHighScoresChange(event)) {
    followScores()
  }
}

function openScores({detail}) {
  highScores.open(detail)
}

function reportFailure({name, call, message, stack}) {
  console.error("Game call failed", {game: name, call, err: {message, stack}})
}

function isPageVisible() {
  return document.visibilityState === "visible"
}

export const GameWindow = {
  mounted() {
    this.dialog = document.getElementById(WINDOW_ID)
    this.closeButton = document.getElementById(CLOSE_BUTTON_ID)
    this.sessionsElement = document.getElementById(SESSIONS_ID)
    this.isHandedOver = false
    // The element with focus when a patch began, or null.
    this.focused = null
    // The button the window was opened by.
    this.openerId = NO_ID
    // Another instance can mount on the same elements after this one is
    // destroyed, so every listener ends with its instance.
    this.listening = new AbortController()
    const {signal} = this.listening
    this.el.addEventListener("click", (event) => { this.rowCallback(event) }, {signal})
    // What stands under the list can be rendered anew while this instance is mounted,
    // and the panel around both stays.
    this.el.parentElement.addEventListener("click", (event) => { this.scoresCallback(event) }, {signal})
    this.closeButton.addEventListener("click", () => { this.closeCallback() }, {signal})
    // Escape closes the dialog itself, which this event follows.
    this.dialog.addEventListener("close", () => { this.followClose() }, {signal})
    document.addEventListener("visibilitychange", () => { this.followPage() }, {signal})

    // A window that is taken over can pause at once, on a page that is hidden, which
    // asks this instance what it shows.
    this.hostHighScores(signal)
    const handoff = takeHandoffState(this.el.id)

    if (handoff.kind === HandoffKind.found) {
      this.takeOver(handoff.state)
    } else {
      this.state = closedWindow({isPageVisible: isPageVisible()})
      this.sessions = createGameSessions({games: sessions, reportFailure})
    }

    this.settleRows()
  },

  // Makes this instance the one the high scores reach the server and the window by,
  // and brings them what changes around them until `signal` aborts.
  hostHighScores(signal) {
    this.events = pageEvents(this)
    this.events.handle(ANSWER_EVENT_NAME, highScores.takeAnswer)
    this.host = {
      readLink: () => linkOf(this.el),
      isServed: () => this.el.hasAttribute(SERVED_ATTRIBUTE_NAME),
      push: this.events.push,
      showScores: () => { this.showSession({name: HIGH_SCORES_NAME, openerId: document.activeElement.id}) },
      showGame: (name) => { this.showSession({name, openerId: OPEN_BUTTON_ID_PREFIX + name}) },
      isScoresShown: () => isOpenOn({state: this.state, name: HIGH_SCORES_NAME}),
      offer: (lists) => { this.offerScores(lists) }
    }
    window.addEventListener(OPEN_EVENT_NAME, openScores, {signal})
    window.addEventListener(CONNECTION_CHANGE_EVENT_NAME, followScores, {signal})
    window.addEventListener("storage", followStorage, {signal})
    highScores.attach(this.host)
  },

  beforeUpdate() {
    this.focused = document.activeElement
  },

  // A patch can add a row, as a page left open across a release gets one,
  // and can move the dialog.
  updated() {
    const {focused} = this
    this.focused = null
    this.settleRows()
    this.repairWindow(focused)
    // The patch of a join can bring a server of another release.
    highScores.follow()
  },

  // Goes on with the window and the sessions of the instance before this
  // one.
  takeOver({windowState, sessions, focused, openerId}) {
    this.state = windowState
    this.sessions = sessions
    this.openerId = openerId
    this.repairWindow(focused)
    this.followPage()
  },

  // A dialog that was moved in the page is still marked open and is no
  // longer modal. Showing it again takes focus, which goes back to
  // `focused`, the element that had it.
  repairWindow(focused) {
    const isLeftOpen = this.dialog.open && !this.dialog.matches(":modal")

    if (!isLeftOpen) {
      return
    }

    this.dialog.removeAttribute("open")
    this.dialog.showModal()

    if (this.dialog.contains(focused)) {
      focused.focus()
    }
  },

  // The window's state, its live sessions, the element with focus, and the
  // button the window was opened by, for the instance LiveView mounts on the
  // same list.
  handoffState() {
    this.followClose()

    if (this.state.sessionNames.length === 0) {
      return NO_HANDOFF
    }

    this.isHandedOver = true
    return {kind: HandoffKind.found, state: {windowState: this.state, sessions: this.sessions, focused: document.activeElement, openerId: this.openerId}}
  },

  // Shows the rows of the games this script holds, or the line that asks
  // for a reload where it holds none of them.
  settleRows() {
    const rowNames = []

    for (const button of this.el.querySelectorAll(OPEN_BUTTON_SELECTOR)) {
      const {game: name} = button.dataset
      rowNames.push(name)
      const isShown = isRowShown({name, gameNames})
      document.getElementById(ROW_ID_PREFIX + name).hidden = !isShown
    }

    const line = document.getElementById(RELOAD_LINE_ID)

    // A patch from a release with no such line removes it.
    if (line !== null) {
      line.hidden = !isReloadShown({rowNames, gameNames})
    }
  },

  // Shows the High scores button where the server knows their events, and the line
  // about the scores of `lists`. A server of an older release renders neither. Focus
  // goes nowhere but from the line's own button, which can go under a rider's hands,
  // to the one beside it.
  offerScores(lists) {
    const scoresButton = document.getElementById(SCORES_BUTTON_ID)

    if (scoresButton === null) {
      return
    }

    const offer = document.getElementById(OFFER_ID)
    const hadFocus = offer.contains(document.activeElement)
    this.offeredLists = lists
    scoresButton.hidden = !this.el.hasAttribute(SERVED_ATTRIBUTE_NAME)
    offer.hidden = lists.length === 0
    const isFocusLost = hadFocus && offer.hidden

    if (lists.length > 0) {
      writeText({target: document.getElementById(OFFER_TEXT_ID), text: offerText(lists.length)})
    }

    if (isFocusLost) {
      scoresButton.focus()
    }
  },

  // Opens the high scores at the list shown last or, from the line, at the first one
  // it is about, so that its button leads from one to the next.
  scoresCallback(event) {
    const button = event.target.closest(SCORES_BUTTONS_SELECTOR)

    if (button === null) {
      return
    }

    let list = null

    if (button.id === OFFER_BUTTON_ID) {
      [list] = this.offeredLists
    }

    // Safari leaves focus off a button a pointer presses, and it comes back to the
    // one that has it.
    button.focus()
    openHighScores({list, isFromGame: false})
  },

  rowCallback(event) {
    const button = event.target.closest(OPEN_BUTTON_SELECTOR)

    if (button === null) {
      return
    }

    this.showSession({name: button.dataset.game, openerId: button.id})
  },

  showSession({name, openerId}) {
    this.followClose()

    if (this.state.kind === WindowKind.closed) {
      this.openerId = openerId
    }

    this.apply({kind: WindowEventKind.open, name})
  },

  closeCallback() {
    this.dialog.close()
    this.followClose()
  },

  // Brings the state to a dialog that has closed. The dialog's close event
  // comes after the close, by when the window can be open again, so what
  // counts is whether the dialog is open now.
  followClose() {
    const isClosed = this.state.kind === WindowKind.closed
    const isSettled = isClosed || this.dialog.open

    if (isSettled) {
      return
    }

    this.apply({kind: WindowEventKind.close})
    this.returnFocus()
  },

  // Gives focus back to the button the window was opened by, or to the High scores
  // button where that one is gone, as the line about a score that was sent is.
  returnFocus() {
    for (const id of [this.openerId, SCORES_BUTTON_ID]) {
      const target = document.getElementById(id)
      const isInReach = target !== null && !isOutOfReach(target)

      if (isInReach) {
        target.focus()
        return
      }
    }
  },

  followPage() {
    if (isPageVisible()) {
      this.apply({kind: WindowEventKind.pageVisible})
    } else {
      this.apply({kind: WindowEventKind.pageHidden})
    }
  },

  apply(event) {
    const {state, effects} = transition({state: this.state, event, gameNames: sessionNames})
    this.state = state

    for (const effect of effects) {
      this.applyEffect(effect)
    }
  },

  applyEffect(effect) {
    switch (effect.kind) {
      case EffectKind.show:
        this.dialog.showModal()
        break
      case EffectKind.start:
        this.startGame(effect.name)
        break
      case EffectKind.resume:
        this.resumeGame(effect.name)
        break
      case EffectKind.pause:
        this.sessions.pause(effect.name)
        break
      default:
        unreachable(effect.kind, "game window: an effect of unknown kind")
    }
  },

  startGame(name) {
    const container = document.createElement("div")
    container.id = SESSION_ID_PREFIX + name
    this.sessionsElement.append(container)
    this.present(name)
    const kind = this.sessions.start({name, container})
    this.followStart({name, kind})
  },

  resumeGame(name) {
    this.present(name)
    const kind = this.sessions.resume(name)
    this.followStart({name, kind})
  },

  // Names the window for the game `name` and shows its session's element
  // alone, before the game's code runs, since a hidden element takes no
  // focus.
  present(name) {
    this.dialog.setAttribute("aria-label", titleOf(name))
    this.closeButton.setAttribute("aria-label", wordsOf(name).closeText)

    for (const container of this.sessionsElement.children) {
      container.hidden = container.id !== SESSION_ID_PREFIX + name
    }
  },

  // A game that did not start leaves a message in place of what it drew,
  // and focus on the close button.
  followStart({name, kind}) {
    if (kind === SessionKind.started) {
      return
    }

    const failure = document.createElement("p")
    failure.className = FAILURE_CLASS_NAME
    failure.setAttribute("role", "alert")
    writeMessage({element: failure, message: {headline: wordsOf(name).failureHeadline, caption: RETRY_CAPTION}})
    document.getElementById(SESSION_ID_PREFIX + name).replaceChildren(failure)
    this.closeButton.focus()
  },

  destroyed() {
    this.listening.abort()
    this.events.release()

    if (this.isHandedOver) {
      queueMicrotask(() => { this.endUntaken() })
    } else {
      this.endSessions()
    }

    highScores.detach(this.host)
  },

  // LiveView mounts the next instance in the same run of the event loop, so
  // a state still kept once that run ends has no one to take it: the page
  // it was handed to offers no game.
  endUntaken() {
    const handoff = takeHandoffState(this.el.id)

    if (handoff.kind === HandoffKind.found) {
      this.endSessions()
    }
  },

  endSessions() {
    this.sessions.destroyAll()
    this.sessionsElement.replaceChildren()
    this.dialog.close()
  }
}
