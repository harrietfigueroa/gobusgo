// The rules of the window the games open in. Everything here is pure: the
// window's state, the event, and the names of the registered games are
// given as values, so what the window does next is a function of them alone.
//
// A game has at most one session, which starts at its first open and is
// kept while the window is closed or shows another game, so a later open
// resumes it. Only an open starts or resumes a game: a page that becomes
// visible again leaves its game paused, since a rider coming back to a
// running game loses it. A game can resume itself from its own control, so
// a pause is asked for whether or not one was asked for before.

import {assertCondition, unreachable} from "#core/assert.js"

/** The window is closed, or open on one game. */
export const WindowKind = Object.freeze({closed: "closed", open: "open"})

/** What reaches the window: an open of a game, its close, or the page hidden or visible again. */
export const WindowEventKind = Object.freeze({open: "open", close: "close", pageHidden: "pageHidden", pageVisible: "pageVisible"})

/**
 * What an event asks for: show the window; start, resume, or pause the
 * session of the game named; or read that game's status for its row.
 */
export const EffectKind = Object.freeze({show: "show", start: "start", resume: "resume", pause: "pause", status: "status"})

const NO_EFFECTS = Object.freeze([])
const NO_NAMES = Object.freeze([])
const SHOW_EFFECT = Object.freeze({kind: EffectKind.show})
const windowKinds = Object.values(WindowKind)

/** The window before any open, on a page that is visible or hidden. */
export function closedWindow({isPageVisible}) {
  return closedState({isPageVisible, sessionNames: NO_NAMES})
}

/** Whether the row of the game `name` is shown: a row of a game that is not registered has nothing to open. */
export function isRowShown({name, gameNames}) {
  return gameNames.includes(name)
}

/** Whether every row, of the games `rowNames`, is hidden, so the page needs a reload to play any. */
export function isReloadShown({rowNames, gameNames}) {
  for (const name of rowNames) {
    if (isRowShown({name, gameNames})) {
      return false
    }
  }

  return true
}

/**
 * The state after `event`, and the effects it asks for, to be applied in
 * order. `gameNames` names every registered game, and an open names one of
 * them. The state's `sessionNames` are the games that have a session.
 */
export function transition({state, event, gameNames}) {
  assertState({state, gameNames})

  switch (event.kind) {
    case WindowEventKind.open:
      assertCondition(gameNames.includes(event.name), `game window: an open of the game ${String(event.name)}, which is not registered`)
      return onOpen({state, name: event.name})
    case WindowEventKind.close:
      return onClose(state)
    case WindowEventKind.pageHidden:
      return onPageHidden(state)
    case WindowEventKind.pageVisible:
      return {state: {...state, isPageVisible: true}, effects: NO_EFFECTS}
    default:
      return unreachable(event.kind, "game window: an event of unknown kind")
  }
}

function assertState({state, gameNames}) {
  const {kind, isPageVisible, sessionNames} = state
  assertCondition(windowKinds.includes(kind), `game window: a state of kind ${String(kind)}`)
  assertCondition(typeof isPageVisible === "boolean", `game window: a page visible of ${String(isPageVisible)}`)
  assertCondition(sessionNames.length <= gameNames.length, `game window: ${sessionNames.length} sessions of ${gameNames.length} games`)

  for (const name of sessionNames) {
    assertCondition(gameNames.includes(name), `game window: a session of the game ${String(name)}, which is not registered`)
  }

  if (kind === WindowKind.open) {
    assertCondition(sessionNames.includes(state.name), `game window: open on the game ${String(state.name)}, which has no session`)
  }
}

function closedState({isPageVisible, sessionNames}) {
  return {kind: WindowKind.closed, isPageVisible, sessionNames}
}

// A game's status can change until it is paused, so the pause comes first.
function leaveEffects(name) {
  return [{kind: EffectKind.pause, name}, {kind: EffectKind.status, name}]
}

// An element of a closed window takes no focus, so the window is shown
// before the game starts or resumes and moves focus into itself.
function onOpen({state, name}) {
  const isOpen = state.kind === WindowKind.open
  const isShown = isOpen && state.name === name

  if (isShown) {
    return {state, effects: NO_EFFECTS}
  }

  let effects = [SHOW_EFFECT]

  if (isOpen) {
    effects = leaveEffects(state.name)
  }

  let {sessionNames} = state

  if (sessionNames.includes(name)) {
    effects.push({kind: EffectKind.resume, name})
  } else {
    effects.push({kind: EffectKind.start, name})
    sessionNames = [...sessionNames, name]
  }

  if (!state.isPageVisible) {
    effects.push({kind: EffectKind.pause, name})
  }

  return {state: {kind: WindowKind.open, name, isPageVisible: state.isPageVisible, sessionNames}, effects}
}

function onClose(state) {
  if (state.kind === WindowKind.closed) {
    return {state, effects: NO_EFFECTS}
  }

  const {name, isPageVisible, sessionNames} = state
  return {state: closedState({isPageVisible, sessionNames}), effects: leaveEffects(name)}
}

function onPageHidden(state) {
  const hidden = {...state, isPageVisible: false}

  if (state.kind === WindowKind.closed) {
    return {state: hidden, effects: NO_EFFECTS}
  }

  return {state: hidden, effects: [{kind: EffectKind.pause, name: state.name}]}
}
