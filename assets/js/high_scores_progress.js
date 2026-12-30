// What this browser keeps of the high scores: for each list the scores that are
// not in it yet, and the ids of the finishes noted last. Everything here is pure:
// what storage holds, a finish, an answer, and each new entry id are handed in.
//
// A list keeps at most two scores. One is `open`, the best finish that waits for
// the rider's initials. The other is `given`: the rider has given its initials
// and was told that it is kept, so nothing takes its place or drops it but an
// answer that settles it. It is sent again under the same entry id until then,
// and while it waits its list takes no other initials.
//
// The scores are `{unsent, noted}`, each an object with every list's name.
// `unsent` holds `{open, given}`, each `{finishId, entryId, score}` or `null`, and
// a given one its `initials` too. `noted` holds the finish ids, the oldest first.

import {assertCondition} from "#core/assert.js"
import {FinishKind, HighScoreList} from "./games_messages.js"

/** The version of the stored value's shape. */
export const SCORES_VERSION = 1

/** The highest score of any list, which is the most the server reads. */
export const SCORE_MAX = 360_000

/** How many finish ids each list remembers, so a finish that is told of again is known. */
export const NOTED_COUNT_MAX = 20

/** The longest finish id that is kept. A deal of cards, the longest a game gives, has 52 characters. */
export const FINISH_ID_LENGTH_MAX = 64

/** The longest text that is read as a stored value, more than any value written here has. */
export const TEXT_LENGTH_MAX = 65_536

/**
 * The kinds of what a change did:
 *
 * - Of a finish: `opened`, it is the list's open score now; `outdone`, the open
 *   score is as good; `seen`, it was noted before; `unfit`, no list takes it.
 * - Of initials: `given`, with `sending`, the score as `high-scores:add` takes it;
 *   `waiting`, the list's given score is not answered yet.
 * - Of a skip: `dropped`.
 * - Of an answer: `settled`, the given score is gone; `reopened`, its initials are
 *   refused, and the better of it and the open score is open; `kept`, it is to
 *   be sent again.
 * - `unknown`: the score named is not there, or not in that place any more.
 */
export const HighScoreChangeKind = Object.freeze({
  opened: "opened",
  outdone: "outdone",
  seen: "seen",
  unfit: "unfit",
  given: "given",
  waiting: "waiting",
  dropped: "dropped",
  settled: "settled",
  reopened: "reopened",
  kept: "kept",
  unknown: "unknown"
})

/** The kinds of the server's replies and answers to a score, under its names. */
export const HighScoreAnswerKind = Object.freeze({
  received: "received",
  busy: "busy",
  unavailable: "unavailable",
  refused: "refused",
  entered: "entered",
  notEntered: "notEntered"
})

/** The one reason of a refusal that the rider can mend, under the server's name. */
export const HighScoreRefusal = Object.freeze({initials: "initials"})

const lists = Object.freeze(Object.values(HighScoreList))
const countedLists = Object.freeze([HighScoreList.trainSnake, HighScoreList.blackjack])
const ENTRY_ID_PATTERN = /^[0-9a-f]{32}$/
const INITIALS_PATTERN = /^[A-Z]{3}$/
const NONE_UNSENT = Object.freeze({open: null, given: null})

/** The scores of a browser that keeps none. */
export const NO_SCORES = Object.freeze(scoresFrom({unsent: {}, noted: {}}))

function isObject(value) {
  return typeof value === "object" && value !== null
}

/** Whether `value`, of any kind, is a score that some list takes. */
export function isScore(value) {
  const isPositive = Number.isSafeInteger(value) && value >= 1
  return isPositive && value <= SCORE_MAX
}

function isFinishId(value) {
  const isWritten = typeof value === "string" && value !== ""
  return isWritten && value.length <= FINISH_ID_LENGTH_MAX
}

function matches({value, pattern}) {
  return typeof value === "string" && pattern.test(value)
}

/** Whether `value`, of any kind, is three letters from A to Z. */
export function isInitials(value) {
  return matches({value, pattern: INITIALS_PATTERN})
}

// Whether `value`, of any shape, holds what an open score does.
function isOpenScore(value) {
  if (!isObject(value)) {
    return false
  }

  const {finishId, entryId, score} = value
  const checks = [isFinishId(finishId), matches({value: entryId, pattern: ENTRY_ID_PATTERN}), isScore(score)]
  return !checks.includes(false)
}

function isGivenScore(value) {
  return isOpenScore(value) && isInitials(value.initials)
}

function unsentFrom(value) {
  if (!isObject(value)) {
    return NONE_UNSENT
  }

  const unsent = {open: null, given: null}

  if (isOpenScore(value.open)) {
    const {finishId, entryId, score} = value.open
    unsent.open = {finishId, entryId, score}
  }

  if (isGivenScore(value.given)) {
    const {finishId, entryId, score, initials} = value.given
    unsent.given = {finishId, entryId, score, initials}
  }

  return unsent
}

function notedFrom(value) {
  if (!Array.isArray(value)) {
    return []
  }

  const ids = value.filter(isFinishId)
  return ids.slice(-NOTED_COUNT_MAX)
}

// The scores in two objects of any shape, with what is no score left out.
function scoresFrom({unsent, noted}) {
  const scores = {unsent: {}, noted: {}}

  for (const list of lists) {
    scores.unsent[list] = unsentFrom(unsent[list])
    scores.noted[list] = notedFrom(noted[list])
  }

  return scores
}

function objectOf(value) {
  if (isObject(value)) {
    return value
  }

  return {}
}

// The object `text` writes, one with nothing in it where the text is not JSON,
// writes no object, or is too long to be one written here.
function valueOf(text) {
  if (text.length > TEXT_LENGTH_MAX) {
    return {}
  }

  try {
    const value = JSON.parse(text)
    return objectOf(value)
  } catch {
    return {}
  }
}

/**
 * What `text`, the stored text or `null`, holds: `{scores, isWritable}`. A part
 * that is damaged is left out, and a value that is none reads as `NO_SCORES`.
 * A later version's value is not writable, since a later release reads it.
 */
export function storedScoresOf(text) {
  if (text === null) {
    return {scores: NO_SCORES, isWritable: true}
  }

  const {version, unsent, noted} = valueOf(text)

  if (version !== SCORES_VERSION) {
    const isLater = Number.isSafeInteger(version) && version > SCORES_VERSION
    return {scores: NO_SCORES, isWritable: !isLater}
  }

  return {scores: scoresFrom({unsent: objectOf(unsent), noted: objectOf(noted)}), isWritable: true}
}

/** The text that stores `scores`. */
export function textOfScores({unsent, noted}) {
  return JSON.stringify({version: SCORES_VERSION, unsent, noted})
}

/** Whether `score` is better than `other` in `list`: fewer seconds, or more riders or chips. */
export function isBetterScore({list, score, other}) {
  if (countedLists.includes(list)) {
    return score > other
  }

  return score < other
}

function unchanged({scores, kind}) {
  return {scores, outcome: {kind}}
}

function withUnsent({scores, list, unsent}) {
  return {...scores, unsent: {...scores.unsent, [list]: unsent}}
}

/**
 * The change that `finish`, a finish of `FinishKind.finished`, makes to `scores`.
 * It is the list's open score where there is none or it is better, under
 * `entryId`, and its id is noted either way.
 */
export function finishNoted({scores, finish, entryId}) {
  assertCondition(finish.kind === FinishKind.finished, `high scores: a finish that is noted: ${String(finish.kind)}`)
  assertCondition(ENTRY_ID_PATTERN.test(entryId), "high scores: an entry id is 32 hexadecimal digits")
  const {finishId, list, score} = finish
  const checks = [lists.includes(list), isFinishId(finishId), isScore(score)]

  if (checks.includes(false)) {
    return unchanged({scores, kind: HighScoreChangeKind.unfit})
  }

  const ids = scores.noted[list]

  if (ids.includes(finishId)) {
    return unchanged({scores, kind: HighScoreChangeKind.seen})
  }

  const noted = {...scores.noted, [list]: [...ids, finishId].slice(-NOTED_COUNT_MAX)}
  const {open, given} = scores.unsent[list]
  const isOpened = open === null || isBetterScore({list, score, other: open.score})

  if (!isOpened) {
    return {scores: {...scores, noted}, outcome: {kind: HighScoreChangeKind.outdone}}
  }

  const next = withUnsent({scores, list, unsent: {open: {finishId, entryId, score}, given}})
  return {scores: {...next, noted}, outcome: {kind: HighScoreChangeKind.opened}}
}

/**
 * The change that `initials`, three letters from A to Z, make to `scores`, for
 * the open score of `list` under `entryId`: it is given, unless the list has a
 * given score already.
 */
export function initialsGiven({scores, list, entryId, initials}) {
  assertCondition(isInitials(initials), "high scores: initials are three letters from A to Z")
  const {open, given} = scores.unsent[list]
  const isOpen = open !== null && open.entryId === entryId

  if (!isOpen) {
    return unchanged({scores, kind: HighScoreChangeKind.unknown})
  }

  if (given !== null) {
    return unchanged({scores, kind: HighScoreChangeKind.waiting})
  }

  const sending = {entryId, list, score: open.score, initials}
  const next = withUnsent({scores, list, unsent: {open: null, given: {...open, initials}}})
  return {scores: next, outcome: {kind: HighScoreChangeKind.given, sending}}
}

/** The change that dropping the open score of `list` under `entryId` makes to `scores`. */
export function openDropped({scores, list, entryId}) {
  const {open, given} = scores.unsent[list]
  const isOpen = open !== null && open.entryId === entryId

  if (!isOpen) {
    return unchanged({scores, kind: HighScoreChangeKind.unknown})
  }

  return {scores: withUnsent({scores, list, unsent: {open: null, given}}), outcome: {kind: HighScoreChangeKind.dropped}}
}

// What `answer` does to the score it is for. An answer of a kind that is not
// known here settles nothing, and a refusal whose reason is not known is one
// that the same score would meet again.
function changeKindOf({kind, reason}) {
  switch (kind) {
    case HighScoreAnswerKind.entered:
    case HighScoreAnswerKind.notEntered:
      return HighScoreChangeKind.settled
    case HighScoreAnswerKind.refused:
      if (reason === HighScoreRefusal.initials) {
        return HighScoreChangeKind.reopened
      }

      return HighScoreChangeKind.settled
    default:
      return HighScoreChangeKind.kept
  }
}

// The open score once the initials of `given` are refused: `given`, or `open` where
// that is better. It takes a new entry id, so a late refusal of its first
// initials, which another window can be sent, is not one of the initials given
// next.
function reopenedFrom({list, open, given, nextEntryId}) {
  const {finishId, score} = given
  const isOpenBetter = open !== null && isBetterScore({list, score: open.score, other: score})

  if (isOpenBetter) {
    return open
  }

  return {finishId, entryId: nextEntryId, score}
}

/**
 * The change that `answer`, `{kind, reason}`, a reply or an answer of the server,
 * makes to `scores`. `list` and `entryId` name the score it is for, and only a
 * given score under that very id is changed. `nextEntryId` is the one it takes
 * where its initials are refused.
 */
export function scoreAnswered({scores, list, entryId, answer, nextEntryId}) {
  assertCondition(ENTRY_ID_PATTERN.test(nextEntryId), "high scores: an entry id is 32 hexadecimal digits")

  if (!lists.includes(list)) {
    return unchanged({scores, kind: HighScoreChangeKind.unknown})
  }

  const {open, given} = scores.unsent[list]
  const isGiven = given !== null && given.entryId === entryId

  if (!isGiven) {
    return unchanged({scores, kind: HighScoreChangeKind.unknown})
  }

  const kind = changeKindOf(answer)

  if (kind === HighScoreChangeKind.kept) {
    return unchanged({scores, kind})
  }

  if (kind === HighScoreChangeKind.settled) {
    return {scores: withUnsent({scores, list, unsent: {open, given: null}}), outcome: {kind}}
  }

  const reopened = reopenedFrom({list, open, given, nextEntryId})
  return {scores: withUnsent({scores, list, unsent: {open: reopened, given: null}}), outcome: {kind}}
}

/** The given scores of `scores`, each as `high-scores:add` takes it. */
export function givenScoresOf({unsent}) {
  const sendings = []

  for (const list of lists) {
    const {given} = unsent[list]

    if (given !== null) {
      const {entryId, score, initials} = given
      sendings.push({entryId, list, score, initials})
    }
  }

  return sendings
}
