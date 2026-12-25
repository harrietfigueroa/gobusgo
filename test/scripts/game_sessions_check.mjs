// Checks what the games' sessions do with a game that keeps its contract
// and with one that throws or breaks it, over games written out by hand
// that record each call they are given. Run it with
// `node test/scripts/game_sessions_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual, strictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {SessionKind, createGameSessions} from "../../assets/js/game_sessions.js"

// Stands for a session's element: it holds what a game put in it.
class FakeContainer {
  constructor() {
    this.children = []
  }

  replaceChildren() {
    this.children = []
  }
}

// A game whose calls named in `failing` throw while they are named there,
// and the calls it was given, in order.
function sampleGame({name, failing = []}) {
  const calls = []
  const failingCalls = new Set(failing)

  function record(call) {
    calls.push(call)

    if (failingCalls.has(call)) {
      throw new Error(`${name} refuses ${call}`)
    }
  }

  const session = {
    pause() { record("pause") },
    resume() { record("resume") },
    destroy() { record("destroy") }
  }

  const game = {
    name,
    status() {
      record("status")
      return `${name} status`
    },
    start({container}) {
      container.children.push(name)
      record("start")
      return session
    }
  }

  return {game, calls, failingCalls}
}

function sessionsOf(...games) {
  const failures = []

  function reportFailure({name, call, error}) {
    failures.push({name, call, isError: error instanceof Error})
  }

  return {sessions: createGameSessions({games, reportFailure}), failures}
}

function failureOf({name, call}) {
  return {name, call, isError: true}
}

// A game that keeps its contract.
{
  const {game, calls} = sampleGame({name: "first"})
  const {sessions, failures} = sessionsOf(game)
  const container = new FakeContainer()
  strictEqual(sessions.statusOf("first"), "first status", "a status is read before any start")
  strictEqual(sessions.start({name: "first", container}), SessionKind.started, "a start starts the game")
  strictEqual(sessions.resume("first"), SessionKind.started, "a resume keeps the session")
  sessions.pause("first")
  sessions.pause("first")
  sessions.destroyAll()
  deepStrictEqual(calls, ["status", "start", "resume", "pause", "pause", "destroy"], "each call reaches the game once, in order")
  deepStrictEqual(container.children, ["first"], "a resume leaves what the game drew")
  strictEqual(sessions.start({name: "first", container}), SessionKind.started, "a destroyed game starts anew")
  deepStrictEqual(failures, [], "a game that keeps its contract reports no failure")
}

// A start that throws is tried again by the next resume.
{
  const {game, calls, failingCalls} = sampleGame({name: "first", failing: ["start"]})
  const {sessions, failures} = sessionsOf(game)
  const container = new FakeContainer()
  strictEqual(sessions.start({name: "first", container}), SessionKind.failed, "a start that throws fails")
  deepStrictEqual(failures, [failureOf({name: "first", call: "start"})], "a start that throws is reported")
  sessions.pause("first")
  sessions.destroyAll()
  deepStrictEqual(calls, ["start"], "a game that did not start is neither paused nor destroyed")

  sessions.start({name: "first", container})
  strictEqual(sessions.resume("first"), SessionKind.failed, "a second start that throws fails too")
  failingCalls.clear()
  strictEqual(sessions.resume("first"), SessionKind.started, "a resume of a game that did not start starts it")
  deepStrictEqual(container.children, ["first"], "a start begins in an empty element")
  strictEqual(sessions.resume("first"), SessionKind.started, "the started session is then resumed")
  deepStrictEqual(calls, ["start", "start", "start", "start", "resume"], "the starts and the one resume")
}

// Any other call that throws is reported and ends nothing.
for (const call of ["pause", "resume", "status", "destroy"]) {
  const broken = sampleGame({name: "broken", failing: [call]})
  const other = sampleGame({name: "other"})
  const {sessions, failures} = sessionsOf(broken.game, other.game)
  sessions.start({name: "broken", container: new FakeContainer()})
  sessions.start({name: "other", container: new FakeContainer()})
  strictEqual(sessions.resume("broken"), SessionKind.started, `the session is kept where ${call} throws`)
  sessions.pause("broken")
  const status = sessions.statusOf("broken")
  sessions.destroyAll()

  deepStrictEqual(broken.calls, ["start", "resume", "pause", "status", "destroy"], `every call is made where ${call} throws`)
  deepStrictEqual(failures, [failureOf({name: "broken", call})], `a ${call} that throws is reported once`)
  deepStrictEqual(other.calls, ["start", "destroy"], `the other game is destroyed where ${call} throws`)

  if (call === "status") {
    strictEqual(status, "", "a status that throws reads as an empty text")
  } else {
    strictEqual(status, "broken status", `the status is read where ${call} throws`)
  }
}

function noCall() {
  // A session's call that does nothing.
}

async function laterSession() {
  return {pause: noCall, resume: noCall, destroy: noCall}
}

// A game that breaks its contract without throwing.
const brokenSessions = [
  {name: "no session", session: undefined},
  {name: "a promise of a session", session: laterSession()},
  {name: "a session with no pause", session: {resume: noCall, destroy: noCall}},
  {name: "a session with no resume", session: {pause: noCall, destroy: noCall}},
  {name: "a session with no destroy", session: {pause: noCall, resume: noCall}}
]

for (const {name, session} of brokenSessions) {
  const game = {name: "first", status() { return "" }, start() { return session }}
  const {sessions, failures} = sessionsOf(game)
  strictEqual(sessions.start({name: "first", container: new FakeContainer()}), SessionKind.failed, `${name} is a failed start`)
  deepStrictEqual(failures, [failureOf({name: "first", call: "start"})], `${name} is reported`)
}

{
  const game = {name: "first", status() { return false }, start: noCall}
  const {sessions, failures} = sessionsOf(game)
  strictEqual(sessions.statusOf("first"), "", "a status that is no text reads as an empty one")
  deepStrictEqual(failures, [failureOf({name: "first", call: "status"})], "a status that is no text is reported")
}

// Calls the window's rules never make.
const {game: refusedGame} = sampleGame({name: "first"})

const refusedCases = [
  {name: "two games of one name", run() { sessionsOf(refusedGame, refusedGame) }},
  {name: "a start of a game that is not registered", run() { sessionsOf(refusedGame).sessions.start({name: "second", container: new FakeContainer()}) }},
  {name: "a status of a game that is not registered", run() { sessionsOf(refusedGame).sessions.statusOf("second") }},
  {name: "a resume of a game that was never started", run() { sessionsOf(refusedGame).sessions.resume("first") }},
  {name: "a pause of a game that was never started", run() { sessionsOf(refusedGame).sessions.pause("first") }},
  {
    name: "a second start",
    run() {
      const {sessions} = sessionsOf(refusedGame)
      sessions.start({name: "first", container: new FakeContainer()})
      sessions.start({name: "first", container: new FakeContainer()})
    }
  }
]

for (const {name, run} of refusedCases) {
  throws(run, AssertionError, name)
}
