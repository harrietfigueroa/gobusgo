// The sessions the games' worker plays, each held here and nowhere else. A
// message of the page is handed to its session's game, the game's answers
// are posted under the session's number, and a session with something due by
// itself, a move of its clock or the next attempt at a puzzle, is woken by a
// timer. Everything here is pure: the clock, the timers, and the post are
// handed in.

import {assertCondition, unreachable} from "#core/assert.js"
import {AnswerKind, RequestKind} from "./games_messages.js"

/** When a session is next to be woken: at the time `atMs`, or not at all. */
export const WakeKind = Object.freeze({none: "none", due: "due"})

const TimerKind = Object.freeze({none: "none", set: "set"})
const NO_TIMER = Object.freeze({kind: TimerKind.none})

/**
 * The sessions of `games`, each game under its name, none started.
 *
 * A game is `{start, act, wake}`, whose calls take `{options, nowMs}`,
 * `{session, action, nowMs}`, and `{session, nowMs}`, and return a step,
 * `{session, answers, wake}`: the session to hold, the state and store
 * answers in order, and a wake of `WakeKind`. A game no step of which asks for
 * a wake needs no `wake`. `now` gives the time in milliseconds and never goes
 * back, and `setTimer` takes a callback and a delay in milliseconds and returns
 * what `clearTimer` takes.
 */
export function createWorkerSessions({games, post, now, setTimer, clearTimer}) {
  const entries = new Map()

  function entryOf(number) {
    assertCondition(entries.has(number), `games worker: the session ${String(number)} was never started or has ended`)
    return entries.get(number)
  }

  function dropTimer({timer}) {
    if (timer.kind === TimerKind.set) {
      clearTimer(timer.handle)
    }
  }

  function timerOf({number, wake}) {
    if (wake.kind === WakeKind.none) {
      return NO_TIMER
    }

    // A timer drops the fraction of its delay, so a delay rounds up, and a wake
    // already past comes at once.
    const remainingMs = Math.ceil(wake.atMs - now())
    const delayMs = Math.max(0, remainingMs)
    const handle = setTimer(() => { wakeSession(number) }, delayMs)
    return {kind: TimerKind.set, handle}
  }

  // Holds the session of `step` and posts its answers.
  function settle({number, name, step}) {
    const timer = timerOf({number, wake: step.wake})
    entries.set(number, {name, session: step.session, timer})

    for (const answer of step.answers) {
      post({...answer, game: name, session: number})
    }
  }

  function wakeSession(number) {
    const {name, session} = entryOf(number)
    const step = games[name].wake({session, nowMs: now()})
    settle({number, name, step})
  }

  function start({game: name, session: number, options}) {
    assertCondition(Object.hasOwn(games, name), `games worker: no game is named ${String(name)}`)
    assertCondition(!entries.has(number), `games worker: a second start of the session ${String(number)}`)
    const step = games[name].start({options, nowMs: now()})
    settle({number, name, step})
  }

  function act({session: number, action}) {
    const entry = entryOf(number)
    const {name, session} = entry
    const step = games[name].act({session, action, nowMs: now()})
    dropTimer(entry)
    settle({number, name, step})
  }

  function end({session: number}) {
    const entry = entryOf(number)
    dropTimer(entry)
    entries.delete(number)
    post({kind: AnswerKind.ended, game: entry.name, session: number})
  }

  function handle(request) {
    switch (request.kind) {
      case RequestKind.start:
        start(request)
        break
      case RequestKind.act:
        act(request)
        break
      case RequestKind.end:
        end(request)
        break
      default:
        unreachable(request.kind, "games worker: a message of unknown kind")
    }
  }

  return {
    /** Does what `request`, a start, an act, or an end, asks, and posts its receipt after its answers. */
    receive(request) {
      handle(request)
      post({kind: AnswerKind.received})
    }
  }
}
