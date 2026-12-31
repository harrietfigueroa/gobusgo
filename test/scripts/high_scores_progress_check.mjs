// Checks the finishes a browser keeps for the high score lists: the rules, over
// scores written out by hand, and their storage, over a double that windows
// share, that refuses a write, and that holds values damaged on purpose. The
// random part plays finishes, initials, skips, sends, answers that are late,
// repeated, and lost, and reloads, in one to three windows from written seeds,
// and compares what each window reads with a plain model after every step: no
// score with initials is lost, and none is offered twice. Run it with
// `node test/scripts/high_scores_progress_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual, fail, match, notStrictEqual, ok, strictEqual, throws} from "node:assert/strict"
import {readFileSync} from "node:fs"
import {AssertionError} from "../../assets/js/core/assert.js"
import {FinishKind, HighScoreList} from "../../assets/js/games_messages.js"
import {
  FINISH_ID_LENGTH_MAX,
  HighScoreAnswerKind,
  HighScoreChangeKind,
  HighScoreRefusal,
  NOTED_COUNT_MAX,
  NO_SCORES,
  SCORES_VERSION,
  SCORE_MAX,
  TEXT_LENGTH_MAX,
  finishNoted,
  initialsGiven,
  isBetterScore,
  openDropped,
  scoreAnswered,
  storedScoresOf,
  textOfScores
} from "../../assets/js/high_scores_progress.js"
import {drawEntryId, openUnsentScores} from "../../assets/js/high_scores_unsent.js"
import {RetiredStorageKey, StorageKey, openStoredSettings} from "../../assets/js/stored_settings.js"

const {sudokuEasy, sudokuMedium, sudokuHard, trainSnake, solitaire, blackjack} = HighScoreList
const lists = Object.values(HighScoreList)
const timedLists = [sudokuEasy, sudokuMedium, sudokuHard, solitaire]
const countedLists = [trainSnake, blackjack]
const ENTRY_ID_LENGTH = 32
const SERVER_LISTS_URL = new URL("../../lib/gobusgo/high_scores/lists.ex", import.meta.url)
const HEXADECIMAL_RADIX = 16
const INITIALS = "ADA"
const OTHER_INITIALS = "BOB"
const DRAWN_ID_COUNT = 200
const DRAWN_BYTE = 7
const DRAWN_BYTE_TEXT = "07"
const DRAWN_BYTE_COUNT = 16
// The numbers of the entry ids, and the scores, of the cases written by hand.
const FIRST_ENTRY = 1
const SECOND_ENTRY = 2
const THIRD_ENTRY = 3
const BESIDE_ENTRY = 5
const NEXT_ENTRY = 9
const DAMAGED_ENTRY = 1000
const LOWER_SCORE = 50
const SCORE = 100
const HIGHER_SCORE = 200

// The random part: how many plays in all, their steps, and what each step is,
// as so many of a hundred.
const PLAY_COUNT = 1200
const PLAY_STEP_COUNT = 250
const WINDOW_COUNT_MAX = 3
const PERCENT = 100
const FINISH_PERCENT = 25
const REPEAT_PERCENT = 34
const GIVE_PERCENT = 50
const DROP_PERCENT = 54
const SEND_PERCENT = 70
const DELIVER_PERCENT = 92
const DUPLICATE_ONE_IN = 6
const LOST_ONE_IN = 5
const REFUSED_WRITE_ONE_IN = 3
const PLAY_SCORE_MAX = 12
const DRAIN_ROUND_COUNT = 40
// How many times each kind of event is to come up at the least.
const EVENT_COUNT_MIN = 500
const DAMAGE_COUNT = 4000
const DAMAGE_LENGTH_MAX = 60
const REFUSING_PLAY_ONE_IN = 4
const PLAY_ENTRY_COUNT = 100_000

// A linear congruential generator, with the factors of Numerical Recipes, whose
// lowest bits repeat soonest.
const GENERATOR_FACTOR = 1_664_525
const GENERATOR_INCREMENT = 1_013_904_223
const LOW_BIT_COUNT = 8

function numbersFrom(seed) {
  let state = seed

  return function draw() {
    state = (Math.imul(state, GENERATOR_FACTOR) + GENERATOR_INCREMENT) >>> 0
    return state >>> LOW_BIT_COUNT
  }
}

function anyOf(items, draw) {
  return items[draw() % items.length]
}

function idOf(number) {
  return number.toString(HEXADECIMAL_RADIX).padStart(ENTRY_ID_LENGTH, "0")
}

function listOf({list}) {
  return list
}

function entryIdOf({entryId}) {
  return entryId
}

function finishIdAt(_, index) {
  return `finish ${index}`
}

function finishOf({finishId = "a finish", list = solitaire, score = SCORE} = {}) {
  return {kind: FinishKind.finished, finishId, list, score}
}

function noted({scores = NO_SCORES, entryId = idOf(FIRST_ENTRY), ...finish} = {}) {
  return finishNoted({scores, finish: finishOf(finish), entryId})
}

function withOpen(finish) {
  return noted(finish).scores
}

// Scores with one of `list` given, under the entry id 1.
function withGiven({list = solitaire, score = SCORE} = {}) {
  const scores = withOpen({list, score, finishId: "given"})
  return initialsGiven({scores, list, entryId: idOf(FIRST_ENTRY), initials: INITIALS}).scores
}

function answered({scores, list = solitaire, entryId = idOf(FIRST_ENTRY), nextEntryId = idOf(NEXT_ENTRY), ...answer}) {
  return scoreAnswered({scores, list, entryId, answer, nextEntryId})
}

// Which way each list counts.
for (const list of timedLists) {
  strictEqual(isBetterScore({list, score: 99, other: 100}), true, `${list}: less time is better`)
  strictEqual(isBetterScore({list, score: SCORE, other: 100}), false, `${list}: a tie is not`)
  strictEqual(isBetterScore({list, score: 101, other: 100}), false, `${list}: more time is not`)
}

for (const list of countedLists) {
  strictEqual(isBetterScore({list, score: 101, other: 100}), true, `${list}: more is better`)
  strictEqual(isBetterScore({list, score: SCORE, other: 100}), false, `${list}: a tie is not`)
  strictEqual(isBetterScore({list, score: 99, other: 100}), false, `${list}: fewer is not`)
}

deepStrictEqual([...timedLists, ...countedLists].sort(), Array.from(lists).sort(), "every list counts one way or the other")

// The lists, the way each counts, and the highest score are the server's.
{
  const rows = []
  const text = readFileSync(SERVER_LISTS_URL, "utf8")

  for (const [, list, better] of text.matchAll(/name: "([a-z-]+)",\s+better: :(lower|higher)/g)) {
    rows.push({list, better})
  }

  const names = Array.from(rows, listOf)
  deepStrictEqual(names, lists, "the lists have the server's names")

  for (const {list, better} of rows) {
    strictEqual(isBetterScore({list, score: 1, other: 2}), better === "lower", `${list} counts the server's way`)
  }

  const [, secondsMax] = /@seconds_max ([\d_]+)/.exec(text)
  const secondsMaxDigits = secondsMax.replaceAll("_", "")
  strictEqual(Number(secondsMaxDigits), SCORE_MAX, "the highest score is the server's")
}

// A finish over nothing, over a worse and a better one, and seen before.
for (const list of lists) {
  const isTimed = timedLists.includes(list)
  let better = HIGHER_SCORE
  let worse = LOWER_SCORE

  if (isTimed) {
    better = LOWER_SCORE
    worse = HIGHER_SCORE
  }

  const first = noted({list, finishId: "first"})
  deepStrictEqual(first.outcome, {kind: HighScoreChangeKind.opened}, `${list}: a first finish is open`)
  deepStrictEqual(first.scores.unsent[list], {open: {finishId: "first", entryId: idOf(FIRST_ENTRY), score: SCORE}, given: null}, `${list}: with its id, its entry id, and its score`)
  const beaten = noted({scores: first.scores, list, finishId: "second", score: better, entryId: idOf(SECOND_ENTRY)})
  deepStrictEqual(beaten.outcome, {kind: HighScoreChangeKind.opened}, `${list}: a better one is open`)
  deepStrictEqual(beaten.scores.unsent[list].open, {finishId: "second", entryId: idOf(SECOND_ENTRY), score: better}, `${list}: in place of the first`)

  for (const {name, score} of [{name: "a worse one", score: worse}, {name: "a tie", score: SCORE}]) {
    const outdone = noted({scores: first.scores, list, finishId: "second", score, entryId: idOf(SECOND_ENTRY)})
    deepStrictEqual(outdone.outcome, {kind: HighScoreChangeKind.outdone}, `${list}: ${name} is dropped`)
    deepStrictEqual(outdone.scores.unsent, first.scores.unsent, `${list}: ${name} leaves the first`)
    const again = noted({scores: outdone.scores, list, finishId: "second", score: better, entryId: idOf(THIRD_ENTRY)})
    deepStrictEqual(again, {scores: outdone.scores, outcome: {kind: HighScoreChangeKind.seen}}, `${list}: ${name} is noted all the same`)
  }

  const repeated = noted({scores: first.scores, list, finishId: "first", score: better, entryId: idOf(SECOND_ENTRY)})
  strictEqual(repeated.scores, first.scores, `${list}: a finish seen before changes nothing`)
  deepStrictEqual(repeated.outcome, {kind: HighScoreChangeKind.seen}, `${list}: and is told as such`)

  for (const other of lists.filter((name) => name !== list)) {
    deepStrictEqual(first.scores.unsent[other], {open: null, given: null}, `${list}: a finish leaves ${other} alone`)
    strictEqual(noted({scores: first.scores, list: other, finishId: "first"}).outcome.kind, HighScoreChangeKind.opened, `${list}: whose finishes have ids of their own: ${other}`)
  }
}

// A finish beside a score that waits for its answer.
{
  const scores = withGiven({score: SCORE})
  const beside = noted({scores, finishId: "better", score: LOWER_SCORE, entryId: idOf(SECOND_ENTRY)})
  deepStrictEqual(beside.scores.unsent[solitaire], {
    open: {finishId: "better", entryId: idOf(SECOND_ENTRY), score: LOWER_SCORE},
    given: {finishId: "given", entryId: idOf(FIRST_ENTRY), score: SCORE, initials: INITIALS}
  }, "a better finish is open beside a given score, which stays")
  const worse = noted({scores, finishId: "worse", score: HIGHER_SCORE, entryId: idOf(SECOND_ENTRY)})
  strictEqual(worse.scores.unsent[solitaire].open.score, HIGHER_SCORE, "and so is a worse one, since the place was free")
  const waiting = initialsGiven({scores: beside.scores, list: solitaire, entryId: idOf(SECOND_ENTRY), initials: OTHER_INITIALS})
  deepStrictEqual(waiting, {scores: beside.scores, outcome: {kind: HighScoreChangeKind.waiting}}, "a list with a given score takes no other initials")
  const settled = answered({scores: beside.scores, kind: HighScoreAnswerKind.entered})
  const next = initialsGiven({scores: settled.scores, list: solitaire, entryId: idOf(SECOND_ENTRY), initials: OTHER_INITIALS})
  strictEqual(next.outcome.kind, HighScoreChangeKind.given, "until that one is settled")
}

// The ids noted, the oldest forgotten first, each list's its own.
{
  let {scores} = noted({finishId: "oldest"})

  for (let index = 1; index < NOTED_COUNT_MAX; index += 1) {
    ({scores} = noted({scores, finishId: `finish ${index}`, score: HIGHER_SCORE}))
  }

  strictEqual(noted({scores, finishId: "oldest"}).outcome.kind, HighScoreChangeKind.seen, "a list remembers its last finishes")
  strictEqual(scores.noted[solitaire].length, NOTED_COUNT_MAX, "as many as it may")

  for (let index = 0; index < NOTED_COUNT_MAX; index += 1) {
    ({scores} = noted({scores, list: trainSnake, finishId: `run ${index}`}))
  }

  strictEqual(noted({scores, finishId: "oldest"}).outcome.kind, HighScoreChangeKind.seen, "however many another list has had since")
  ;({scores} = noted({scores, finishId: "one more", score: HIGHER_SCORE}))
  strictEqual(scores.noted[solitaire].length, NOTED_COUNT_MAX, "and no more than that")
  strictEqual(scores.noted[solitaire].includes("oldest"), false, "the oldest is forgotten first")
}

// Finishes that no list takes.
{
  const cases = [
    {name: "a score of none", finish: {score: 0}},
    {name: "a score past the most the server reads", finish: {score: SCORE_MAX + 1}},
    {name: "a fraction", finish: {score: 1.5}},
    {name: "a list that is none", finish: {list: "chess"}},
    {name: "the name of an object's own", finish: {list: "constructor"}},
    {name: "an empty id", finish: {finishId: ""}},
    {name: "an id too long to keep", finish: {finishId: "x".repeat(FINISH_ID_LENGTH_MAX + 1)}}
  ]

  for (const {name, finish} of cases) {
    deepStrictEqual(noted(finish), {scores: NO_SCORES, outcome: {kind: HighScoreChangeKind.unfit}}, `${name} is not kept`)
  }

  strictEqual(noted({score: 1}).outcome.kind, HighScoreChangeKind.opened, "the lowest score is")
  strictEqual(noted({score: SCORE_MAX}).outcome.kind, HighScoreChangeKind.opened, "and the highest")
  strictEqual(noted({finishId: "x".repeat(FINISH_ID_LENGTH_MAX)}).outcome.kind, HighScoreChangeKind.opened, "and the longest id")
}

// Initials.
{
  const scores = withOpen({score: SCORE, finishId: "won"})
  const {scores: next, outcome} = initialsGiven({scores, list: solitaire, entryId: idOf(FIRST_ENTRY), initials: INITIALS})
  deepStrictEqual(outcome, {kind: HighScoreChangeKind.given, sending: {entryId: idOf(FIRST_ENTRY), list: solitaire, score: SCORE, initials: INITIALS}}, "the score is ready to send, under the id it was noted with")
  deepStrictEqual(next.unsent[solitaire], {open: null, given: {finishId: "won", entryId: idOf(FIRST_ENTRY), score: SCORE, initials: INITIALS}}, "and waits for its answer")
  deepStrictEqual(initialsGiven({scores: next, list: solitaire, entryId: idOf(FIRST_ENTRY), initials: INITIALS}).outcome, {kind: HighScoreChangeKind.unknown}, "initials given twice are given once")
  deepStrictEqual(initialsGiven({scores, list: solitaire, entryId: idOf(SECOND_ENTRY), initials: INITIALS}), {scores, outcome: {kind: HighScoreChangeKind.unknown}}, "a score that is no longer open takes none")
  deepStrictEqual(initialsGiven({scores, list: trainSnake, entryId: idOf(FIRST_ENTRY), initials: INITIALS}), {scores, outcome: {kind: HighScoreChangeKind.unknown}}, "nor does another list")

  for (const initials of ["", "AD", "ADAM", "ada", "A1A", "ÅDA", "ADA\n", null]) {
    throws(() => initialsGiven({scores, list: solitaire, entryId: idOf(FIRST_ENTRY), initials}), AssertionError, `initials of another form: ${String(initials)}`)
  }
}

// A skip, and a list that a score no longer enters.
{
  const open = withOpen({})
  const dropped = openDropped({scores: open, list: solitaire, entryId: idOf(FIRST_ENTRY)})
  deepStrictEqual(dropped.outcome, {kind: HighScoreChangeKind.dropped}, "a skipped score is dropped")
  deepStrictEqual(dropped.scores.unsent, NO_SCORES.unsent, "and gone")
  strictEqual(noted({scores: dropped.scores}).outcome.kind, HighScoreChangeKind.seen, "and is not offered again")
  deepStrictEqual(openDropped({scores: open, list: solitaire, entryId: idOf(SECOND_ENTRY)}), {scores: open, outcome: {kind: HighScoreChangeKind.unknown}}, "a skip of another score drops none")
  const given = withGiven()
  deepStrictEqual(openDropped({scores: given, list: solitaire, entryId: idOf(FIRST_ENTRY)}), {scores: given, outcome: {kind: HighScoreChangeKind.unknown}}, "and a score with initials is not skipped")
}

// Every reply and answer to a given score, and to none.
{
  const {entered, notEntered, refused, received, busy, unavailable} = HighScoreAnswerKind
  const cases = [
    {name: "entered", answer: {kind: entered, place: 1}, outcome: HighScoreChangeKind.settled},
    {name: "not entered", answer: {kind: notEntered}, outcome: HighScoreChangeKind.settled},
    {name: "impossible", answer: {kind: refused, reason: "impossible"}, outcome: HighScoreChangeKind.settled},
    {name: "malformed", answer: {kind: refused, reason: "malformed"}, outcome: HighScoreChangeKind.settled},
    {name: "refused for a reason of a later release", answer: {kind: refused, reason: "tooOld"}, outcome: HighScoreChangeKind.settled},
    {name: "refused with no reason", answer: {kind: refused}, outcome: HighScoreChangeKind.settled},
    {name: "refused for its initials", answer: {kind: refused, reason: HighScoreRefusal.initials}, outcome: HighScoreChangeKind.reopened},
    {name: "received", answer: {kind: received}, outcome: HighScoreChangeKind.kept},
    {name: "busy", answer: {kind: busy}, outcome: HighScoreChangeKind.kept},
    {name: "unavailable", answer: {kind: unavailable}, outcome: HighScoreChangeKind.kept},
    {name: "of a kind of a later release", answer: {kind: "queued"}, outcome: HighScoreChangeKind.kept}
  ]
  const {scores: given} = noted({scores: withGiven(), list: trainSnake, finishId: "beside", entryId: idOf(BESIDE_ENTRY)})

  for (const {name, answer, outcome} of cases) {
    const step = answered({scores: given, ...answer})
    deepStrictEqual(step.outcome, {kind: outcome}, `an answer ${name}`)
    deepStrictEqual(step.scores.unsent[trainSnake], given.unsent[trainSnake], `${name}: another list is left alone`)
    const {given: left, open} = step.scores.unsent[solitaire]

    if (outcome === HighScoreChangeKind.kept) {
      strictEqual(step.scores, given, `${name}: the score is kept`)
    } else {
      strictEqual(left, null, `${name}: no score waits`)
    }

    if (outcome === HighScoreChangeKind.reopened) {
      deepStrictEqual(open, {finishId: "given", entryId: idOf(NEXT_ENTRY), score: SCORE}, `${name}: the score is open again, under a new entry id and with no initials`)
    } else {
      strictEqual(open, null, `${name}: none is open`)
    }

    const late = answered({scores: given, entryId: idOf(THIRD_ENTRY), ...answer})
    strictEqual(late.scores, given, `${name}: an answer for another id changes nothing`)
    strictEqual(answered({scores: given, list: blackjack, ...answer}).scores, given, `${name}: nor does one for another list`)
    strictEqual(answered({scores: given, list: "chess", ...answer}).outcome.kind, HighScoreChangeKind.unknown, `${name}: nor one for a list there is not`)
    strictEqual(answered({scores: given, list: null, entryId: null, ...answer}).outcome.kind, HighScoreChangeKind.unknown, `${name}: nor one that names nothing`)
    const offered = withOpen({})
    deepStrictEqual(answered({scores: offered, ...answer}), {scores: offered, outcome: {kind: HighScoreChangeKind.unknown}}, `${name}: nor one for a score that was not sent`)
  }

  strictEqual(answered({scores: NO_SCORES, kind: entered}).outcome.kind, HighScoreChangeKind.unknown, "an answer that comes twice settles once")
}

// Refused initials beside an open score: the better of the two stays.
{
  const cases = [
    {name: "a better one", open: LOWER_SCORE, expected: {finishId: "beside", entryId: idOf(SECOND_ENTRY), score: LOWER_SCORE}},
    {name: "a worse one", open: HIGHER_SCORE, expected: {finishId: "given", entryId: idOf(NEXT_ENTRY), score: SCORE}},
    {name: "a tie", open: SCORE, expected: {finishId: "given", entryId: idOf(NEXT_ENTRY), score: SCORE}}
  ]

  for (const {name, open, expected} of cases) {
    const {scores} = noted({scores: withGiven({score: SCORE}), finishId: "beside", score: open, entryId: idOf(SECOND_ENTRY)})
    const step = answered({scores, kind: HighScoreAnswerKind.refused, reason: HighScoreRefusal.initials})
    deepStrictEqual(step.scores.unsent[solitaire], {open: expected, given: null}, `refused initials beside ${name}`)
  }

  // Another window sent the score too, and its answer comes after the rider has
  // chosen other initials.
  const reopened = answered({scores: withGiven(), kind: HighScoreAnswerKind.refused, reason: HighScoreRefusal.initials})
  const {scores: again} = initialsGiven({scores: reopened.scores, list: solitaire, entryId: idOf(NEXT_ENTRY), initials: OTHER_INITIALS})
  const late = answered({scores: again, kind: HighScoreAnswerKind.refused, reason: HighScoreRefusal.initials})
  deepStrictEqual(late, {scores: again, outcome: {kind: HighScoreChangeKind.unknown}}, "a late refusal of the first initials leaves the second")
}

// Storage for every window. A key with no value is held as null, which is what
// Storage answers for it.
// https://html.spec.whatwg.org/multipage/webstorage.html#dom-storage-getitem — checked 2026-12-30
class SharedStorage {
  constructor() {
    this.isFull = false
    this.isForgetful = false
    this.values = new Map()

    for (const key of [...Object.values(StorageKey), ...Object.values(RetiredStorageKey)]) {
      this.values.set(key, null)
    }
  }

  getItem(key) {
    return this.values.get(key)
  }

  setItem(key, text) {
    if (this.isFull) {
      throw new Error("quota exceeded")
    }

    if (!this.isForgetful) {
      this.values.set(key, text)
    }
  }

  removeItem(key) {
    this.values.set(key, null)
  }

  scoresText() {
    return this.getItem(StorageKey.highScores)
  }

  put(text) {
    this.values.set(StorageKey.highScores, text)
  }
}

function idsFrom(first) {
  let number = first

  return function next() {
    number += 1
    return idOf(number)
  }
}

function windowOver({storage, ids = idsFrom(0)}) {
  const warnings = []
  const settings = openStoredSettings({
    storage() {
      if (storage === null) {
        throw new Error("storage blocked")
      }

      return storage
    },
    warn(description) { warnings.push(description) }
  })
  return {settings, warnings, unsent: openUnsentScores({settings, drawEntryId: ids})}
}

// What a browser keeps, through reloads and in two windows.
{
  const storage = new SharedStorage()
  const ids = idsFrom(0)
  const first = windowOver({storage, ids})
  const second = windowOver({storage, ids})
  deepStrictEqual(first.unsent.read(), NO_SCORES.unsent, "a browser that has kept nothing has no score")
  strictEqual(storage.scoresText(), null, "and a read stores nothing")
  deepStrictEqual(first.unsent.listGiven(), [], "and has none to send")
  const win = finishOf({finishId: "won"})
  const lateWin = finishOf({finishId: "won", score: LOWER_SCORE})
  deepStrictEqual(first.unsent.note(win), {kind: HighScoreChangeKind.opened}, "a finish is noted")
  deepStrictEqual(second.unsent.note(lateWin), {kind: HighScoreChangeKind.seen}, "and not again by a second window")
  second.unsent.note(finishOf({finishId: "run", list: trainSnake, score: 1}))
  const {open: won} = first.unsent.read()[solitaire]
  strictEqual(won.score, SCORE, "the first window's score stays")
  strictEqual(first.unsent.read()[trainSnake].open.score, 1, "beside the one the second window noted")
  const {sending} = first.unsent.giveInitials({list: solitaire, entryId: won.entryId, initials: INITIALS})
  deepStrictEqual(second.unsent.listGiven(), [sending], "a second window can send it too")
  const reloaded = windowOver({storage, ids})
  deepStrictEqual(reloaded.unsent.listGiven(), [sending], "and so can the page loaded again")
  strictEqual(reloaded.unsent.note(finishOf({finishId: "won"})).kind, HighScoreChangeKind.seen, "to which the finish is not news")
  deepStrictEqual(reloaded.unsent.takeAnswer({list: solitaire, entryId: sending.entryId, answer: {kind: HighScoreAnswerKind.entered}}), {kind: HighScoreChangeKind.settled}, "its answer settles it")
  deepStrictEqual(second.unsent.takeAnswer({list: solitaire, entryId: sending.entryId, answer: {kind: HighScoreAnswerKind.entered}}), {kind: HighScoreChangeKind.unknown}, "once")
  const {open: run} = second.unsent.read()[trainSnake]
  deepStrictEqual(second.unsent.drop({list: trainSnake, entryId: run.entryId}), {kind: HighScoreChangeKind.dropped}, "a skip in one window")
  deepStrictEqual(first.unsent.read(), NO_SCORES.unsent, "is a skip in all")
  deepStrictEqual([...first.warnings, ...second.warnings, ...reloaded.warnings], [], "and nothing is warned of")
  const {version} = JSON.parse(storage.scoresText())
  strictEqual(version, SCORES_VERSION, "the stored value names its version")
}

// Every list with a given and an open score at once.
{
  const {unsent} = windowOver({storage: new SharedStorage()})

  for (const list of lists) {
    unsent.note(finishOf({list, finishId: "first"}))
    unsent.giveInitials({list, entryId: unsent.read()[list].open.entryId, initials: INITIALS})
    unsent.note(finishOf({list, finishId: "second"}))
  }

  const sent = unsent.listGiven()
  const sentLists = Array.from(sent, listOf)
  deepStrictEqual(sentLists, lists, "every list's given score is to be sent")
  const sentIds = Array.from(sent, entryIdOf)
  strictEqual(new Set(sentIds).size, lists.length, "each under an id of its own")
}

// Storage that is blocked, full, or forgetful: the page goes on with its own.
for (const {name, storage, warning} of [
  {name: "blocked", storage: null, warning: "High scores not readable"},
  {name: "full", storage: Object.assign(new SharedStorage(), {isFull: true}), warning: "High scores not stored"},
  {name: "forgetful", storage: Object.assign(new SharedStorage(), {isForgetful: true}), warning: null}
]) {
  const {unsent, warnings} = windowOver({storage})
  strictEqual(unsent.note(finishOf({finishId: "won"})).kind, HighScoreChangeKind.opened, `${name}: a finish is noted`)
  strictEqual(unsent.note(finishOf({finishId: "won"})).kind, HighScoreChangeKind.seen, `${name}: once`)
  strictEqual(unsent.isStored(), false, `${name}: by the page alone, which it tells`)
  const {open} = unsent.read()[solitaire]
  const {sending} = unsent.giveInitials({list: solitaire, entryId: open.entryId, initials: INITIALS})
  deepStrictEqual(unsent.listGiven(), [sending], `${name}: its initials are kept`)
  strictEqual(unsent.takeAnswer({list: solitaire, entryId: open.entryId, answer: {kind: HighScoreAnswerKind.entered}}).kind, HighScoreChangeKind.settled, `${name}: until it is answered`)
  deepStrictEqual(unsent.read(), NO_SCORES.unsent, `${name}: and then it is gone`)

  if (warning === null) {
    deepStrictEqual(warnings, [], `${name}: a value that does not hold throws nothing`)
  } else {
    ok(warnings.includes(warning), `${name}: the failure is warned of`)
  }
}

// A write refused once is made good by the next, and never over another window's.
{
  const storage = new SharedStorage()
  const ids = idsFrom(0)
  const first = windowOver({storage, ids})
  const second = windowOver({storage, ids})
  storage.isFull = true
  first.unsent.note(finishOf({finishId: "refused"}))
  storage.isFull = false
  strictEqual(first.unsent.isStored(), false, "a score that a write was refused for is the page's")
  first.unsent.note(finishOf({finishId: "run", list: trainSnake}))
  strictEqual(first.unsent.isStored(), true, "until a later write is taken")
  strictEqual(second.unsent.read()[solitaire].open.finishId, "refused", "a later write stores what one before it could not")
  second.unsent.note(finishOf({finishId: "hands", list: blackjack}))
  strictEqual(first.unsent.read()[blackjack].open.finishId, "hands", "after which the page reads storage again")

  storage.isFull = true
  first.unsent.note(finishOf({finishId: "easy", list: sudokuEasy}))
  storage.isFull = false
  second.unsent.note(finishOf({finishId: "hard", list: sudokuHard}))
  const text = storage.scoresText()
  first.unsent.note(finishOf({finishId: "medium", list: sudokuMedium}))
  strictEqual(storage.scoresText(), text, "a page that kept a score of its own writes over no other window's")
  deepStrictEqual([first.unsent.isStored(), second.unsent.isStored()], [false, true], "which alone are stored")
  const {[sudokuEasy]: easy, [sudokuMedium]: medium} = first.unsent.read()
  deepStrictEqual([easy.open.finishId, medium.open.finishId], ["easy", "medium"], "and goes on with its own")
}

// Values of another shape. What is well formed in one is kept.
{
  const open = {finishId: "won", entryId: idOf(FIRST_ENTRY), score: SCORE}
  const given = {finishId: "sent", entryId: idOf(SECOND_ENTRY), score: LOWER_SCORE, initials: INITIALS}
  const whole = {version: SCORES_VERSION, unsent: {...NO_SCORES.unsent, [solitaire]: {open, given}}, noted: {...NO_SCORES.noted, [solitaire]: ["won", "sent"]}}
  const text = JSON.stringify(whole)
  deepStrictEqual(storedScoresOf(text), {scores: {unsent: whole.unsent, noted: whole.noted}, isWritable: true}, "a value reads back as it is")
  strictEqual(textOfScores(storedScoresOf(text).scores), text, "and is written as it was read")
  const nothing = {scores: NO_SCORES, isWritable: true}
  const unreadable = [
    {name: "no key", text: null},
    {name: "no text", text: ""},
    {name: "text that is not JSON", text: text.slice(1)},
    {name: "null", text: "null"},
    {name: "a number", text: "7"},
    {name: "a list", text: "[]"},
    {name: "no version", text: JSON.stringify({...whole, version: undefined})},
    {name: "a version that is text", text: JSON.stringify({...whole, version: "1"})},
    {name: "a version before the first", text: JSON.stringify({...whole, version: 0})},
    {name: "a value too long to be one", text: `${text}${" ".repeat(TEXT_LENGTH_MAX)}`}
  ]

  for (const {name, text: damaged} of unreadable) {
    deepStrictEqual(storedScoresOf(damaged), nothing, `${name} reads as nothing kept, and is written over`)
  }

  const later = JSON.stringify({...whole, version: SCORES_VERSION + 1})
  deepStrictEqual(storedScoresOf(later), {scores: NO_SCORES, isWritable: false}, "a later version's value reads as nothing kept, and is not written over")
  const damages = [
    {name: "no unsent scores", value: {...whole, unsent: null}, unsent: {open: null, given: null}, noted: ["won", "sent"]},
    {name: "no noted ids", value: {...whole, noted: null}, unsent: {open, given}, noted: []},
    {name: "noted ids that are none", value: {...whole, noted: {[solitaire]: [0, "", "won", null, "x".repeat(FINISH_ID_LENGTH_MAX + 1)]}}, unsent: {open, given}, noted: ["won"]},
    {name: "an open score with initials", value: {...whole, unsent: {[solitaire]: {open: {...open, initials: INITIALS}, given}}}, unsent: {open, given}, noted: ["won", "sent"]}
  ]
  const damagedFields = [
    {finishId: 7},
    {finishId: ""},
    {entryId: idOf(FIRST_ENTRY).slice(1)},
    {entryId: `${idOf(FIRST_ENTRY)}\n`},
    {entryId: "A".repeat(ENTRY_ID_LENGTH)},
    {score: 0},
    {score: "90"},
    {score: SCORE_MAX + 1}
  ]

  for (const fields of damagedFields) {
    const name = JSON.stringify(fields)
    damages.push({name: `an open score with ${name}`, value: {...whole, unsent: {[solitaire]: {open: {...open, ...fields}, given}}}, unsent: {open: null, given}, noted: ["won", "sent"]})
    damages.push({name: `a given score with ${name}`, value: {...whole, unsent: {[solitaire]: {open, given: {...given, ...fields}}}}, unsent: {open, given: null}, noted: ["won", "sent"]})
  }

  damages.push({name: "a given score with no initials", value: {...whole, unsent: {[solitaire]: {open, given: {...given, initials: "ada"}}}}, unsent: {open, given: null}, noted: ["won", "sent"]})

  for (const {name, value, unsent, noted: ids} of damages) {
    const {scores} = storedScoresOf(JSON.stringify(value))
    deepStrictEqual(scores.unsent[solitaire], unsent, `${name}: the rest is kept`)
    deepStrictEqual(scores.noted[solitaire], ids, `${name}: and the ids`)
  }

  const many = Array.from({length: NOTED_COUNT_MAX + 1}, finishIdAt)
  const {scores: capped} = storedScoresOf(JSON.stringify({...whole, noted: {[solitaire]: many}}))
  deepStrictEqual(capped.noted[solitaire], many.slice(1), "too many ids read as the last of them")

  // A page of this release over a later one's value.
  const storage = new SharedStorage()
  storage.put(later)
  const {unsent} = windowOver({storage})
  unsent.note(finishOf({finishId: "older"}))
  strictEqual(unsent.read()[solitaire].open.finishId, "older", "a page keeps its own scores beside a later version's value")
  strictEqual(storage.scoresText(), later, "which stays as it is")
  strictEqual(unsent.isStored(), false, "and are told to be the page's")
}

// The longest value there can be is one that is read back.
{
  const ids = idsFrom(0)
  let scores = NO_SCORES

  function note({list, index}) {
    const finishId = String(index).padStart(FINISH_ID_LENGTH_MAX, "\u{1}")
    scores = finishNoted({scores, finish: finishOf({list, finishId, score: SCORE_MAX}), entryId: ids()}).scores
  }

  for (const list of lists) {
    note({list, index: 0})
    scores = initialsGiven({scores, list, entryId: scores.unsent[list].open.entryId, initials: INITIALS}).scores

    for (let index = 1; index < NOTED_COUNT_MAX; index += 1) {
      note({list, index})
    }
  }

  const text = textOfScores(scores)
  ok(text.length <= TEXT_LENGTH_MAX, `the longest value fits: ${text.length}`)
  deepStrictEqual(storedScoresOf(text), {scores, isWritable: true}, "and is read back")
}

// Values damaged at random: none throws, and a finish is noted over each.
{
  const draw = numbersFrom(1)
  const source = windowOver({storage: new SharedStorage()})

  for (const list of lists) {
    source.unsent.note(finishOf({list, finishId: "first"}))
    source.unsent.giveInitials({list, entryId: source.unsent.read()[list].open.entryId, initials: INITIALS})
    source.unsent.note(finishOf({list, finishId: "second"}))
  }

  const text = textOfScores(source.settings.readHighScores())
  const junk = ["null", "{}", "[]", "1e999", "-1", "\"\"", "true", "{", "}", ",", ":", "\\", "\"__proto__\"", "\u0000"]

  for (let count = 0; count < DAMAGE_COUNT; count += 1) {
    const from = draw() % text.length
    const until = from + draw() % DAMAGE_LENGTH_MAX
    const storage = new SharedStorage()
    storage.put(`${text.slice(0, from)}${anyOf(junk, draw)}${text.slice(until)}`)
    const {unsent, warnings} = windowOver({storage, ids: idsFrom(DAMAGED_ENTRY)})
    const {kind} = unsent.note(finishOf({finishId: "after the damage", score: 1}))
    strictEqual(kind, HighScoreChangeKind.opened, `a finish is noted over a damaged value: ${storage.scoresText()}`)
    strictEqual(windowOver({storage}).unsent.read()[solitaire].open.finishId, "after the damage", "and stored")
    deepStrictEqual(warnings, [], "and nothing is warned of")
  }
}

// The entry id of the browser's own secure source.
{
  const drawn = new Set()

  for (let count = 0; count < DRAWN_ID_COUNT; count += 1) {
    const entryId = drawEntryId()
    match(entryId, /^[0-9a-f]{32}$/, "an entry id is 32 lowercase hexadecimal digits")
    drawn.add(entryId)
  }

  strictEqual(drawn.size, DRAWN_ID_COUNT, "and no two are alike")
  const {crypto} = globalThis
  const byteCounts = []
  const filled = {getRandomValues(bytes) { byteCounts.push(bytes.length); return bytes.fill(DRAWN_BYTE) }}
  Object.defineProperty(globalThis, "crypto", {value: filled, configurable: true})
  strictEqual(drawEntryId(), DRAWN_BYTE_TEXT.repeat(DRAWN_BYTE_COUNT), "each digit comes from the secure source, a leading zero kept")
  Object.defineProperty(globalThis, "crypto", {value: crypto, configurable: true})
  deepStrictEqual(byteCounts, [DRAWN_BYTE_COUNT], "128 bits of it")
}

// The random part. The model holds for each list the score that is open and the
// one that is given as plain objects, written from the rules and not from the
// code, and a server that keeps what it entered under its entry id.
const eventCounts = new Map()

function count(name) {
  const before = eventCounts.get(name)

  if (before === undefined) {
    eventCounts.set(name, 1)
  } else {
    eventCounts.set(name, before + 1)
  }
}

function modelOf() {
  const model = new Map()

  for (const list of lists) {
    model.set(list, {open: null, given: null, seen: []})
  }

  return model
}

function isBetterInModel({list, score, other}) {
  if (countedLists.includes(list)) {
    return score > other
  }

  return score < other
}

function isSeenInModel({model, list, finishId}) {
  const lastIds = model.get(list).seen.slice(-NOTED_COUNT_MAX)
  return lastIds.includes(finishId)
}

function noteInModel({model, list, finishId, score}) {
  const kept = model.get(list)

  if (isSeenInModel({model, list, finishId})) {
    return HighScoreChangeKind.seen
  }

  kept.seen.push(finishId)
  const isOpened = kept.open === null || isBetterInModel({list, score, other: kept.open.score})

  if (!isOpened) {
    return HighScoreChangeKind.outdone
  }

  kept.open = {finishId, score}
  return HighScoreChangeKind.opened
}

function shownOf(unsent) {
  const shown = {}

  for (const list of lists) {
    const {open, given} = unsent[list]
    shown[list] = {open: null, given: null}

    if (open !== null) {
      shown[list].open = {finishId: open.finishId, score: open.score}
    }

    if (given !== null) {
      shown[list].given = {finishId: given.finishId, score: given.score, initials: given.initials}
    }
  }

  return shown
}

function shownOfModel(model) {
  const shown = {}

  for (const list of lists) {
    const {open, given} = model.get(list)
    shown[list] = {open, given}
  }

  return shown
}

// One play from `seed`. With `isRefusing`, one window plays and storage refuses
// some of its writes, and no page is loaded again.
function playAtRandom({seed, isRefusing}) {
  const draw = numbersFrom(seed)
  const storage = new SharedStorage()
  const ids = idsFrom(seed * PLAY_ENTRY_COUNT)
  const model = modelOf()
  const entered = new Map()
  const offerCounts = new Map()
  const finishes = []
  let inFlight = []
  let windowCount = 1

  if (!isRefusing) {
    windowCount += draw() % WINDOW_COUNT_MAX
  }

  const windows = Array.from({length: windowCount}, () => windowOver({storage, ids}))

  function anyWindow() {
    return anyOf(windows, draw).unsent
  }

  function offer(finishId) {
    const before = offerCounts.get(finishId)

    if (before === undefined) {
      offerCounts.set(finishId, 1)
      return
    }

    fail(`seed ${seed}: the finish ${finishId} is offered twice`)
  }

  function finish() {
    const isRepeat = finishes.length > 0 && draw() % PERCENT < REPEAT_PERCENT
    let next = {list: anyOf(lists, draw), finishId: `finish ${finishes.length}`, score: 1 + draw() % PLAY_SCORE_MAX}

    if (isRepeat) {
      count("repeat")
      const earlier = anyOf(finishes, draw)
      const isForgotten = !isSeenInModel({model, list: earlier.list, finishId: earlier.finishId})

      if (isForgotten) {
        return
      }

      next = {...earlier, score: 1 + draw() % PLAY_SCORE_MAX}
    } else {
      finishes.push(next)
    }

    const {kind} = anyWindow().note(finishOf(next))
    strictEqual(kind, noteInModel({model, ...next}), `seed ${seed}: what becomes of ${next.finishId}`)
    count(kind)

    if (kind === HighScoreChangeKind.opened) {
      offer(next.finishId)
    }
  }

  function give() {
    const list = anyOf(lists, draw)
    const {open} = anyWindow().read()[list]

    if (open === null) {
      return
    }

    const kept = model.get(list)
    const initials = anyOf([INITIALS, OTHER_INITIALS, "ASS"], draw)
    const {kind} = anyWindow().giveInitials({list, entryId: open.entryId, initials})
    count(kind)

    if (kept.given !== null) {
      strictEqual(kind, HighScoreChangeKind.waiting, `seed ${seed}: a list asks for one score's initials at a time`)
      return
    }

    strictEqual(kind, HighScoreChangeKind.given, `seed ${seed}: the initials are taken`)
    kept.given = {...kept.open, initials}
    kept.open = null
  }

  function drop() {
    const list = anyOf(lists, draw)
    const {open} = anyWindow().read()[list]

    if (open !== null) {
      strictEqual(anyWindow().drop({list, entryId: open.entryId}).kind, HighScoreChangeKind.dropped, `seed ${seed}: a skip`)
      count("dropped")
      model.get(list).open = null
    }
  }

  // What the server says of a score, which it judges once and remembers. The
  // answer goes to the window that sent it.
  function judge({entryId, list, score, initials}) {
    if (entered.has(entryId)) {
      return {kind: HighScoreAnswerKind.entered}
    }

    if (initials === "ASS") {
      return {kind: HighScoreAnswerKind.refused, reason: HighScoreRefusal.initials}
    }

    const answer = anyOf([
      {kind: HighScoreAnswerKind.entered},
      {kind: HighScoreAnswerKind.entered},
      {kind: HighScoreAnswerKind.notEntered},
      {kind: HighScoreAnswerKind.refused, reason: "impossible"},
      {kind: HighScoreAnswerKind.refused, reason: "malformed"},
      {kind: HighScoreAnswerKind.busy},
      {kind: HighScoreAnswerKind.unavailable},
      {kind: "queued"}
    ], draw)

    if (answer.kind === HighScoreAnswerKind.entered) {
      entered.set(entryId, {list, score})
    }

    return answer
  }

  function send() {
    const from = anyOf(windows, draw)

    for (const sending of from.unsent.listGiven()) {
      const {entryId, list} = sending
      inFlight.push({from, list, entryId, answer: {kind: HighScoreAnswerKind.received}})
      const answer = judge(sending)

      if (draw() % LOST_ONE_IN === 0) {
        count("lost")
      } else {
        inFlight.push({from, list, entryId, answer})
      }
    }
  }

  function settleInModel({list, answer}) {
    const kept = model.get(list)
    const isSettling = [HighScoreAnswerKind.entered, HighScoreAnswerKind.notEntered, HighScoreAnswerKind.refused].includes(answer.kind)

    if (!isSettling) {
      return HighScoreChangeKind.kept
    }

    const {finishId, score} = kept.given
    kept.given = null

    if (answer.reason !== HighScoreRefusal.initials) {
      return HighScoreChangeKind.settled
    }

    const isBack = kept.open === null || !isBetterInModel({list, score: kept.open.score, other: score})

    if (isBack) {
      kept.open = {finishId, score}
    }

    return HighScoreChangeKind.reopened
  }

  function deliver() {
    if (inFlight.length === 0) {
      return
    }

    const index = draw() % inFlight.length
    const message = inFlight[index]
    const {from, list, entryId, answer} = message

    if (draw() % DUPLICATE_ONE_IN !== 0) {
      inFlight = inFlight.filter((other) => other !== message)
    }

    const {given} = from.unsent.read()[list]
    const isAwaited = given !== null && given.entryId === entryId
    const {kind} = from.unsent.takeAnswer({list, entryId, answer})
    count(`answer ${kind}`)

    if (isAwaited) {
      strictEqual(kind, settleInModel({list, answer}), `seed ${seed}: an answer ${answer.kind}`)
    } else {
      strictEqual(kind, HighScoreChangeKind.unknown, `seed ${seed}: a late answer ${answer.kind} changes nothing`)
    }
  }

  function reload() {
    if (isRefusing) {
      return
    }

    count("reload")
    const index = draw() % windows.length
    const closed = windows[index]
    inFlight = inFlight.filter(({from}) => from !== closed)
    windows[index] = windowOver({storage, ids})
  }

  function step() {
    const roll = draw() % PERCENT
    storage.isFull = isRefusing && draw() % REFUSED_WRITE_ONE_IN === 0

    if (roll < FINISH_PERCENT) {
      finish()
    } else if (roll < GIVE_PERCENT) {
      give()
    } else if (roll < DROP_PERCENT) {
      drop()
    } else if (roll < SEND_PERCENT) {
      send()
    } else if (roll < DELIVER_PERCENT) {
      deliver()
    } else {
      reload()
    }
  }

  function compare() {
    const expected = shownOfModel(model)

    for (const {unsent} of windows) {
      const read = unsent.read()
      deepStrictEqual(shownOf(read), expected, `seed ${seed}: each window holds what the model does`)
    }
  }

  for (let stepCount = 0; stepCount < PLAY_STEP_COUNT; stepCount += 1) {
    step()
    compare()
  }

  // A server that answers everything settles every given score, and enters no
  // finish twice.
  const [last] = windows
  storage.isFull = false

  for (let round = 0; round < DRAIN_ROUND_COUNT; round += 1) {
    for (const sending of last.unsent.listGiven()) {
      const {entryId, list, initials} = sending
      let answer = {kind: HighScoreAnswerKind.entered}

      if (initials === "ASS") {
        answer = {kind: HighScoreAnswerKind.refused, reason: HighScoreRefusal.initials}
      }

      last.unsent.takeAnswer({list, entryId, answer})
      settleInModel({list, answer})
    }
  }

  compare()
  deepStrictEqual(last.unsent.listGiven(), [], `seed ${seed}: every given score is answered in the end`)
}

for (let seed = 1; seed <= PLAY_COUNT; seed += 1) {
  playAtRandom({seed, isRefusing: seed % REFUSING_PLAY_ONE_IN === 0})
}

for (const name of ["opened", "outdone", "seen", "given", "waiting", "dropped", "lost", "reload", "answer kept", "answer settled", "answer reopened", "answer unknown"]) {
  const times = eventCounts.get(name)
  notStrictEqual(times, undefined, `the random part comes to: ${name}`)
  ok(times >= EVENT_COUNT_MIN, `the random part comes often enough to ${name}: ${times}`)
}

console.log(`high scores progress: all cases pass, ${PLAY_COUNT} random plays of ${PLAY_STEP_COUNT} steps among them`)
