// The sessions of the games the window plays, and the one place a game's
// own code is called. A call that throws is caught and reported, so the
// window around it goes on. This module touches no page: a session's
// element is a value the caller hands it, which it only empties before a
// start.

import {assertCondition} from "#core/assert.js"

/** What a start or a resume leaves: a session, or none where the game's start failed. */
export const SessionKind = Object.freeze({started: "started", failed: "failed"})

const GameCall = Object.freeze({status: "status", start: "start", pause: "pause", resume: "resume", destroy: "destroy"})
const SESSION_CALLS = Object.freeze([GameCall.pause, GameCall.resume, GameCall.destroy])
const NO_STATUS_TEXT = ""
const NO_STACK_TEXT = ""

function gamesByNameOf(games) {
  const gamesByName = new Map()

  for (const game of games) {
    assertCondition(!gamesByName.has(game.name), `game sessions: two games of the name ${game.name}`)
    gamesByName.set(game.name, game)
  }

  return gamesByName
}

function assertSession({name, session}) {
  for (const call of SESSION_CALLS) {
    assertCondition(typeof session[call] === "function", `game sessions: the session of the game ${name} has no ${call}`)
  }
}

// The message and the stack of `thrown`, which is any value a game threw.
// An object that is no error can have no text of its own, so it is named by
// its kind.
function readingOf(thrown) {
  if (thrown instanceof Error) {
    return {message: thrown.message, stack: thrown.stack}
  }

  const isObject = Object(thrown) === thrown

  if (isObject) {
    return {message: Object.prototype.toString.call(thrown), stack: NO_STACK_TEXT}
  }

  return {message: String(thrown), stack: NO_STACK_TEXT}
}

/**
 * The sessions of `games`, none started. `reportFailure` is given the
 * game's `name`, the `call` that failed, and the `message` and `stack` of
 * what was thrown, the stack "" where a game threw no error. `writeStatus` is
 * given the `name` of a game whose status changed and the `text` it reads as
 * now. A session is started once, and then resumed and paused until all are
 * destroyed.
 *
 * A game is `{name, status, start}`. Its status call returns the text of
 * its row, "" for none, with or without a session. Its start call is given
 * `{container, refreshStatus}`, an empty element that is shown and a call for
 * when the status has changed, in the session or after its end. It moves
 * focus into the element and returns a session at once,
 * `{pause, resume, destroy}`; a game whose rules run elsewhere draws a state
 * of its own first and the game later. A pause can reach a paused session, a
 * resume moves focus into the game, and a destroy, which a pause always comes
 * before, ends all the session started.
 */
export function createGameSessions({games, reportFailure, writeStatus}) {
  const gamesByName = gamesByNameOf(games)
  const entries = new Map()

  function report({name, call, thrown}) {
    const {message, stack} = readingOf(thrown)
    reportFailure({name, call, message, stack})
  }

  function gameOf(name) {
    assertCondition(gamesByName.has(name), `game sessions: the game ${name} is not registered`)
    return gamesByName.get(name)
  }

  function entryOf(name) {
    assertCondition(entries.has(name), `game sessions: the game ${name} was never started`)
    return entries.get(name)
  }

  function statusOf(name) {
    const game = gameOf(name)

    try {
      const text = game.status()
      assertCondition(typeof text === "string", `game sessions: the status of the game ${name} is no text: ${String(text)}`)
      return text
    } catch (error) {
      report({name, call: GameCall.status, thrown: error})
      return NO_STATUS_TEXT
    }
  }

  function begin({name, container}) {
    const game = gameOf(name)
    container.replaceChildren()

    function refreshStatus() {
      const text = statusOf(name)
      writeStatus({name, text})
    }

    try {
      const session = game.start({container, refreshStatus})
      assertSession({name, session})
      entries.set(name, {kind: SessionKind.started, container, session})
    } catch (error) {
      entries.set(name, {kind: SessionKind.failed, container})
      report({name, call: GameCall.start, thrown: error})
    }

    return entries.get(name).kind
  }

  function callSession({name, call}) {
    const entry = entryOf(name)

    if (entry.kind === SessionKind.failed) {
      return
    }

    try {
      entry.session[call]()
    } catch (error) {
      report({name, call, thrown: error})
    }
  }

  return {
    /** The text of the row of the game `name`, or "" where the game gives none. */
    statusOf,

    /** Starts the game `name`, which was never started, in `container`. */
    start({name, container}) {
      assertCondition(!entries.has(name), `game sessions: a second start of the game ${name}`)
      return begin({name, container})
    },

    /** Resumes the game `name`, or starts it again where its start failed. */
    resume(name) {
      const entry = entryOf(name)

      if (entry.kind === SessionKind.failed) {
        return begin({name, container: entry.container})
      }

      callSession({name, call: GameCall.resume})
      return SessionKind.started
    },

    pause(name) {
      callSession({name, call: GameCall.pause})
    },

    /** Pauses and then destroys every session, so no game is started. */
    destroyAll() {
      for (const name of entries.keys()) {
        callSession({name, call: GameCall.pause})
        callSession({name, call: GameCall.destroy})
      }

      entries.clear()
    }
  }
}
