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
  const statuses = []

  function reportFailure({name, call, message, stack}) {
    failures.push({name, call, isStackGiven: typeof stack === "string" && stack.includes(message)})
  }

  function writeStatus({name, text}) {
    statuses.push({name, text})
  }

  return {sessions: createGameSessions({games, reportFailure, writeStatus}), failures, statuses}
}

function failureOf({name, call}) {
  return {name, call, isStackGiven: true}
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
  deepStrictEqual(calls, ["status", "start", "resume", "pause", "pause", "pause", "destroy"], "each call reaches the game in order, and a pause comes before the destroy")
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

  const brokenCalls = ["start", "resume", "pause", "status", "pause", "destroy"]
  const failedCalls = brokenCalls.filter((made) => made === call)
  const brokenFailures = Array.from(failedCalls, () => failureOf({name: "broken", call}))
  deepStrictEqual(broken.calls, brokenCalls, `every call is made where ${call} throws`)
  deepStrictEqual(failures, brokenFailures, `each ${call} that throws is reported`)
  deepStrictEqual(other.calls, ["start", "pause", "destroy"], `the other game is destroyed where ${call} throws`)

  if (call === "status") {
    strictEqual(status, "", "a status that throws reads as an empty text")
  } else {
    strictEqual(status, "broken status", `the status is read where ${call} throws`)
  }
}

// A game says when its status has changed, in play and after its session's
// end, as one that stores on another thread does.
{
  let text = "none solved"
  let refresh = noCall
  const game = {
    name: "first",
    status() { return text },
    start({refreshStatus}) {
      refresh = refreshStatus
      return {pause: noCall, resume: noCall, destroy: noCall}
    }
  }
  const {sessions, statuses, failures} = sessionsOf(game)
  sessions.start({name: "first", container: new FakeContainer()})
  deepStrictEqual(statuses, [], "a start writes no status")
  text = "one solved"
  refresh()
  sessions.destroyAll()
  text = "two solved"
  refresh()
  deepStrictEqual(statuses, [{name: "first", text: "one solved"}, {name: "first", text: "two solved"}], "each change is written as the game's status reads then")
  deepStrictEqual(failures, [], "a status that changed is no failure")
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

// A game can throw any value, and each is reported in words.
const thrownCases = [
  {name: "null", thrown: null, message: "null"},
  {name: "undefined", thrown: undefined, message: "undefined"},
  {name: "a text", thrown: "no board", message: "no board"},
  {name: "a symbol", thrown: Symbol("board"), message: "Symbol(board)"},
  {name: "an object with no text of its own", thrown: Object.create(null), message: "[object Object]"}
]

for (const {name, thrown, message} of thrownCases) {
  const reports = []
  const game = {name: "first", status() { throw thrown }, start: noCall}
  const sessions = createGameSessions({games: [game], reportFailure(report) { reports.push(report) }, writeStatus: noCall})
  strictEqual(sessions.statusOf("first"), "", `a status that throws ${name} reads as an empty text`)
  deepStrictEqual(reports, [{name: "first", call: "status", message, stack: ""}], `${name} is reported`)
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
