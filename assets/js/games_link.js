// The page's side of the games' worker: which worker is open, the sessions
// that play in it, and what is waiting for it. Everything here is pure: the
// worker, the timers, and the report of a failure are handed in.
//
// One worker serves every session. It is opened by the first start and ended
// with the last session, and any failure ends it with every session it
// played, so a start after a failure opens one anew.

import {assertCondition, unreachable} from "#core/assert.js"
import {AnswerKind, GAME_START_MS_MAX, RequestKind} from "./games_messages.js"

/**
 * Why a worker was given up: it failed to load or threw, it gave a session
 * no first state in time, or it left too many messages unanswered.
 */
export const FailureReason = Object.freeze({crashed: "crashed", silent: "silent", overrun: "overrun"})

/**
 * The most messages the worker leaves unanswered, those held until it is
 * ready included. It answers each in a few milliseconds, so this many means
 * that it is stuck; a rider's call is never dropped alone, since a lost pause
 * would leave the clock running.
 */
export const MESSAGE_WAITING_COUNT_MAX = 64

const LinkKind = Object.freeze({closed: "closed", loading: "loading", ready: "ready"})
const WaitKind = Object.freeze({over: "over", waiting: "waiting"})
const CLOSED = Object.freeze({kind: LinkKind.closed})
const WAIT_OVER = Object.freeze({kind: WaitKind.over})

/**
 * The link to the worker `openWorker` opens. It is called with
 * `{answered, failed}`, which take each answer of the worker and the
 * `{message, stack}` of an error outside its answers, and returns
 * `{post, terminate}`. `setTimer` takes a callback and a delay in
 * milliseconds and returns what `clearTimer` takes, and `reportFailure` is
 * given the `reason` and the `err` of each failure, once.
 */
export function createGamesLink({openWorker, setTimer, clearTimer, reportFailure}) {
  // The live sessions by number, each with its game, its callbacks, and its
  // wait for a first state.
  const entries = new Map()
  let link = CLOSED
  let sessionNumberLast = 0

  function open() {
    const opened = {kind: LinkKind.loading, held: [], waitingCount: 0}

    // An ended worker can have answers under way, which are no longer heard.
    function answered(answer) {
      if (link === opened) {
        heard(answer)
      }
    }

    function failed(err) {
      if (link === opened) {
        fail({reason: FailureReason.crashed, err})
      }
    }

    opened.worker = openWorker({answered, failed})
    link = opened
  }

  function dropWait({wait}) {
    if (wait.kind === WaitKind.waiting) {
      clearTimer(wait.timer)
    }
  }

  function close() {
    link.worker.terminate()
    link = CLOSED
  }

  // The sessions are told last, since a callback can start a game again.
  function fail({reason, err}) {
    const failedEntries = Array.from(entries.values())
    entries.clear()
    close()

    for (const entry of failedEntries) {
      dropWait(entry)
    }

    reportFailure({reason, err})

    for (const entry of failedEntries) {
      entry.onFailure()
    }
  }

  function isFull() {
    return link.kind !== LinkKind.closed && link.waitingCount === MESSAGE_WAITING_COUNT_MAX
  }

  function failOverrun() {
    fail({reason: FailureReason.overrun, err: new Error(`${MESSAGE_WAITING_COUNT_MAX} messages are unanswered`)})
  }

  function send(request) {
    if (isFull()) {
      failOverrun()
      return
    }

    link.waitingCount += 1

    if (link.kind === LinkKind.loading) {
      link.held.push(request)
    } else {
      link.worker.post(request)
    }
  }

  function becomeReady() {
    assertCondition(link.kind === LinkKind.loading, "games link: the worker is ready twice")
    const {held} = link
    link.kind = LinkKind.ready
    link.held = []

    for (const request of held) {
      link.worker.post(request)
    }
  }

  function heard(answer) {
    switch (answer.kind) {
      case AnswerKind.ready:
        becomeReady()
        break
      case AnswerKind.received:
        assertCondition(link.kind === LinkKind.ready, "games link: a receipt from a worker that is not ready")
        assertCondition(link.waitingCount > 0, "games link: a receipt for no message")
        link.waitingCount -= 1
        break
      case AnswerKind.state:
        hearState(answer)
        break
      case AnswerKind.store:
        hearStore(answer)
        break
      case AnswerKind.failed:
        fail({reason: FailureReason.crashed, err: answer.err})
        break
      default:
        unreachable(answer.kind, "games link: an answer of unknown kind")
    }
  }

  function hearState({session: number, state}) {
    if (entries.has(number)) {
      const entry = entries.get(number)
      dropWait(entry)
      entries.set(number, {...entry, wait: WAIT_OVER})
      entry.onState(state)
    }
  }

  function hearStore({session: number, value}) {
    if (entries.has(number)) {
      entries.get(number).onStore(value)
    }
  }

  function failSilent() {
    fail({reason: FailureReason.silent, err: new Error(`no first state within ${GAME_START_MS_MAX} ms`)})
  }

  function act({number, action}) {
    if (entries.has(number)) {
      const {game} = entries.get(number)
      send({kind: RequestKind.act, game, session: number, action})
    }
  }

  function destroy(number) {
    if (!entries.has(number)) {
      return
    }

    const entry = entries.get(number)
    dropWait(entry)
    entries.delete(number)

    if (entries.size === 0) {
      close()
    } else {
      send({kind: RequestKind.end, game: entry.game, session: number})
    }
  }

  return {
    /**
     * Starts a session of `game` with the game's `options` and returns it at
     * once, before the worker has answered. `onState` is given each state to
     * draw and `onStore` each value to store, and `onFailure` is called once
     * where the worker is given up, which ends the session; the game goes on
     * by another start. None is called before this returns.
     *
     * A session is `{act, destroy}`: `act` sends what the rider did, an
     * action of the game's, and `destroy` ends it. Both do nothing on a
     * session that has ended or failed.
     */
    start({game, options, onState, onStore, onFailure}) {
      // A worker stuck on the messages of other sessions is replaced.
      if (isFull()) {
        failOverrun()
      }

      if (link.kind === LinkKind.closed) {
        open()
      }

      sessionNumberLast += 1
      const number = sessionNumberLast
      const timer = setTimer(failSilent, GAME_START_MS_MAX)
      entries.set(number, {game, onState, onStore, onFailure, wait: {kind: WaitKind.waiting, timer}})
      send({kind: RequestKind.start, game, session: number, options})
      return {
        act(action) { act({number, action}) },
        destroy() { destroy(number) }
      }
    }
  }
}
