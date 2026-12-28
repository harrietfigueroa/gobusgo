// Checks what the Trip tab does with a search that throws, over stand-ins
// for the tab, whose newest query alone is current, and for the engine,
// which throws: the failure shown for the current query and not for a
// superseded one, also where the throw cannot be logged, a search after a
// failed one, and the one line logged for each throw, with no number of the
// rider's in it. Run it with `node test/scripts/trip_search_check.mjs`; it
// exits non-zero on the first case that differs.

import {deepStrictEqual, match, ok, strictEqual} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {FromKind} from "../../assets/js/core/routing_journeys.js"
import {EndKind, PlannedKind} from "../../assets/js/core/trip_plan.js"
import {routeTo} from "../../assets/js/trip_route.js"
import {settleSearch} from "../../assets/js/trip_search.js"

const LOADING = "loading"
const FAILED = "failed"
const FOUND = "found"
const DIGITS = /\d/
const position = {lat: 47.6145, lon: -122.334}

// Stands for the tab: what it shows, and the number of its newest query.
class FakeTab {
  constructor() {
    this.queryCount = 0
    this.shown = ""
  }

  // Starts a query of `engine`, which shows its answer while it is current.
  async plan(engine) {
    this.queryCount += 1
    const queryNumber = this.queryCount
    const isCurrent = () => queryNumber === this.queryCount
    this.shown = LOADING

    const search = async () => {
      const answer = await engine()

      if (isCurrent()) {
        this.shown = answer
      }
    }

    await settleSearch({search, isCurrent, showFailed: () => { this.shown = FAILED }})
  }
}

const logged = []
console.error = (...line) => { logged.push(line) }

function takeLogged() {
  return logged.splice(0, logged.length)
}

async function foundEngine() {
  return FOUND
}

function throwing(thrown) {
  return async function throwingEngine() {
    throw thrown
  }
}

// Routes over a manifest that lacks the service date planned for, which the
// router asserts it holds.
async function brokenRouter() {
  const manifest = {snapshots: []}
  const planned = {kind: PlannedKind.leaving, serviceDate: "2026-12-25", seconds: 30_600}
  const from = {kind: FromKind.position, ...position}
  const to = {kind: EndKind.stop, stopId: "1_75403", name: "University Street"}
  return await routeTo({origin: "", searchFiles: {}, walkTiles: {}, manifest, planned, from, to})
}

// An error as a browser that gives errors no stack throws it.
function stacklessError() {
  const error = new RangeError("Out of memory")
  error.stack = undefined
  return error
}

// An error whose message is no text, so masking the numbers in it throws.
function unloggableError() {
  const error = new Error("stopped")
  error.message = {code: "stopped"}
  return error
}

const engines = [
  {name: "an engine out of memory", engine: throwing(new WebAssembly.RuntimeError("memory access out of bounds"))},
  {name: "an engine that asserts", engine: throwing(new AssertionError("routing engine: the target is not a stop"))},
  {name: "the router asserting", engine: brokenRouter},
  {name: "an error with no stack", engine: throwing(stacklessError())},
  {name: "a value that is no error", engine: throwing("stopped")},
  {name: "nothing", engine: throwing(undefined)}
]

for (const {name, engine} of engines) {
  const tab = new FakeTab()
  await tab.plan(engine)
  strictEqual(tab.shown, FAILED, `${name}, thrown for the current query, shows the failure`)
  strictEqual(takeLogged().length, 1, `${name} is logged once`)

  await tab.plan(foundEngine)
  strictEqual(tab.shown, FOUND, `a search after ${name} shows its journeys`)
  strictEqual(takeLogged().length, 0, `a search after ${name} logs nothing`)
}

// A throw of an earlier query leaves what the later one shows.
for (const {name, engine} of engines) {
  const tab = new FakeTab()
  const superseded = tab.plan(engine)
  const current = tab.plan(foundEngine)
  await Promise.allSettled([superseded, current])
  strictEqual(tab.shown, FOUND, `${name}, thrown for a superseded query, changes nothing shown`)
  strictEqual(takeLogged().length, 1, `${name} of a superseded query is logged once`)
}

// The failure is shown even where the logging of the throw fails.
const unloggedTab = new FakeTab()
const unloggable = unloggableError()
const unloggedPlan = unloggedTab.plan(throwing(unloggable))
await Promise.allSettled([unloggedPlan])
strictEqual(unloggedTab.shown, FAILED, "a throw that cannot be logged shows the failure")

// The line logged names the failure and where it was thrown.
const tab = new FakeTab()
const outOfMemory = new WebAssembly.RuntimeError("memory access out of bounds")
await tab.plan(throwing(outOfMemory))
const [[text, properties]] = takeLogged()
strictEqual(text, "Trip search failed")
deepStrictEqual(Object.keys(properties), ["err"])
deepStrictEqual(Object.keys(properties.err), ["message", "stack"])
strictEqual(properties.err.message, "memory access out of bounds")
match(properties.err.stack, /trip_search_check\.mjs:\d+/)

// An assertion's message carries the value it refused, which can be the
// rider's position, a stop of the trip, or its time.
const refusals = [
  {message: `routing walk: the position's latitude is out of range: ${position.lat}`, shown: "routing walk: the position's latitude is out of range: #"},
  {message: `geodesy: longitude ${position.lon} is out of range`, shown: "geodesy: longitude -# is out of range"},
  {message: "routing engine: the target 512 is not a stop of the snapshot", shown: "routing engine: the target # is not a stop of the snapshot"},
  {message: "trip route: the manifest holds no snapshot of the service date 2026-12-25", shown: "trip route: the manifest holds no snapshot of the service date #-#-#"}
]

for (const {message, shown} of refusals) {
  const refusal = new AssertionError(message)
  await tab.plan(throwing(refusal))
  const [[, {err}]] = takeLogged()
  const [firstLine] = err.stack.split("\n")
  strictEqual(err.message, shown)
  ok(firstLine.endsWith(shown), `the stack opens with the message logged: ${firstLine}`)
  ok(!DIGITS.test(firstLine), `the stack's first line holds no number: ${firstLine}`)
}

console.log("trip search: every case passed")
