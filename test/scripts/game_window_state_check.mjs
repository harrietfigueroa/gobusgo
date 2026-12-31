// Checks the rules of the game window against cases written out by hand:
// the state and the ordered effects of each event in each state, a run of
// events a rider makes from the first open on, which rows are shown, and
// when a reload is asked for, and the states and events the rules refuse.
// Run it with `node test/scripts/game_window_state_check.mjs`; it exits
// non-zero on the first case that differs.

import {deepStrictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {EffectKind, WindowEventKind, WindowKind, closedWindow, isOpenOn, isReloadShown, isRowShown, transition} from "../../assets/js/game_window_state.js"

const CHESS = "chess"
const CHECKERS = "checkers"
const UNKNOWN = "backgammon"
const gameNames = Object.freeze([CHESS, CHECKERS])

const show = {kind: EffectKind.show}
const startChess = {kind: EffectKind.start, name: CHESS}
const startCheckers = {kind: EffectKind.start, name: CHECKERS}
const resumeChess = {kind: EffectKind.resume, name: CHESS}
const resumeCheckers = {kind: EffectKind.resume, name: CHECKERS}
const pauseChess = {kind: EffectKind.pause, name: CHESS}
const pauseCheckers = {kind: EffectKind.pause, name: CHECKERS}

const openChess = {kind: WindowEventKind.open, name: CHESS}
const openCheckers = {kind: WindowEventKind.open, name: CHECKERS}
const close = {kind: WindowEventKind.close}
const pageHidden = {kind: WindowEventKind.pageHidden}
const pageVisible = {kind: WindowEventKind.pageVisible}

function closed({isPageVisible, sessionNames}) {
  return {kind: WindowKind.closed, isPageVisible, sessionNames}
}

function opened({name, isPageVisible, sessionNames}) {
  return {kind: WindowKind.open, name, isPageVisible, sessionNames}
}

const closedNew = closed({isPageVisible: true, sessionNames: []})
const closedNewHidden = closed({isPageVisible: false, sessionNames: []})
const closedPlayed = closed({isPageVisible: true, sessionNames: [CHESS]})
const closedPlayedHidden = closed({isPageVisible: false, sessionNames: [CHESS]})
const chessOpen = opened({name: CHESS, isPageVisible: true, sessionNames: [CHESS]})
const chessOpenHidden = opened({name: CHESS, isPageVisible: false, sessionNames: [CHESS]})
const chessOpenOfBoth = opened({name: CHESS, isPageVisible: true, sessionNames: [CHESS, CHECKERS]})
const checkersOpenOfBoth = opened({name: CHECKERS, isPageVisible: true, sessionNames: [CHESS, CHECKERS]})
const checkersOpenOfBothHidden = opened({name: CHECKERS, isPageVisible: false, sessionNames: [CHESS, CHECKERS]})

deepStrictEqual(closedWindow({isPageVisible: true}), closedNew, "a window starts closed with no session")
deepStrictEqual(closedWindow({isPageVisible: false}), closedNewHidden, "a window on a hidden page starts closed")

const transitionCases = [
  {name: "a first open shows the window, then starts the game", state: closedNew, event: openChess, next: chessOpen, effects: [show, startChess]},
  {name: "a second open of a game shows the window, then resumes its session", state: closedPlayed, event: openChess, next: chessOpen, effects: [show, resumeChess]},
  {name: "a first open of another game keeps the first one's session", state: closedPlayed, event: openCheckers, next: checkersOpenOfBoth, effects: [show, startCheckers]},
  {name: "a first open on a hidden page leaves the game paused", state: closedNewHidden, event: openChess, next: chessOpenHidden, effects: [show, startChess, pauseChess]},
  {name: "a second open on a hidden page leaves the game paused", state: closedPlayedHidden, event: openChess, next: chessOpenHidden, effects: [show, resumeChess, pauseChess]},
  {name: "a close of a closed window does nothing", state: closedPlayed, event: close, next: closedPlayed, effects: []},
  {name: "a page hidden under a closed window pauses nothing", state: closedPlayed, event: pageHidden, next: closedPlayedHidden, effects: []},
  {name: "a page visible again under a closed window resumes nothing", state: closedPlayedHidden, event: pageVisible, next: closedPlayed, effects: []},
  {name: "an open of the game the window shows does nothing", state: chessOpen, event: openChess, next: chessOpen, effects: []},
  {
    name: "a switch to a new game pauses the first, then starts the new one",
    state: chessOpen,
    event: openCheckers,
    next: checkersOpenOfBoth,
    effects: [pauseChess, startCheckers]
  },
  {
    name: "a switch to a game with a session resumes it",
    state: chessOpenOfBoth,
    event: openCheckers,
    next: checkersOpenOfBoth,
    effects: [pauseChess, resumeCheckers]
  },
  {
    name: "a switch on a hidden page leaves the new game paused",
    state: chessOpenHidden,
    event: openCheckers,
    next: checkersOpenOfBothHidden,
    effects: [pauseChess, startCheckers, pauseCheckers]
  },
  {name: "a close pauses the game and keeps its session", state: chessOpen, event: close, next: closedPlayed, effects: [pauseChess]},
  {name: "a close on a hidden page pauses the game again and keeps the page hidden", state: chessOpenHidden, event: close, next: closedPlayedHidden, effects: [pauseChess]},
  {name: "a page hidden under a game pauses it", state: chessOpen, event: pageHidden, next: chessOpenHidden, effects: [pauseChess]},
  {name: "a page hidden twice pauses the game again", state: chessOpenHidden, event: pageHidden, next: chessOpenHidden, effects: [pauseChess]},
  {name: "a page visible again leaves the game paused", state: chessOpenHidden, event: pageVisible, next: chessOpen, effects: []},
  {name: "a page visible twice does nothing", state: chessOpen, event: pageVisible, next: chessOpen, effects: []}
]

for (const {name, state, event, next, effects} of transitionCases) {
  deepStrictEqual(transition({state, event, gameNames}), {state: next, effects}, name)
}

const run = [
  {event: openChess, effects: [show, startChess]},
  {event: pageHidden, effects: [pauseChess]},
  {event: close, effects: [pauseChess]},
  {event: pageVisible, effects: []},
  {event: openCheckers, effects: [show, startCheckers]},
  {event: close, effects: [pauseCheckers]},
  {event: openChess, effects: [show, resumeChess]},
  {event: close, effects: [pauseChess]},
  {event: openCheckers, effects: [show, resumeCheckers]}
]

let runState = closedWindow({isPageVisible: true})

for (const [index, {event, effects}] of run.entries()) {
  const step = transition({state: runState, event, gameNames})
  deepStrictEqual(step.effects, effects, `the effects of step ${index} of the run, ${event.kind}`)
  runState = step.state
}

deepStrictEqual(runState, checkersOpenOfBoth, "a run of opens keeps one session per game")

// A page that is hidden has not closed its window.
const shownCases = [
  {name: "an open window shows its game", state: chessOpen, shown: CHESS, isShown: true},
  {name: "and no other that has a session", state: checkersOpenOfBoth, shown: CHESS, isShown: false},
  {name: "a window on a hidden page still shows it", state: chessOpenHidden, shown: CHESS, isShown: true},
  {name: "a closed window shows none", state: closedPlayed, shown: CHESS, isShown: false}
]

for (const {name, state, shown, isShown} of shownCases) {
  deepStrictEqual(isOpenOn({state, name: shown}), isShown, name)
}

const rowCases = [
  {name: "a row of a registered game is shown", row: CHECKERS, names: gameNames, isShown: true},
  {name: "a row of a game the script does not hold is hidden", row: UNKNOWN, names: gameNames, isShown: false},
  {name: "a row is hidden where no game is registered", row: CHESS, names: [], isShown: false}
]

for (const {name, row, names, isShown} of rowCases) {
  deepStrictEqual(isRowShown({name: row, gameNames: names}), isShown, name)
}

const reloadCases = [
  {name: "a list of registered games asks for no reload", rows: [CHESS, CHECKERS], names: gameNames, isShown: false},
  {name: "a list with one registered game asks for no reload", rows: [UNKNOWN, CHESS], names: gameNames, isShown: false},
  {name: "a list of games the script lacks asks for a reload", rows: [UNKNOWN], names: gameNames, isShown: true},
  {name: "a script with no game asks for a reload", rows: [CHESS, CHECKERS], names: [], isShown: true}
]

for (const {name, rows, names, isShown} of reloadCases) {
  deepStrictEqual(isReloadShown({rowNames: rows, gameNames: names}), isShown, name)
}

const refusedCases = [
  {name: "an open of a game that is not registered", state: closedNew, event: {kind: WindowEventKind.open, name: UNKNOWN}},
  {name: "an open that names no game", state: closedNew, event: {kind: WindowEventKind.open}},
  {name: "an event of unknown kind", state: closedNew, event: {kind: "minimize"}},
  {name: "a state of unknown kind", state: {...closedNew, kind: "minimized"}, event: close},
  {name: "a state that does not say whether the page is visible", state: {...closedNew, isPageVisible: undefined}, event: close},
  {name: "a session of a game that is not registered", state: {...closedNew, sessionNames: [UNKNOWN]}, event: close},
  {name: "more sessions than games", state: {...closedNew, sessionNames: [CHESS, CHECKERS, CHESS]}, event: close},
  {name: "a window open on a game with no session", state: {...chessOpen, sessionNames: []}, event: close}
]

for (const {name, state, event} of refusedCases) {
  throws(() => transition({state, event, gameNames}), AssertionError, `${name} is refused`)
}

const START_CASE_COUNT = 2
const caseCount = START_CASE_COUNT + transitionCases.length + run.length + shownCases.length + rowCases.length + reloadCases.length + refusedCases.length
console.log(`game window state: ${caseCount} cases pass`)
