// A page of the high scores for their checks: the pure state over the kept scores of
// a real `unsentScores`, in a storage that windows share and that can refuse a write.
// It carries out each effect on those scores as the event says, runs the one timer by
// a clock that the check moves, and holds, at every step, the rules that are so of any
// state and any event.

import {ok, strictEqual} from "node:assert/strict"
import {unreachable} from "../../assets/js/core/assert.js"
import {FinishKind, HighScoreList} from "../../assets/js/games_messages.js"
import {FocusKind, LinkKind, SILENCE_MS_MAX, ViewEffectKind, ViewEventKind, focusTargetOf, offeredListsOf, shownOf, startedPage, transition} from "../../assets/js/high_scores_state.js"
import {NO_TEXT} from "../../assets/js/high_scores_text.js"
import {openUnsentScores} from "../../assets/js/high_scores_unsent.js"
import {StorageKey, openStoredSettings} from "../../assets/js/stored_settings.js"

export const lists = Object.freeze(Object.values(HighScoreList))
export const ROW_COUNT = 10
export const INITIALS = "ADA"
export const OTHER_INITIALS = "BOB"
export const NEVER_MS = Infinity
// A score between the third row and the fourth of ten rows from 100 on, 10 apart.
export const SCORE = 125

const ENTRY_ID_LENGTH = 32
const HEXADECIMAL_RADIX = 16
const SENTENCE_END = "."
// More timers than any wait of a check has.
const WAKE_COUNT_MAX = 100
const NO_VALUE = null
const keptChanges = Object.freeze([ViewEffectKind.give, ViewEffectKind.drop, ViewEffectKind.take])

export function idOf(number) {
  return number.toString(HEXADECIMAL_RADIX).padStart(ENTRY_ID_LENGTH, "0")
}

export function idsFrom(first) {
  let number = first

  return function next() {
    number += 1
    return idOf(number)
  }
}

export class Clock {
  constructor() {
    this.nowMs = 0
  }

  moveTo(atMs) {
    this.nowMs = Math.max(this.nowMs, atMs)
  }
}

export class BrowserStorage {
  constructor() {
    this.isFull = false
    this.values = new Map()
  }

  getItem(key) {
    if (this.values.has(key)) {
      return this.values.get(key)
    }

    return NO_VALUE
  }

  setItem(key, text) {
    if (this.isFull) {
      throw new Error("quota exceeded")
    }

    this.values.set(key, text)
  }

  removeItem(key) {
    this.values.set(key, NO_VALUE)
  }

  // The unsent scores as the stored text itself has them.
  unsentScores() {
    const text = this.getItem(StorageKey.highScores)

    if (text === NO_VALUE) {
      return {}
    }

    return JSON.parse(text).unsent
  }
}

export function unsentOver({storage, ids}) {
  const warnings = []
  const settings = openStoredSettings({
    storage() {
      if (storage === NO_VALUE) {
        throw new Error("storage blocked")
      }

      return storage
    },
    warn(description) { warnings.push(description) }
  })
  return openUnsentScores({settings, drawEntryId: ids})
}

export function isKeptChange({kind}) {
  return keptChanges.includes(kind)
}

function isAnnouncement({kind}) {
  return kind === ViewEffectKind.announce
}

function isWords(text) {
  return text !== NO_TEXT
}

function isMarked({markText}) {
  return isWords(markText)
}

function frozen(value) {
  const isObject = typeof value === "object" && value !== null
  const isOpen = isObject && !Object.isFrozen(value)

  if (isOpen) {
    Object.freeze(value)

    for (const field of Object.values(value)) {
      frozen(field)
    }
  }

  return value
}

// What a screen reader has to hear of what is shown, a text each.
function linesShown(shown) {
  const {entry} = shown
  const lines = [shown.captionText, shown.outcomeText, shown.noteText, shown.messageText]

  if (entry !== null) {
    lines.push(entry.resultText, entry.placeText)

    if (entry.isRefused) {
      lines.push(entry.hintText)
    }
  }

  return lines.filter(isWords)
}

export function pageOver({storage = new BrowserStorage(), ids = idsFrom(0), clock = new Clock()} = {}) {
  const unsent = unsentOver({storage, ids})
  let timerAtMs = NEVER_MS
  let state = startedPage({atMs: clock.nowMs, kept: keptNow()})
  let heardLines = []

  function keptNow() {
    return {unsent: unsent.read(), isStored: unsent.isStored()}
  }

  function carryOut(effect) {
    const {kind, list, entryId, afterMs} = effect

    switch (kind) {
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
        ok(Number.isSafeInteger(afterMs), `a timer of whole milliseconds: ${afterMs}`)
        ok(afterMs >= 0, `and of no less than none: ${afterMs}`)
        timerAtMs = clock.nowMs + afterMs
        break
      case ViewEffectKind.read:
      case ViewEffectKind.send:
        strictEqual(state.link, LinkKind.live, `${kind} is for a live page`)
        break
      case ViewEffectKind.focus:
      case ViewEffectKind.goBack:
        ok(state.isOpen, `${kind} is for an open screen`)
        break
      case ViewEffectKind.announce:
        break
      default:
        unreachable(kind, `an effect of unknown kind: ${kind}`)
    }
  }

  function dispatch(event) {
    const whole = {...event, atMs: clock.nowMs, kept: keptNow()}
    const next = transition({state: frozen(state), event: frozen(whole)})
    ;({state} = next)

    for (const effect of next.effects) {
      carryOut(effect)
    }

    return next.effects
  }

  // What is said is on the screen, and what is new on the screen is said.
  function hear(effects) {
    const said = effects.filter(isAnnouncement)
    let lines = []
    let text = NO_TEXT
    ok(said.length <= 1, "one announcement for an event")

    for (const announcement of said) {
      ({text} = announcement)
    }

    if (state.isOpen) {
      const shown = shownOf(state)
      lines = linesShown(shown)
    }

    let rest = text

    for (const line of lines) {
      ok(heardLines.includes(line) || text.includes(line), `a new line is said: ${line}`)
      rest = rest.replace(line, NO_TEXT)
    }

    const unshown = rest.replaceAll(SENTENCE_END, NO_TEXT)
    strictEqual(unshown.trim(), NO_TEXT, `nothing is said that is not shown: ${text}`)
    heardLines = lines
  }

  function holdRules() {
    const {entry, messageText, rows, isRetryOffered} = shownOf(state)
    const isWaiting = state.sends.length > 0 || state.readAtMs !== NEVER_MS
    let rowCount = 0
    const isListShown = entry === null && messageText === NO_TEXT

    if (isListShown) {
      rowCount = ROW_COUNT
    }

    strictEqual(rows.length, rowCount, "ten rows, or the field, or why there is no list")
    const target = focusTargetOf(state)
    strictEqual(target === FocusKind.field, entry !== null, `the field has focus where it is shown: ${target}`)

    if (target === FocusKind.ownRow) {
      strictEqual(rows.filter(isMarked).length, 1, "the rider's own row has focus where it is shown")
    }

    if (isWaiting) {
      ok(timerAtMs <= clock.nowMs + SILENCE_MS_MAX, "what waits for the server ends by itself")
    }

    if (isRetryOffered) {
      strictEqual(state.link, LinkKind.live, "there is something to try")
    }
  }

  function act(event) {
    const effects = Array.from(dispatch(event))

    if (effects.some(isKeptChange)) {
      for (const effect of dispatch({kind: ViewEventKind.keptChanged})) {
        strictEqual(isKeptChange(effect), false, "a change of what is kept asks for no other")
        effects.push(effect)
      }
    }

    hear(effects)
    holdRules()
    return effects
  }

  // The timer runs out: none runs until an effect starts one.
  function wake() {
    timerAtMs = NEVER_MS
    return act({kind: ViewEventKind.woke})
  }

  return {
    storage,
    unsent,
    act,
    wake,
    state: () => state,
    shown: () => shownOf(state),
    focusTarget: () => focusTargetOf(state),
    offeredLists: () => offeredListsOf(state),
    timerAtMs: () => timerAtMs,

    // `ms` go by, with the timer as it comes due.
    pass(ms) {
      const untilMs = clock.nowMs + ms
      const effects = []
      let wakeCount = 0

      while (timerAtMs <= untilMs) {
        wakeCount += 1
        ok(wakeCount <= WAKE_COUNT_MAX, "a timer that runs out leads on")
        clock.moveTo(timerAtMs)

        for (const effect of wake()) {
          effects.push(effect)
        }
      }

      clock.moveTo(untilMs)
      return effects
    },

    finish({list = HighScoreList.solitaire, score = SCORE, finishId = `${list} ${score}`} = {}) {
      unsent.note({kind: FinishKind.finished, finishId, list, score})
      return act({kind: ViewEventKind.finished})
    }
  }
}
