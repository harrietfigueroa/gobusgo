// Checks the page's side of the games' worker: when a worker is opened and
// ended, what is held until it is ready, which session an answer reaches,
// and what each failure does. The workers and the timers are stand-ins the
// cases answer and fire by hand, and every message a worker is sent is
// compared. Run it with `node test/scripts/games_link_check.mjs`; it exits
// non-zero on the first case that differs.

import {deepStrictEqual, strictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {FailureReason, MESSAGE_WAITING_COUNT_MAX, createGamesLink} from "../../assets/js/games_link.js"
import {AnswerKind, GAME_END_MS_MAX, GAME_START_MS_MAX, GameName, RequestKind} from "../../assets/js/games_messages.js"

const game = GameName.sudoku
const add = {kind: "add"}
const ready = {kind: AnswerKind.ready}
const received = {kind: AnswerKind.received}
const LAST_INDEX = -1
const TWO_WORKERS = 2
const SECOND = 2
const FULL_ROUNDS = 2

function harness() {
  const workers = []
  const timers = new Map()
  const reports = []
  let timerLast = 0

  const link = createGamesLink({
    openWorker({answered, failed}) {
      const worker = {sent: [], isTerminated: false, answered, failed}
      workers.push(worker)
      return {
        post(message) { worker.sent.push(message) },
        terminate() { worker.isTerminated = true }
      }
    },
    setTimer(callback, delayMs) {
      timerLast += 1
      timers.set(timerLast, {callback, delayMs})
      return timerLast
    },
    clearTimer(timer) { timers.delete(timer) },
    reportFailure({reason}) { reports.push(reason) }
  })

  // A session whose every callback is written down.
  function start(options = {level: "easy"}) {
    const heard = []
    const session = link.start({
      game,
      options,
      onState(state) { heard.push({state}) },
      onStore(value) { heard.push({value}) },
      onFailure() { heard.push("failure") }
    })
    return {session, heard}
  }

  function fire() {
    const [[timer, {callback}]] = timers
    timers.delete(timer)
    callback()
  }

  return {link, start, workers, timers, reports, fire}
}

function delayOf({delayMs}) {
  return delayMs
}

// What the callbacks a case takes no notice of were given.
const ignored = []

function ignore(value) {
  ignored.push(value)
}

function startOf({session, options = {level: "easy"}}) {
  return {kind: RequestKind.start, game, session, options}
}

function actOf({session, action = add}) {
  return {kind: RequestKind.act, game, session, action}
}

function stateOf({session, state}) {
  return {kind: AnswerKind.state, game, session, state}
}

function storeOf({session, value}) {
  return {kind: AnswerKind.store, game, session, value}
}

function endOf(session) {
  return {kind: RequestKind.end, game, session}
}

function endedOf(session) {
  return {kind: AnswerKind.ended, game, session}
}

// A first start, with calls before the worker is ready.
{
  const {start, workers, timers} = harness()
  strictEqual(workers.length, 0, "no worker is opened before a game is")
  const {session, heard} = start()
  strictEqual(workers.length, 1, "a first start opens the worker")
  session.act(add)
  const [worker] = workers
  deepStrictEqual(worker.sent, [], "nothing is sent to a worker that is not ready")
  worker.answered(ready)
  deepStrictEqual(worker.sent, [startOf({session: 1}), actOf({session: 1})], "what was held is sent in order")
  session.act({kind: "undo"})
  deepStrictEqual(worker.sent.at(LAST_INDEX), actOf({session: 1, action: {kind: "undo"}}), "a ready worker is sent each call at once")
  const waiting = timers.values()
  const delays = Array.from(waiting, delayOf)
  deepStrictEqual(delays, [GAME_START_MS_MAX], "a session waits so long for its first state")
  worker.answered(stateOf({session: 1, state: "drawn"}))
  strictEqual(timers.size, 0, "a first state ends the wait")
  worker.answered(storeOf({session: 1, value: "kept"}))
  deepStrictEqual(heard, [{state: "drawn"}, {value: "kept"}], "a session hears its states and its values to store")
}

// Two sessions share the worker, and an ended one hears nothing.
{
  const {start, workers, timers} = harness()
  const first = start()
  const second = start()
  strictEqual(workers.length, 1, "one worker serves every session")
  const [worker] = workers
  worker.answered(ready)
  worker.answered(stateOf({session: 2, state: "second"}))
  first.session.destroy()
  strictEqual(timers.size, 0, "an ended session waits for no state")
  strictEqual(worker.isTerminated, false, "the worker goes on while a session is left")
  deepStrictEqual(worker.sent.at(LAST_INDEX), endOf(1), "the worker is told of the end")
  worker.answered(stateOf({session: 1, state: "late"}))
  deepStrictEqual(first.heard, [], "an answer for an ended session is dropped")
  deepStrictEqual(second.heard, [{state: "second"}], "a session hears its own answers")
  first.session.act(add)
  first.session.destroy()
  deepStrictEqual(worker.sent.at(LAST_INDEX), endOf(1), "an ended session sends nothing more")
  worker.answered(endedOf(1))
  second.session.destroy()
  strictEqual(worker.isTerminated, false, "the worker goes on until the last end is answered")
  worker.answered(endedOf(SECOND))
  strictEqual(worker.isTerminated, true, "the worker ends with its last session")
}

// A session that has drawn its first state, and is ended.
function endedHarness({beforeEnd}) {
  const context = harness()
  const {session, heard} = context.start()
  const [worker] = context.workers
  worker.answered(ready)
  worker.answered(stateOf({session: 1, state: "drawn"}))
  beforeEnd(session)
  session.destroy()

  function waits() {
    const waiting = context.timers.values()
    return Array.from(waiting, delayOf)
  }

  return {...context, session, heard, worker, waits}
}

// A pause followed at once by the end, as the games' window ends a session:
// what the pause stores is delivered, and nothing is drawn.
{
  const pause = {kind: "pause"}
  const {session, heard, worker, waits, reports} = endedHarness({beforeEnd(ending) { ending.act(pause) }})
  session.destroy()
  session.act(add)
  deepStrictEqual(worker.sent.slice(1), [actOf({session: 1, action: pause}), endOf(1)], "the pause and one end are sent, and nothing after")
  deepStrictEqual(waits(), [GAME_END_MS_MAX], "the last end is waited for so long")
  worker.answered(stateOf({session: 1, state: "paused"}))
  worker.answered(storeOf({session: 1, value: "paused"}))
  worker.answered(received)
  strictEqual(worker.isTerminated, false, "the worker goes on until the end is answered")
  worker.answered(endedOf(1))
  worker.answered(received)
  deepStrictEqual(heard, [{state: "drawn"}, {value: "paused"}], "the value is delivered and the state is not")
  strictEqual(worker.isTerminated, true, "the worker is ended")
  deepStrictEqual(waits(), [], "nothing is left waiting")
  deepStrictEqual(reports, [], "and nothing failed")
}

// A worker that leaves the last end unanswered is ended all the same.
{
  const {heard, worker, waits, reports, fire} = endedHarness({beforeEnd: ignore})
  fire()
  strictEqual(worker.isTerminated, true, "the worker is ended at the bound")
  deepStrictEqual(reports, [FailureReason.silent], "which is reported")
  worker.answered(storeOf({session: 1, value: "late"}))
  deepStrictEqual(heard, [{state: "drawn"}], "the ended session is told of no failure and of no later value")
  deepStrictEqual(waits(), [], "nothing is left waiting")
}

// A worker that fails while a session ends.
{
  const {heard, worker, waits, reports} = endedHarness({beforeEnd: ignore})
  worker.failed({message: "a rule threw", stack: ""})
  deepStrictEqual(heard, [{state: "drawn"}], "the ended session is told of no failure")
  deepStrictEqual(reports, [FailureReason.crashed], "which is reported all the same")
  deepStrictEqual(waits(), [], "nothing is left waiting")
}

// A start while the last session ends goes on in the same worker.
{
  const {start, workers, heard, worker, waits} = endedHarness({beforeEnd: ignore})
  const second = start()
  strictEqual(workers.length, 1, "no second worker is opened")
  deepStrictEqual(waits(), [GAME_START_MS_MAX], "the wait for the end gives way to the one for a first state")
  worker.answered(storeOf({session: 1, value: "kept"}))
  worker.answered(endedOf(1))
  strictEqual(worker.isTerminated, false, "the worker goes on")
  deepStrictEqual(heard, [{state: "drawn"}, {value: "kept"}], "the ended session's value is delivered")
  worker.answered(stateOf({session: SECOND, state: "second"}))
  deepStrictEqual(second.heard, [{state: "second"}], "the new session is heard")
}

// A session with no first state has nothing to store, so nothing waits for
// its end, and the end before it is waited for again.
{
  const {start, worker, waits} = endedHarness({beforeEnd: ignore})
  const second = start()
  second.session.destroy()
  deepStrictEqual(waits(), [GAME_END_MS_MAX], "the earlier end is waited for again")
  worker.answered(endedOf(1))
  strictEqual(worker.isTerminated, true, "and its answer ends the worker")
  worker.answered(endedOf(SECOND))
}

// A new start after the end.
{
  const {start, workers} = harness()
  const first = start()
  first.session.destroy()
  const second = start()
  strictEqual(workers.length, TWO_WORKERS, "a start after the end opens a worker anew")
  workers[1].answered(ready)
  deepStrictEqual(workers[1].sent, [startOf({session: 2})], "with a number of its own, and nothing held from before")
  workers[0].answered(ready)
  workers[0].answered(stateOf({session: 2, state: "stale"}))
  workers[0].failed({message: "late", stack: ""})
  deepStrictEqual(second.heard, [], "a worker that was ended is heard no more")
  strictEqual(workers[1].isTerminated, false, "and ends no other")
}

// Each failure ends the worker and tells every session once.
const failures = [
  {name: "an error in the worker", reason: FailureReason.crashed, fail({workers}) { workers[0].failed({message: "no script", stack: ""}) }},
  {name: "a failure the worker names", reason: FailureReason.crashed, fail({workers}) { workers[0].answered({kind: AnswerKind.failed, err: {message: "no module", stack: ""}}) }},
  {name: "no first state in time", reason: FailureReason.silent, fail({fire}) { fire() }},
  {name: "too many messages unanswered", reason: FailureReason.overrun, fail({first}) {
    for (let count = 0; count < MESSAGE_WAITING_COUNT_MAX; count += 1) {
      first.session.act(add)
    }
  }}
]

for (const {name, reason, fail} of failures) {
  const context = harness()
  const {start, workers, timers, reports} = context
  const first = start()
  const second = start()
  fail({...context, first})
  strictEqual(workers[0].isTerminated, true, `the worker is ended: ${name}`)
  deepStrictEqual(first.heard, ["failure"], `the session is told: ${name}`)
  deepStrictEqual(second.heard, ["failure"], `so is the other: ${name}`)
  deepStrictEqual(reports, [reason], `it is reported once: ${name}`)
  strictEqual(timers.size, 0, `nothing waits any more: ${name}`)
  first.session.act(add)
  first.session.destroy()
  strictEqual(workers.length, 1, `calls on a failed session do nothing: ${name}`)
  const retried = start({level: "easy", stored: "progress"})
  workers[1].answered(ready)
  deepStrictEqual(workers[1].sent, [startOf({session: 3, options: {level: "easy", stored: "progress"}})], `a new start opens a worker anew: ${name}`)
  workers[1].answered(stateOf({session: 3, state: "again"}))
  deepStrictEqual(retried.heard, [{state: "again"}], `and is heard: ${name}`)
}

// A game started again from its own failure callback.
{
  const {link, workers} = harness()
  const heard = []

  function begin() {
    return link.start({game, options: {}, onState(state) { heard.push(state) }, onStore: ignore, onFailure() { begin() }})
  }

  begin()
  workers[0].failed({message: "no script", stack: ""})
  strictEqual(workers.length, TWO_WORKERS, "a retry inside the callback opens a worker anew")
  strictEqual(workers[1].isTerminated, false, "which goes on")
  workers[1].answered(ready)
  workers[1].answered(stateOf({session: 2, state: "again"}))
  deepStrictEqual(heard, ["again"], "and is heard")
}

// The bound counts what is unanswered, not what was sent.
{
  const {start, workers, reports} = harness()
  const {session} = start()
  const [worker] = workers
  worker.answered(ready)
  worker.answered(received)

  for (let count = 0; count < MESSAGE_WAITING_COUNT_MAX * FULL_ROUNDS; count += 1) {
    session.act(add)
    worker.answered(received)
  }

  deepStrictEqual(reports, [], "a worker that answers takes any number of messages")
}

// A start that finds the bound reached replaces the worker.
{
  const {start, workers} = harness()
  const first = start()

  for (let count = 1; count < MESSAGE_WAITING_COUNT_MAX; count += 1) {
    first.session.act(add)
  }

  deepStrictEqual(first.heard, [], "the bound itself is allowed")
  const second = start()
  deepStrictEqual(first.heard, ["failure"], "the session before is told")
  deepStrictEqual(second.heard, [], "the one that starts is not")
  strictEqual(workers.length, TWO_WORKERS, "and has a worker of its own")
}

// A worker that cannot be opened leaves nothing behind.
{
  const timers = new Set()

  function refuseToOpen() {
    throw new AssertionError("no address")
  }

  const link = createGamesLink({
    openWorker: refuseToOpen,
    setTimer() { timers.add("timer") },
    clearTimer: ignore,
    reportFailure: ignore
  })
  const options = {game, options: {}, onState: ignore, onStore: ignore, onFailure: ignore}
  throws(() => link.start(options), /no address/, "the start throws")
  throws(() => link.start(options), /no address/, "and so does the next one")
  strictEqual(timers.size, 0, "no session waits")
}

// Answers no worker gives.
{
  const {start, workers} = harness()
  start()
  const [worker] = workers
  throws(() => worker.answered(received), AssertionError, "a receipt for a message not sent")
  worker.answered(ready)
  throws(() => worker.answered(ready), AssertionError, "a second ready")
  throws(() => worker.answered({kind: "shuffle"}), AssertionError, "an answer of unknown kind")
}

console.log("games link: all cases pass")
