// The window the games open in, as the hook of the list of games: a press
// of a game's row opens the modal dialog on that game, and its close button
// or Escape closes it and gives focus back to the row. This module decides
// nothing of what an event does: it asks for the next state and applies the
// effects to the page.
//
// After an offline start LiveView mounts another instance of the hook on
// the same list, which takes over the window's state and its live sessions,
// so a game in play goes on.

import {SessionKind, createGameSessions} from "./game_sessions"
import {EffectKind, WindowEventKind, WindowKind, closedWindow, isReloadShown, isRowShown, transition} from "./game_window_state"
import {games} from "./games"
import {HandoffKind, NO_HANDOFF, takeHandoffState} from "./hook_handoff"
import {writeMessage} from "./message"
import {unreachable} from "#core/assert.js"

const WINDOW_ID = "game-window"
const CLOSE_BUTTON_ID = "game-window-close"
const SESSIONS_ID = "game-window-sessions"
const RELOAD_LINE_ID = "games-reload"
const ROW_ID_PREFIX = "game-row-"
const OPEN_BUTTON_ID_PREFIX = "game-open-"
const STATUS_ID_PREFIX = "game-status-"
const SESSION_ID_PREFIX = "game-session-"
const OPEN_BUTTON_SELECTOR = "button[data-game]"
const TITLE_SELECTOR = "[data-game-title]"
const FAILURE_CLASS_NAME = "game-window-failure"
const FAILURE_MESSAGE = Object.freeze({headline: "This game did not start", caption: "Close it and open it again to retry."})

const gameNames = Array.from(games, nameOf)

function nameOf(game) {
  return game.name
}

function reportFailure({name, call, message, stack}) {
  console.error("Game call failed", {game: name, call, err: {message, stack}})
}

function isPageVisible() {
  return document.visibilityState === "visible"
}

// A patch can have removed the row of a game that has a session.
function writeStatus({name, text}) {
  const line = document.getElementById(STATUS_ID_PREFIX + name)

  if (line !== null) {
    line.textContent = text
  }
}

export const GameWindow = {
  mounted() {
    this.dialog = document.getElementById(WINDOW_ID)
    this.closeButton = document.getElementById(CLOSE_BUTTON_ID)
    this.sessionsElement = document.getElementById(SESSIONS_ID)
    this.isHandedOver = false
    // The element with focus when a patch began, or null.
    this.focused = null
    // Another instance can mount on the same elements after this one is
    // destroyed, so every listener ends with its instance.
    this.listening = new AbortController()
    const {signal} = this.listening
    this.el.addEventListener("click", (event) => { this.rowCallback(event) }, {signal})
    this.closeButton.addEventListener("click", () => { this.closeCallback() }, {signal})
    // Escape closes the dialog itself, which this event follows.
    this.dialog.addEventListener("close", () => { this.followClose() }, {signal})
    document.addEventListener("visibilitychange", () => { this.followPage() }, {signal})

    const handoff = takeHandoffState(this.el.id)

    if (handoff.kind === HandoffKind.found) {
      this.takeOver(handoff.state)
    } else {
      this.state = closedWindow({isPageVisible: isPageVisible()})
      this.sessions = createGameSessions({games, reportFailure, writeStatus})
    }

    this.settleRows()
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
  },

  // Goes on with the window and the sessions of the instance before this
  // one.
  takeOver({windowState, sessions, focused}) {
    this.state = windowState
    this.sessions = sessions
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

  // The window's state, its live sessions, and the element with focus, for
  // the instance LiveView mounts on the same list.
  handoffState() {
    this.followClose()

    if (this.state.sessionNames.length === 0) {
      return NO_HANDOFF
    }

    this.isHandedOver = true
    return {kind: HandoffKind.found, state: {windowState: this.state, sessions: this.sessions, focused: document.activeElement}}
  },

  // Shows the rows of the games this script holds, each with its status,
  // or the line that asks for a reload where it holds none of them.
  settleRows() {
    const rowNames = []

    for (const button of this.el.querySelectorAll(OPEN_BUTTON_SELECTOR)) {
      const {game: name} = button.dataset
      rowNames.push(name)
      const isShown = isRowShown({name, gameNames})
      document.getElementById(ROW_ID_PREFIX + name).hidden = !isShown

      if (isShown) {
        this.refreshStatus(name)
      }
    }

    const line = document.getElementById(RELOAD_LINE_ID)

    // A patch from a release with no such line removes it.
    if (line !== null) {
      line.hidden = !isReloadShown({rowNames, gameNames})
    }
  },

  rowCallback(event) {
    const button = event.target.closest(OPEN_BUTTON_SELECTOR)

    if (button === null) {
      return
    }

    this.followClose()
    this.apply({kind: WindowEventKind.open, name: button.dataset.game})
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

    const {name} = this.state
    this.apply({kind: WindowEventKind.close})
    const button = document.getElementById(OPEN_BUTTON_ID_PREFIX + name)

    if (button !== null) {
      button.focus()
    }
  },

  // A status can name the day, which can have changed while the page was
  // hidden.
  followPage() {
    if (isPageVisible()) {
      this.apply({kind: WindowEventKind.pageVisible})
      this.settleRows()
    } else {
      this.apply({kind: WindowEventKind.pageHidden})
    }
  },

  apply(event) {
    const {state, effects} = transition({state: this.state, event, gameNames})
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
      case EffectKind.status:
        this.refreshStatus(effect.name)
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
    const title = document.getElementById(OPEN_BUTTON_ID_PREFIX + name).querySelector(TITLE_SELECTOR)
    this.dialog.setAttribute("aria-label", title.textContent)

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
    writeMessage({element: failure, message: FAILURE_MESSAGE})
    document.getElementById(SESSION_ID_PREFIX + name).replaceChildren(failure)
    this.closeButton.focus()
  },

  refreshStatus(name) {
    const text = this.sessions.statusOf(name)
    writeStatus({name, text})
  },

  destroyed() {
    this.listening.abort()

    if (this.isHandedOver) {
      queueMicrotask(() => { this.endUntaken() })
    } else {
      this.endSessions()
    }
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
