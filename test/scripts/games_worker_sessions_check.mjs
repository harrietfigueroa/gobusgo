// Checks how the games' worker keeps the sessions of its games: over a game
// written out by hand that records each call it is given and answers what the
// case tells it to, and over a clock and timers moved by hand, each case
// compares every message posted. Run it with
// `node test/scripts/games_worker_sessions_check.mjs`; it exits non-zero on
// the first case that differs.

import {deepStrictEqual, strictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {AnswerKind, RequestKind} from "../../assets/js/games_messages.js"
import {WakeKind, createWorkerSessions} from "../../assets/js/games_worker_sessions.js"

const GAME = "counter"
const NO_WAKE = {kind: WakeKind.none}
const received = {kind: AnswerKind.received}
// The numbers of the sessions the cases start.
const FIRST = 1
const SECOND = 2
const THIRD = 3
// How long a session due at 1,000 ms sleeps from 300 ms and from 299.6 ms.
const SLEEP_MS = 700
const SLEEP_ROUNDED_UP_MS = 701

function delayOf({delayMs}) {
  return delayMs
}

// A game whose session is a count of its calls, whose every call draws that
// count, and whose next wake is the one the case sets.
function counterGame() {
  const calls = []
  const game = {wake: NO_WAKE}

  function step({call, count}) {
    calls.push(call)
    const answers = [{kind: AnswerKind.state, state: count}]
    return {session: count, answers, wake: game.wake}
  }

  game.start = ({options, nowMs}) => step({call: {start: options, nowMs}, count: 1})
  game.act = ({session, action, nowMs}) => step({call: {act: action, nowMs}, count: session + 1})
  game.wakeUp = ({session, nowMs}) => step({call: {wake: true, nowMs}, count: session + 1})
  return {game, calls}
}

function harness() {
  const posted = []
  const timers = new Map()
  const {game, calls} = counterGame()
  const clock = {nowMs: 0}
  let timerLast = 0

  const sessions = createWorkerSessions({
    games: {[GAME]: {start: game.start, act: game.act, wake: game.wakeUp}},
    post(message) { posted.push(message) },
    now() { return clock.nowMs },
    setTimer(callback, delayMs) {
      timerLast += 1
      timers.set(timerLast, {callback, delayMs})
      return timerLast
    },
    clearTimer(timer) { timers.delete(timer) }
  })

  function fire() {
    strictEqual(timers.size, 1, "one timer is set")
    const [[timer, {callback}]] = timers
    timers.delete(timer)
    callback()
  }

  function delays() {
    const set = timers.values()
    return Array.from(set, delayOf)
  }

  // The messages posted since the last look.
  function taken() {
    return posted.splice(0, posted.length)
  }

  return {sessions, game, calls, clock, fire, delays, taken}
}

function start(session) {
  return {kind: RequestKind.start, game: GAME, session, options: {level: 1}}
}

function act(session) {
  return {kind: RequestKind.act, game: GAME, session, action: {kind: "add"}}
}

function end(session) {
  return {kind: RequestKind.end, game: GAME, session}
}

function drawn({session, state}) {
  return {kind: AnswerKind.state, game: GAME, session, state}
}

// The answers name their game and session, and end with the receipt.
{
  const {sessions, calls, clock, taken, delays} = harness()
  sessions.receive(start(THIRD))
  deepStrictEqual(taken(), [drawn({session: THIRD, state: 1}), received], "a start is answered, then received")
  clock.nowMs = 40
  sessions.receive(act(THIRD))
  deepStrictEqual(taken(), [drawn({session: THIRD, state: 2}), received], "what the rider did is answered from the session as it stands")
  deepStrictEqual(calls, [{start: {level: 1}, nowMs: 0}, {act: {kind: "add"}, nowMs: 40}], "the game is given the options, the action, and the time")
  deepStrictEqual(delays(), [], "a session with nothing due sets no timer")
}

// Two sessions of one game stand apart.
{
  const {sessions, taken} = harness()
  sessions.receive(start(FIRST))
  sessions.receive(start(SECOND))
  sessions.receive(act(FIRST))
  taken()
  sessions.receive(act(SECOND))
  deepStrictEqual(taken(), [drawn({session: SECOND, state: 2}), received], "a session keeps its own state")
}

// Wakes.
{
  const {sessions, game, clock, fire, taken, delays} = harness()
  game.wake = {kind: WakeKind.due, atMs: 1000}
  clock.nowMs = 300
  sessions.receive(start(1))
  deepStrictEqual(delays(), [SLEEP_MS], "a session sleeps until it is due")
  sessions.receive(act(1))
  deepStrictEqual(delays(), [SLEEP_MS], "a call sets the timer anew, and leaves no second one")
  taken()
  clock.nowMs = 1002
  game.wake = {kind: WakeKind.due, atMs: 900}
  fire()
  deepStrictEqual(taken(), [drawn({session: 1, state: 3})], "a wake is answered, with no receipt, since no message asked for it")
  deepStrictEqual(delays(), [0], "a wake already due comes at once")
  game.wake = NO_WAKE
  sessions.receive(act(1))
  deepStrictEqual(delays(), [], "a session with nothing due any more drops its timer")
}

// A timer takes whole milliseconds and drops a fraction, which would wake the
// session before it is due.
{
  const {sessions, game, clock, delays} = harness()
  game.wake = {kind: WakeKind.due, atMs: 1000}
  clock.nowMs = 299.6
  sessions.receive(start(1))
  deepStrictEqual(delays(), [SLEEP_ROUNDED_UP_MS], "a fraction of a millisecond is slept through")
}

// An end.
{
  const {sessions, game, taken, delays} = harness()
  game.wake = {kind: WakeKind.due, atMs: 1000}
  sessions.receive(start(1))
  taken()
  sessions.receive(end(1))
  deepStrictEqual(taken(), [{kind: AnswerKind.ended, game: GAME, session: 1}, received], "an end is answered, then received")
  deepStrictEqual(delays(), [], "an ended session wakes no more")
}

// Messages no page sends.
{
  const {sessions} = harness()
  sessions.receive(start(1))
  throws(() => sessions.receive(start(1)), AssertionError, "a second start of a session")
  throws(() => sessions.receive(act(SECOND)), AssertionError, "an action in a session never started")
  throws(() => sessions.receive(end(SECOND)), AssertionError, "an end of a session never started")
  throws(() => sessions.receive({...start(THIRD), game: "chess"}), AssertionError, "a game the worker does not play")
  throws(() => sessions.receive({kind: "shuffle", game: GAME, session: 1}), AssertionError, "a message of unknown kind")
}

console.log("games worker sessions: all cases pass")
