// The page's side of the games' worker: which worker is open, the sessions
// that play in it, and what is waiting for it. Everything here is pure: the
// worker, the clock, the timers, and the report of a failure are handed in.
//
// One worker serves every session. It is opened by the first start and ended
// with the last session, and any failure ends it with every session it
// played, so a start after a failure opens one anew.
//
// A session that ends stores what it did last: it is told of nothing more to
// draw and of no failure, but its values are still delivered until the worker
// answers its end, and the worker is kept that long, within a bound.

import {assertCondition, unreachable} from "#core/assert.js"
import {AnswerKind, GAME_ANSWER_MS_MAX, GAME_END_MS_MAX, GAME_START_MS_MAX, RequestKind} from "./games_messages.js"

/**
 * Why a worker was given up: it failed to load or threw, it gave a session no
 * first state, a message no answer, or the last end none in time, or it left too
 * many messages unanswered.
 */
export const FailureReason = Object.freeze({crashed: "crashed", silent: "silent", overrun: "overrun"})

/**
 * The most messages the worker leaves unanswered, those held until it is
 * ready included. It answers each in a few milliseconds, so this many means
 * that it is stuck; a rider's call is never dropped alone, since a lost pause
 * would leave the clock running.
 */
export const MESSAGE_WAITING_COUNT_MAX = 64

// The wait for an answer is this many timers, one after another. A page that was
// frozen and a computer that slept run the timer under way before they hear the
// answers that came meanwhile, and the timers after it hear them.
const ANSWER_TIMER_COUNT = 5
const ANSWER_TIMER_MS = Math.floor(GAME_ANSWER_MS_MAX / ANSWER_TIMER_COUNT)
// A timer that takes this long ran on a page that stood still, which says
// nothing of the worker.
const ANSWER_TIMER_LATE_MS = ANSWER_TIMER_MS + ANSWER_TIMER_MS

const LinkKind = Object.freeze({closed: "closed", loading: "loading", ready: "ready"})
const WaitKind = Object.freeze({over: "over", waiting: "waiting"})
const CLOSED = Object.freeze({kind: LinkKind.closed})
const WAIT_OVER = Object.freeze({kind: WaitKind.over})

function isLive({isEnding}) {
  return !isEnding
}

/**
 * The link to the worker `openWorker` opens. It is called with
 * `{answered, failed}`, which take each answer of the worker and the
 * `{message, stack}` of an error outside its answers, and returns
 * `{post, terminate}`. `now` gives the time in milliseconds and never goes back,
 * `setTimer` takes a callback and a delay in milliseconds and returns what
 * `clearTimer` takes, and `reportFailure` is given the `reason` and the `err` of
 * each failure, once.
 */
export function createGamesLink({openWorker, now, setTimer, clearTimer, reportFailure}) {
  // The sessions by number, each with its game, its callbacks, its wait for a
  // first state, and whether it is ending.
  const entries = new Map()
  let link = CLOSED
  let sessionNumberLast = 0

  function open() {
    const opened = {kind: LinkKind.loading, held: [], waitingCount: 0, answerWait: WAIT_OVER, endWait: WAIT_OVER}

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

  function dropWait(wait) {
    if (wait.kind === WaitKind.waiting) {
      clearTimer(wait.timer)
    }
  }

  function close() {
    dropWait(link.answerWait)
    dropWait(link.endWait)
    link.worker.terminate()
    link = CLOSED
  }

  // The sessions are told last, since a callback can start a game again.
  function fail({reason, err}) {
    const sessions = Array.from(entries.values())
    const failedEntries = sessions.filter(isLive)
    entries.clear()
    close()

    for (const entry of failedEntries) {
      dropWait(entry.wait)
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
      return
    }

    link.worker.post(request)

    if (link.waitingCount === 1) {
      awaitAnswer()
    }
  }

  // Waits for the answer to the oldest message, anew at each one answered, since
  // the worker takes them in order. While it loads, the wait of each session for
  // its first state is the bound.
  function awaitAnswer() {
    dropWait(link.answerWait)
    link.answerWait = WAIT_OVER

    if (link.waitingCount > 0) {
      setAnswerTimer(0)
    }
  }

  function setAnswerTimer(passedCount) {
    const setAtMs = now()
    const timer = setTimer(() => { passAnswerTimer({passedCount, setAtMs}) }, ANSWER_TIMER_MS)
    link.answerWait = {kind: WaitKind.waiting, timer}
  }

  function passAnswerTimer({passedCount, setAtMs}) {
    const isLate = now() - setAtMs >= ANSWER_TIMER_LATE_MS

    if (isLate) {
      setAnswerTimer(0)
      return
    }

    const passedCountNow = passedCount + 1

    if (passedCountNow < ANSWER_TIMER_COUNT) {
      setAnswerTimer(passedCountNow)
    } else {
      failSilentAnswer()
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

    awaitAnswer()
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
        awaitAnswer()
        break
      case AnswerKind.state:
        hearState(answer)
        break
      case AnswerKind.store:
        hearStore(answer)
        break
      case AnswerKind.ended:
        hearEnded(answer)
        break
      case AnswerKind.failed:
        fail({reason: FailureReason.crashed, err: answer.err})
        break
      default:
        unreachable(answer.kind, "games link: an answer of unknown kind")
    }
  }

  function hearState({session: number, state}) {
    if (hasLive(number)) {
      const entry = entries.get(number)
      dropWait(entry.wait)
      entries.set(number, {...entry, wait: WAIT_OVER})
      entry.onState(state)
    }
  }

  function hearStore({session: number, value, finish}) {
    if (entries.has(number)) {
      entries.get(number).onStore({value, finish})
    }
  }

  function hearEnded({session: number}) {
    entries.delete(number)

    if (entries.size === 0) {
      close()
    }
  }

  function failSilentStart() {
    fail({reason: FailureReason.silent, err: new Error(`no first state within ${GAME_START_MS_MAX} ms`)})
  }

  function failSilentEnd() {
    fail({reason: FailureReason.silent, err: new Error(`no answer to the last end within ${GAME_END_MS_MAX} ms`)})
  }

  function failSilentAnswer() {
    fail({reason: FailureReason.silent, err: new Error(`no answer to a message within ${GAME_ANSWER_MS_MAX} ms`)})
  }

  function hasLive(number) {
    return entries.has(number) && isLive(entries.get(number))
  }

  function act({number, action}) {
    if (hasLive(number)) {
      const {game} = entries.get(number)
      send({kind: RequestKind.act, game, session: number, action})
    }
  }

  // A session with no first state was never drawn, so there is nothing of it
  // to store and nothing to wait for.
  function destroy(number) {
    if (!hasLive(number)) {
      return
    }

    const entry = entries.get(number)
    dropWait(entry.wait)

    if (entry.wait.kind === WaitKind.waiting) {
      entries.delete(number)
    } else {
      entries.set(number, {...entry, isEnding: true})
    }

    if (entries.size === 0) {
      close()
      return
    }

    send({kind: RequestKind.end, game: entry.game, session: number})
    awaitLastEnd()
  }

  // A worker with a live session goes on for that session, so only the last
  // end needs a bound. The send before this can have found the worker stuck.
  function awaitLastEnd() {
    const sessions = Array.from(entries.values())
    const isOpen = link.kind !== LinkKind.closed
    const isLastEnd = isOpen && !sessions.some(isLive)

    if (isLastEnd) {
      dropWait(link.endWait)
      const timer = setTimer(failSilentEnd, GAME_END_MS_MAX)
      link.endWait = {kind: WaitKind.waiting, timer}
    }
  }

  return {
    /**
     * Starts a session of `game` with the game's `options` and returns it at
     * once, before the worker has answered. `onState` is given each state to
     * draw and `onStore` each `{value, finish}` to store, and `onFailure` is
     * called once where the worker is given up, which ends the session; the game
     * goes on by another start. None is called before this returns.
     *
     * A session is `{act, destroy}`: `act` sends what the rider did, an
     * action of the game's, and `destroy` ends it, after which `onStore`
     * alone is still called, for what the session did before its end. Both do
     * nothing on a session that has ended or failed.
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
      const timer = setTimer(failSilentStart, GAME_START_MS_MAX)
      entries.set(number, {game, onState, onStore, onFailure, wait: {kind: WaitKind.waiting, timer}, isEnding: false})
      dropWait(link.endWait)
      link.endWait = WAIT_OVER
      send({kind: RequestKind.start, game, session: number, options})
      return {
        act(action) { act({number, action}) },
        destroy() { destroy(number) }
      }
    }
  }
}
