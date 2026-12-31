// The high scores of the page as they run, from its start to its end: this module
// holds their state and their one timer, brings each event its time and the scores
// that are kept, and carries out the effects. What each event does is worked out by
// the pure transition.
//
// What the effects need of the page is handed in. The host is the hook of the list of
// games that is mounted now, through which every event of the server goes, and which
// is told what the Games tab offers. The screen is the view, once the window has
// opened on it.

import {GameName, HighScoreList} from "./games_messages.js"
import {HighScoreChangeKind, NO_SCORES} from "./high_scores_progress.js"
import {
  LinkKind,
  NO_FINISH_SHOWN,
  ViewEffectKind,
  ViewEventKind,
  finishShownOf,
  isKeptChange,
  isTimerNeeded,
  offeredListsOf,
  startedPage,
  transition
} from "./high_scores_state.js"
import {unsentScores} from "./high_scores_unsent.js"
import {assertCondition, unreachable} from "#core/assert.js"

/** The name of the high scores among the sessions of the games' window. */
export const HIGH_SCORES_NAME = "high-scores"

/** The DOM event on the window that asks for the high scores, whose detail is what `openHighScores` takes. */
export const OPEN_EVENT_NAME = "gobusgo:high-scores-open"

const READ_EVENT_NAME = "high-scores:read"
const ADD_EVENT_NAME = "high-scores:add"

// More events than one event can bring with it.
const WAITING_COUNT_MAX = 100

const {sudoku, trainSnake, solitaire, blackjack} = GameName
const gameNames = Object.freeze({
  [HighScoreList.sudokuEasy]: sudoku,
  [HighScoreList.sudokuMedium]: sudoku,
  [HighScoreList.sudokuHard]: sudoku,
  [HighScoreList.trainSnake]: trainSnake,
  [HighScoreList.solitaire]: solitaire,
  [HighScoreList.blackjack]: blackjack
})

const NO_TIMER = null
const KEPT_CHANGED = Object.freeze({kind: ViewEventKind.keptChanged})

function doNothing() {
  // There is no hook or no screen to do it.
}

const NO_HOST = Object.freeze({
  readLink: () => LinkKind.offline,
  isServed: () => false,
  push: doNothing,
  showScores: doNothing,
  showGame: doNothing,
  isScoresShown: () => false,
  offer: doNothing
})
const NO_SCREEN = Object.freeze({draw: doNothing, say: doNothing, focus: doNothing})

/**
 * Opens the games' window on the high scores: at `list`, or at the one shown last
 * where that is `null`, and with a way back to the finished game of the list where
 * the rider comes from it.
 */
export function openHighScores({list, isFromGame}) {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT_NAME, {detail: {list, isFromGame}}))
}

/**
 * The high scores of a page over `unsentScores`, with `now`, the page's clock, and
 * its `timers`: `timers.start({callback, afterMs})` returns what `timers.stop` takes.
 *
 * A host is `{readLink, isServed, push, showScores, showGame, isScoresShown,
 * offer}`: the `LinkKind` of the page; whether the server of the page knows the high
 * scores, on a page that is not live too; a push as `pageEvents` takes it; the window
 * opened on the high scores or on the game named; whether it is open on the high
 * scores; and the lists of `offeredListsOf`, handed over at each state that is drawn.
 *
 * A screen is `{draw, say, focus}`: what `shownOf` gives for a state, words for a
 * screen reader, and focus on the target of the state drawn last.
 */
export function createHighScores({unsentScores: unsent, now, timers}) {
  const waiting = []
  const watchers = new Set()
  let state = startedPage({atMs: now(), kept: {unsent: NO_SCORES.unsent, isStored: true}})
  let host = NO_HOST
  let screen = NO_SCREEN
  let timer = NO_TIMER
  let isRunning = false

  // What comes while an event is carried out, by an effect of its own, waits until
  // that is done.
  function send(event) {
    waiting.push(event)
    assertCondition(waiting.length <= WAITING_COUNT_MAX, `high scores: ${waiting.length} events wait`)

    if (isRunning) {
      return
    }

    isRunning = true

    try {
      while (waiting.length > 0) {
        const next = waiting.shift()
        followLink()
        settle(next)
      }
    } finally {
      isRunning = false
    }
  }

  function followLink() {
    const link = host.readLink()

    if (link !== state.link) {
      settle({kind: ViewEventKind.linked, link})
    }
  }

  function settle(event) {
    const effects = follow(event)

    if (effects.some(isKeptChange)) {
      follow(KEPT_CHANGED)
    }
  }

  // The state between a change of what is kept and the `keptChanged` after it is not
  // drawn, since it still has the scores as they were.
  function follow(event) {
    const kept = {unsent: unsent.read(), isStored: unsent.isStored()}
    const step = transition({state, event: {...event, atMs: now(), kept}})
    state = step.state

    if (!step.effects.some(isKeptChange)) {
      screen.draw(state)
      host.offer(offeredListsOf(state))

      for (const watcher of watchers) {
        watcher()
      }
    }

    for (const effect of step.effects) {
      applyEffect(effect)
    }

    if (!isTimerNeeded(state)) {
      stopTimer()
    }

    return step.effects
  }

  function applyEffect(effect) {
    const {kind, list, entryId} = effect

    switch (kind) {
      case ViewEffectKind.read:
        readLists(effect.number)
        break
      case ViewEffectKind.send:
        sendScore(effect.sending)
        break
      case ViewEffectKind.give:
        unsent.giveInitials({list, entryId, initials: effect.initials})
        break
      case ViewEffectKind.drop:
        unsent.drop({list, entryId})
        break
      case ViewEffectKind.take:
        unsent.takeAnswer({list, entryId, answer: effect.answer})
        break
      case ViewEffectKind.startTimer:
        startTimer(effect.afterMs)
        break
      case ViewEffectKind.announce:
        screen.say(effect.text)
        break
      case ViewEffectKind.focus:
        screen.focus()
        break
      case ViewEffectKind.goBack:
        host.showGame(gameNames[list])
        break
      default:
        unreachable(kind, "high scores: an effect of unknown kind")
    }
  }

  function readLists(number) {
    host.push({
      name: READ_EVENT_NAME,
      payload: {},
      onReply(reply) { send({kind: ViewEventKind.listsRead, number, reply}) }
    })
  }

  function sendScore(payload) {
    const {list, entryId} = payload
    host.push({
      name: ADD_EVENT_NAME,
      payload,
      onReply(reply) { send({kind: ViewEventKind.replied, list, entryId, reply}) }
    })
  }

  function stopTimer() {
    if (timer !== NO_TIMER) {
      timers.stop(timer)
      timer = NO_TIMER
    }
  }

  function startTimer(afterMs) {
    stopTimer()
    timer = timers.start({callback: wake, afterMs})
  }

  function wake() {
    timer = NO_TIMER
    send({kind: ViewEventKind.woke})
  }

  return Object.freeze({
    /** Hands the screen an `event` of its own, a press or a text typed. */
    send,

    /** Takes `next` as the host, whichever was there. */
    attach(next) {
      host = next
      send(KEPT_CHANGED)
    },

    /** Lets go of `previous`, unless another host has taken its place, as one can in the same task. */
    detach(previous) {
      if (host === previous) {
        host = NO_HOST
        queueMicrotask(() => { send(KEPT_CHANGED) })
      }
    },

    /** Reads again what the page can ask the server and what is kept, either of which can have changed. */
    follow() {
      send(KEPT_CHANGED)
    },

    /** Takes a pushed `high-scores:answer`. */
    takeAnswer(answer) {
      send({kind: ViewEventKind.answered, answer})
    },

    /** What `finishShownOf` gives of a finish now, or `NO_FINISH_SHOWN` on a page whose server knows no high scores. */
    finishShown({list, finishId}) {
      if (!host.isServed()) {
        return NO_FINISH_SHOWN
      }

      return finishShownOf({state, list, finishId})
    },

    /** Calls `watcher` at each state that is drawn. Returns the call that ends it. */
    watch(watcher) {
      watchers.add(watcher)
      return () => { watchers.delete(watcher) }
    },

    /** Notes the `finish` of a game, and returns the outcome of `unsentScores`. */
    note(finish) {
      const outcome = unsent.note(finish)

      if (outcome.kind === HighScoreChangeKind.opened) {
        send({kind: ViewEventKind.finished})
      }

      return outcome
    },

    /** Opens the window on the high scores, as `openHighScores` says. */
    open({list, isFromGame}) {
      host.showScores()

      if (screen !== NO_SCREEN) {
        send({kind: ViewEventKind.opened, list, isFromGame})
      }
    },

    /** Takes `next` as the screen, once the window shows it. */
    show(next) {
      screen = next
    },

    /** Closes the screen where the window has left it. A page that is hidden has not. */
    paused() {
      if (!host.isScoresShown()) {
        send({kind: ViewEventKind.closed})
      }
    },

    /** Closes the screen and lets go of it, as its session ends. */
    leave() {
      send({kind: ViewEventKind.closed})
      screen = NO_SCREEN
    }
  })
}

function startPageTimer({callback, afterMs}) {
  return window.setTimeout(callback, afterMs)
}

function stopPageTimer(timer) {
  window.clearTimeout(timer)
}

function pageNow() {
  return performance.now()
}

/** The high scores of this page. */
export const highScores = createHighScores({unsentScores, now: pageNow, timers: {start: startPageTimer, stop: stopPageTimer}})
