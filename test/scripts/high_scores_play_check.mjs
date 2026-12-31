// Plays riders of the high scores at random, in one and two windows of a browser,
// from written seeds, against a plain model of the server and of what each window has
// been told: answers that are late and lost, connections that drop, lists that cannot
// be read, a list emptied as the server starts again, writes that cannot be told of,
// an older server, pages loaded again, and storage that refuses a write. The model is
// written from the rules and not from the code. No score with initials goes but by its
// answer, no other is dropped but by a list just read, none is sent twice at once or
// past the server's limit for a page, no screen waits for ever, and each text agrees
// with the model. Run it with `node test/scripts/high_scores_play_check.mjs`; it exits
// non-zero on the first case that differs.

import {deepStrictEqual, ok, strictEqual} from "node:assert/strict"
import {FinishKind, HighScoreList} from "../../assets/js/games_messages.js"
import {HighScoreAnswerKind, HighScoreRefusal} from "../../assets/js/high_scores_progress.js"
import {LinkKind, SEND_INTERVAL_MS, SILENCE_MS_MAX, ViewEffectKind, ViewEventKind} from "../../assets/js/high_scores_state.js"
import {
  LOADING_TEXT,
  NO_TEXT,
  OFFLINE_TEXT,
  OWN_ROW_TEXT,
  SAVING_TEXT,
  UNAVAILABLE_TEXT,
  enteredText,
  notEnteredText,
  placeAsReadText,
  refusedText,
  scoreText,
  unansweredText,
  waitingText
} from "../../assets/js/high_scores_text.js"
import {BrowserStorage, Clock, INITIALS, NEVER_MS, OTHER_INITIALS, ROW_COUNT, idsFrom, lists, pageOver} from "./high_scores_page.mjs"

const {entered, notEntered, refused, received, busy, unavailable} = HighScoreAnswerKind
const BLOCKED_INITIALS = "ASS"
const STORED_UNTOLD = "stored, untold"
const settlingKinds = [entered, notEntered, refused]
const countedLists = [HighScoreList.trainSnake, HighScoreList.blackjack]

// How many plays and steps, and the most time that a step takes.
const PLAY_COUNT = 1200
const PLAY_STEP_COUNT = 150
const STEP_MS_MAX = 9000
// How many rows a list of the server lacks at the start: fewer than this.
const MISSING_ROW_COUNT_MAX = 4
const PLAY_SCORE_MAX = 13
const IMPOSSIBLE_SCORE = 13
const FROM_GAME_ONE_IN = 2
const UNSERVED_ONE_IN = 8
const REFUSING_PLAY_ONE_IN = 4
const REFUSED_WRITE_ONE_IN = 3
const LOST_ONE_IN = 6
const SLOW_ONE_IN = 6
const FAULTY_ONE_IN = 5
// In so many plays the first window starts with a score saved in every list, and the
// server is at fault every other time, so that the page comes to its limit of sends.
const CROWDED_PLAY_ONE_IN = 5
// A message is up to 5 seconds on its way, and the server judges a score within 3,
// or, where it is slow, within 40.
const TRAVEL_MS_MAX = 5000
const JUDGE_MS_MAX = 3000
const SLOW_JUDGE_MS_MAX = 40_000
// The server's limit for a page: a burst of 6, and one more every 20 seconds.
const PAGE_SENDS_MAX = 6
const PAGE_SEND_MS = 20_000
const SETTLED_MS = 400_000
// More messages and timers than any step or end of a play has.
const DUE_COUNT_MAX = 1000
// How many times each kind of event is to come up at the least.
const EVENT_COUNT_MIN = 30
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

const eventCounts = new Map()

// What a step is, each as often as its weight.
const weights = {
  finish: 16,
  open: 10,
  close: 5,
  pick: 9,
  type: 15,
  save: 17,
  skip: 2,
  retry: 8,
  lose: 5,
  connect: 8,
  turnList: 2,
  empty: 2,
  reload: 3
}
const steps = []

for (const [name, weight] of Object.entries(weights)) {
  for (let index = 0; index < weight; index += 1) {
    steps.push(name)
  }
}

function count(name) {
  if (!eventCounts.has(name)) {
    eventCounts.set(name, 0)
  }

  eventCounts.set(name, eventCounts.get(name) + 1)
}

function isBetterInModel({list, score, other}) {
  if (countedLists.includes(list)) {
    return score > other
  }

  return score < other
}

function placeInModel({list, rows, score}) {
  return 1 + rows.filter((row) => !isBetterInModel({list, score, other: row.score})).length
}

function rowOf({initials, score}) {
  return {initials, score}
}

function isShownRow({initialsText}) {
  return initialsText !== "---"
}

function isOwnRow({markText}) {
  return markText === OWN_ROW_TEXT
}

function rowTextOf({initialsText, scoreText: text}) {
  return `${initialsText} ${text}`
}

function hasChanged({before, after}) {
  if (before === null) {
    return false
  }

  return after === null || after.entryId !== before.entryId
}

// The server: the lists, which it cannot always read, and its judgment of a score,
// which `isFaulty` makes it unable to give or to tell.
function serverModel({draw, isFaulty}) {
  const held = new Map()

  for (const list of lists) {
    const rows = []
    const rowCount = ROW_COUNT - draw() % MISSING_ROW_COUNT_MAX

    while (rows.length < rowCount) {
      const score = 1 + draw() % PLAY_SCORE_MAX
      const index = placeInModel({list, rows, score}) - 1
      rows.splice(index, 0, {entryId: `server ${rows.length}`, initials: OTHER_INITIALS, score})
    }

    held.set(list, {rows, isAvailable: true})
  }

  function enter({entryId, list, score, initials}) {
    const {rows} = held.get(list)
    const index = placeInModel({list, rows, score}) - 1
    rows.splice(index, 0, {entryId, initials, score})
    rows.splice(ROW_COUNT)
  }

  function enteredAnswer({entryId, list}) {
    const {rows} = held.get(list)
    const index = rows.findIndex((row) => row.entryId === entryId)
    return {kind: entered, place: index + 1, ...rowOf(rows[index]), rows: Array.from(rows, rowOf)}
  }

  return {
    held,

    lists() {
      const shown = {}

      for (const [list, {rows, isAvailable}] of held) {
        shown[list] = {kind: "unavailable"}

        if (isAvailable) {
          shown[list] = {kind: "open", rows: Array.from(rows, rowOf)}
        }
      }

      return {lists: shown}
    },

    judge(sending) {
      const {entryId, list, score, initials} = sending
      const {rows, isAvailable} = held.get(list)

      if (!isAvailable) {
        return {kind: unavailable}
      }

      if (rows.some((row) => row.entryId === entryId)) {
        return enteredAnswer(sending)
      }

      if (initials === BLOCKED_INITIALS) {
        return {kind: refused, reason: HighScoreRefusal.initials}
      }

      if (score === IMPOSSIBLE_SCORE) {
        return {kind: refused, reason: "impossible"}
      }

      if (placeInModel({list, rows, score}) > ROW_COUNT) {
        return {kind: notEntered}
      }

      if (isFaulty()) {
        const fault = anyOf([busy, unavailable, STORED_UNTOLD], draw)

        if (fault !== STORED_UNTOLD) {
          return {kind: fault}
        }

        enter(sending)
        return {kind: unavailable}
      }

      enter(sending)
      return enteredAnswer(sending)
    }
  }
}

// One connection of a page, with the server's limit of its sends. Each way it keeps
// the order of its messages.
class Connection {
  constructor(nowMs) {
    this.isUp = true
    this.lastAtMs = {up: nowMs, down: nowMs}
    this.sends = PAGE_SENDS_MAX
    this.sendsAtMs = nowMs
  }

  arrivalOf({way, atMs}) {
    this.lastAtMs[way] = Math.max(this.lastAtMs[way], atMs)
    return this.lastAtMs[way]
  }

  // Whether the page is within its limit with one more send.
  takesSend(nowMs) {
    const earned = (nowMs - this.sendsAtMs) / PAGE_SEND_MS
    this.sends = Math.min(this.sends + earned, PAGE_SENDS_MAX) - 1
    this.sendsAtMs = nowMs
    return this.sends >= 0
  }

  close() {
    this.isUp = false
  }
}

// What a window has been told and has sent, beside its page.
class Rider {
  constructor(page) {
    this.page = page
    this.link = LinkKind.offline
    this.connection = new Connection(0)
    this.connection.close()
    this.known = new Map()
    this.truths = new Map()
    this.readAtMs = NEVER_MS
    this.readNumber = 0
    this.appliedNumber = 0
    this.out = new Map()
    this.sentTimes = []
    this.hadEntry = false
    // The lists that the event at hand told of.
    this.told = new Set()

    for (const list of lists) {
      this.known.set(list, {rows: null, isRead: false})
      this.truths.set(list, new Set([NO_TEXT]))
    }
  }

  get isLive() {
    return this.link === LinkKind.live
  }

  keptOf(list) {
    return this.page.unsent.read()[list]
  }

  isOut(list) {
    for (const send of this.out.values()) {
      if (send.list === list) {
        return true
      }
    }

    return false
  }

  // Whether an open score of `list` is past the tenth, as this window knows the list.
  isPassed({list, score}) {
    const {rows} = this.known.get(list)
    return rows !== null && placeInModel({list, rows, score}) > ROW_COUNT
  }

  linkTo({link, nowMs}) {
    this.connection.close()
    this.link = link
    this.readAtMs = NEVER_MS

    for (const list of lists) {
      this.unread(list)
    }

    if (link !== LinkKind.offline) {
      this.connection = new Connection(nowMs)
    }
  }

  asks({number, nowMs}) {
    this.readNumber = number
    this.readAtMs = nowMs
  }

  // Whether the screen asked for initials as it was drawn last.
  asked(hadEntry) {
    this.hadEntry = hadEntry
  }

  sends({sending: {entryId, list, score}, nowMs}) {
    this.out.set(entryId, {list, score, atMs: nowMs})
    this.sentTimes.push(nowMs)
  }

  // What a silence of 20 seconds comes to, by the clock alone.
  forget(nowMs) {
    for (const [entryId, {atMs}] of this.out) {
      if (nowMs - atMs >= SILENCE_MS_MAX) {
        count("silence after a send")
        this.out.delete(entryId)
      }
    }

    if (nowMs - this.readAtMs >= SILENCE_MS_MAX) {
      count("silence after a read")
      this.readAtMs = NEVER_MS

      for (const list of lists) {
        this.unread(list)
      }
    }
  }

  unread(list) {
    const {rows} = this.known.get(list)
    this.known.set(list, {rows, isRead: false})
  }

  // An open score that a list just told of leaves out, which the screen may then say.
  judge(list) {
    const {open} = this.keptOf(list)
    const isOut = open !== null && this.isPassed({list, score: open.score})

    if (isOut) {
      count("passed")
      const text = notEnteredText({list, score: open.score})
      this.truths.get(list).add(text)
    }
  }

  learn({list, rows}) {
    this.known.set(list, {rows, isRead: true})
    this.told.add(list)
    this.judge(list)
  }

  hearsLists({number, shown}) {
    if (number > this.appliedNumber) {
      this.appliedNumber = number

      for (const list of lists) {
        const {kind, rows} = shown[list]
        this.unread(list)

        if (kind === "open") {
          this.learn({list, rows})
        }
      }
    }

    if (number === this.readNumber) {
      this.readAtMs = NEVER_MS
    }
  }

  // The answer to a send, or to a kept score, which is what makes a text true.
  hears({list, entryId, answer}) {
    const {given} = this.keptOf(list)
    const isKept = given !== null && given.entryId === entryId
    const truths = this.truths.get(list)
    let {score} = {...given}

    if (this.out.has(entryId)) {
      ({score} = this.out.get(entryId))
    } else if (!isKept) {
      count("heard too late")
      return
    }

    if (answer.kind === received) {
      return
    }

    count(`heard ${answer.kind}`)
    this.out.delete(entryId)

    if (answer.kind === entered) {
      this.learn({list, rows: answer.rows})
      truths.add(enteredText({list, score: answer.score, place: answer.place}))
    } else if (answer.kind === notEntered) {
      truths.add(notEnteredText({list, score}))
    } else if (answer.reason === "impossible") {
      truths.add(refusedText({list, score}))
    }
  }

  messageExpected(list) {
    if (this.link === LinkKind.offline) {
      return OFFLINE_TEXT
    }

    if (this.isLive) {
      if (this.known.get(list).isRead) {
        return NO_TEXT
      }

      if (this.readAtMs !== NEVER_MS) {
        return LOADING_TEXT
      }
    }

    return UNAVAILABLE_TEXT
  }

  // `noteText` is the text on the screen, which alone tells a score that waits its
  // turn for the page's limit from one that was sent and not answered.
  noteExpected({list, noteText, nowMs}) {
    const {open, given} = this.keptOf(list)
    const isOffline = this.link === LinkKind.offline
    const isStored = this.page.unsent.isStored()
    const recent = this.sentTimes.filter((atMs) => nowMs - atMs < PAGE_SENDS_MAX * SEND_INTERVAL_MS)
    const isSent = this.isLive && this.isOut(list)
    const isLimited = this.isLive && recent.length >= PAGE_SENDS_MAX
    const isTurnAwaited = isLimited && noteText === SAVING_TEXT

    if (isSent) {
      return SAVING_TEXT
    }

    if (given === null) {
      const isAwaited = this.known.get(list).isRead || this.readAtMs !== NEVER_MS
      const isJudged = this.isLive && isAwaited
      const isQuiet = open === null || isJudged

      if (isQuiet) {
        return NO_TEXT
      }

      return waitingText({isOffline, hasInitials: false, isStored})
    }

    if (isTurnAwaited) {
      count("a send that waits its turn")
      return SAVING_TEXT
    }

    if (this.isLive) {
      return unansweredText(isStored)
    }

    return waitingText({isOffline, hasInitials: true, isStored})
  }

  // Whether the open score of `list` enters it as this window knows it, with no other
  // of the list before it.
  isWanted(list) {
    const {open, given} = this.keptOf(list)
    const isWaiting = open !== null && given === null
    const isKnown = isWaiting && this.known.get(list).rows !== null
    return isKnown && !this.isPassed({list, score: open.score})
  }

  isAskedNow(list) {
    const isShown = this.isLive && this.known.get(list).isRead
    const isFree = isShown && !this.isOut(list)
    return isFree && this.isWanted(list)
  }
}

class Play {
  constructor({seed, isRefusing}) {
    this.at = `seed ${seed}`
    this.draw = numbersFrom(seed)
    this.isRefusing = isRefusing
    this.storage = new BrowserStorage()
    this.ids = idsFrom(seed * PLAY_ENTRY_COUNT)
    this.clock = new Clock()
    this.server = serverModel({draw: this.draw, isFaulty: () => this.chance(this.faultyOneIn)})
    this.finishIds = new Map()
    this.finishCount = 0
    this.faultyOneIn = FAULTY_ONE_IN
    this.isEnding = false
    this.messages = []
    this.riders = [this.newRider()]

    if (!isRefusing) {
      const second = this.newRider()
      this.riders.push(second)
    }
  }

  newRider() {
    const page = pageOver({storage: this.storage, ids: this.ids, clock: this.clock})
    return new Rider(page)
  }

  // Whether something goes wrong, one time in so many, and never as the play ends.
  chance(oneIn) {
    return !this.isEnding && this.draw() % oneIn === 0
  }

  later({atMs, run}) {
    this.messages.push({atMs, run})
  }

  // A message that a connection carries after the ones before it, and loses when it
  // is over.
  carry({connection, way, run}) {
    const travelMs = this.draw() % TRAVEL_MS_MAX
    const atMs = connection.arrivalOf({way, atMs: this.clock.nowMs + travelMs})
    this.later({
      atMs,
      run() {
        if (connection.isUp) {
          run()
        } else {
          count("lost with the connection")
        }
      }
    })
  }

  carryRead({rider, number}) {
    const {connection} = rider
    rider.asks({number, nowMs: this.clock.nowMs})
    this.carry({
      connection,
      way: "up",
      run: () => {
        const {lists: shown} = this.server.lists()

        if (this.chance(LOST_ONE_IN)) {
          count("lost lists")
        } else {
          this.carry({connection, way: "down", run: () => this.hearLists({rider, number, shown})})
        }
      }
    })
  }

  carrySend({rider, sending}) {
    const {connection} = rider
    const {entryId, list} = sending
    const {given} = rider.keptOf(list)
    strictEqual(rider.out.has(entryId), false, `${this.at}: no score is sent twice at once`)
    deepStrictEqual(sending, {entryId: given.entryId, list, score: given.score, initials: given.initials}, `${this.at}: what is sent is what is kept`)
    count("sent")
    rider.sends({sending, nowMs: this.clock.nowMs})
    this.carry({connection, way: "up", run: () => this.serverTakes({rider, connection, sending})})
  }

  serverTakes({rider, connection, sending}) {
    const {entryId, list} = sending
    ok(connection.takesSend(this.clock.nowMs), `${this.at}: the page keeps within its limit of sends`)

    if (!this.server.held.get(list).isAvailable) {
      this.carry({connection, way: "down", run: () => this.hearReply({rider, list, entryId, answer: {kind: unavailable}})})
      return
    }

    this.carry({connection, way: "down", run: () => this.hearReply({rider, list, entryId, answer: {kind: received}})})
    let judgeMsMax = JUDGE_MS_MAX

    if (this.chance(SLOW_ONE_IN)) {
      judgeMsMax = SLOW_JUDGE_MS_MAX
    }

    const judgeMs = this.draw() % judgeMsMax
    this.later({
      atMs: this.clock.nowMs + judgeMs,
      run: () => {
        const answer = this.server.judge(sending)

        if (this.chance(LOST_ONE_IN)) {
          count("lost answer")
        } else {
          this.carry({connection, way: "down", run: () => this.hearAnswer({rider, list, entryId, answer})})
        }
      }
    })
  }

  hearLists({rider, number, shown}) {
    rider.forget(this.clock.nowMs)
    rider.hearsLists({number, shown})
    this.act({rider, event: {kind: ViewEventKind.listsRead, number, reply: {lists: shown}}})
  }

  hearReply({rider, list, entryId, answer}) {
    rider.forget(this.clock.nowMs)
    rider.hears({list, entryId, answer})
    this.act({rider, event: {kind: ViewEventKind.replied, list, entryId, reply: {...answer, list, entryId}}})
  }

  hearAnswer({rider, list, entryId, answer}) {
    const event = {kind: ViewEventKind.answered, answer: {...answer, list, entryId}}
    rider.forget(this.clock.nowMs)
    rider.hears({list, entryId, answer})

    if (settlingKinds.includes(answer.kind)) {
      this.act({rider, event, settledId: entryId})
    } else {
      this.act({rider, event})
    }
  }

  // One event of a page, with what it sends, and all that the model holds of it after.
  // `settledId`, `skippedList`, and `notedList` are the reasons a kept score can have
  // to go.
  act({rider, event, ...reasons}) {
    const {page} = rider
    const before = page.unsent.read()
    const isLeft = event.kind === ViewEventKind.listPicked && event.list !== page.state().list
    const isAnew = isLeft || event.kind === ViewEventKind.opened
    rider.forget(this.clock.nowMs)
    let run = page.act

    if (isAnew) {
      rider.asked(false)
    }

    if (event.kind === ViewEventKind.woke) {
      run = page.wake
    }

    for (const effect of run(event)) {
      if (effect.kind === ViewEffectKind.read) {
        this.carryRead({rider, number: effect.number})
      } else if (effect.kind === ViewEffectKind.send) {
        this.carrySend({rider, sending: effect.sending})
      }
    }

    this.compareKept({rider, before, ...reasons})
    this.compareShown(rider)
    rider.told.clear()
  }

  compareKept({rider, before, settledId, skippedList, notedList}) {
    for (const list of lists) {
      const {open: openBefore, given: givenBefore} = before[list]
      const {open, given} = rider.keptOf(list)
      const isJudged = openBefore !== null && rider.told.has(list)
      const isLeftOut = isJudged && rider.isPassed({list, score: openBefore.score})

      if (hasChanged({before: givenBefore, after: given})) {
        strictEqual(settledId, givenBefore.entryId, `${this.at}: a score with initials goes with its answer alone`)
      }

      if (hasChanged({before: openBefore, after: open})) {
        const isGiven = given !== null && given.entryId === openBefore.entryId
        const isBeaten = open !== null && !isBetterInModel({list, score: openBefore.score, other: open.score})
        const isReturned = givenBefore !== null && givenBefore.entryId === settledId
        const isRivaled = isReturned || notedList === list
        const reasons = [isGiven, skippedList === list, isBeaten && isRivaled, isLeftOut]
        ok(reasons.includes(true), `${this.at}: an open score of ${list} goes for a reason`)
      } else {
        strictEqual(isLeftOut, false, `${this.at}: an open score that ${list} does not take goes as the list is read`)
      }

      for (const score of [open, given]) {
        if (score !== null) {
          this.finishIds.set(score.entryId, score.finishId)
        }
      }
    }
  }

  compareShown(rider) {
    const {page} = rider
    const {list, isOpen} = page.state()
    const {open} = rider.keptOf(list)
    const isAskedNow = rider.isAskedNow(list)
    const isAskedStill = rider.hadEntry && rider.isWanted(list)
    const {entry, outcomeText, noteText, messageText, rows: shownRows} = page.shown()
    const hasEntry = entry !== null
    const offered = lists.filter((each) => rider.isAskedNow(each))
    deepStrictEqual(page.offeredLists(), offered, `${this.at}: what the Games tab offers`)

    if (!isOpen) {
      rider.asked(false)
      return
    }

    ok(rider.truths.get(list).has(outcomeText), `${this.at}: what is said of a score came of it: ${outcomeText}`)
    strictEqual(hasEntry, isAskedNow || isAskedStill, `${this.at}: initials are asked for where the score enters`)
    rider.asked(hasEntry)
    const {rows} = rider.known.get(list)

    if (hasEntry) {
      count("asked")
      const place = placeInModel({list, rows, score: open.score})
      strictEqual(entry.resultText, scoreText({list, score: open.score}), `${this.at}: the result`)
      strictEqual(entry.placeText, placeAsReadText(place), `${this.at}: its place`)
      return
    }

    strictEqual(noteText, rider.noteExpected({list, noteText, nowMs: this.clock.nowMs}), `${this.at}: what is said of the kept score`)
    strictEqual(messageText, rider.messageExpected(list), `${this.at}: what stands in the list's place`)
    this.compareNote({rider, list, noteText})

    if (messageText === NO_TEXT) {
      const filled = shownRows.filter(isShownRow)
      const texts = Array.from(filled, rowTextOf)
      const expected = Array.from(rows, ({initials, score}) => rowTextOf({initialsText: initials, scoreText: scoreText({list, score})}))
      deepStrictEqual(texts, expected, `${this.at}: the rows are the server's`)
    }

    for (const row of shownRows.filter(isOwnRow)) {
      count("own row")
      strictEqual(outcomeText, `Number ${row.place} of all time: ${row.scoreText}.`, `${this.at}: the marked row is the one that entered`)
    }
  }

  // Where a kept score is said to be is where it is.
  compareNote({rider, list, noteText}) {
    const isSaidStored = noteText.includes("on this device") || noteText.includes("reopen this page")

    if (isSaidStored) {
      count("said to be stored")
      const {open, given} = rider.keptOf(list)
      deepStrictEqual(this.storage.unsentScores()[list], {open, given}, `${this.at}: a score said to be on the device is`)
    }

    if (noteText.includes("while this page is open")) {
      count("said to be kept by the page")
      ok(this.isRefusing, `${this.at}: a score said to be the page's was refused by storage`)
    }
  }

  linkTo({rider, link}) {
    rider.linkTo({link, nowMs: this.clock.nowMs})
    this.act({rider, event: {kind: ViewEventKind.linked, link}})
  }

  // Time goes by: each message and each timer at its moment.
  pass(ms) {
    const untilMs = this.clock.nowMs + ms
    let next = this.nextDue()
    let dueCount = 0

    while (next.atMs <= untilMs) {
      const {atMs, run} = next
      dueCount += 1
      ok(dueCount <= DUE_COUNT_MAX, `${this.at}: what comes due leads on`)
      this.messages = this.messages.filter((message) => message !== next)
      this.clock.moveTo(atMs)
      run()
      next = this.nextDue()
    }

    this.clock.moveTo(untilMs)
  }

  // The first message or timer, or one that never comes.
  nextDue() {
    let next = {atMs: NEVER_MS}

    for (const message of this.messages) {
      if (message.atMs < next.atMs) {
        next = message
      }
    }

    for (const rider of this.riders) {
      const atMs = rider.page.timerAtMs()

      if (atMs < next.atMs) {
        next = {atMs, run: () => this.act({rider, event: {kind: ViewEventKind.woke}})}
      }
    }

    return next
  }

  anyList() {
    return anyOf(lists, this.draw)
  }

  finish(rider) {
    const {unsent} = rider.page
    const list = this.anyList()
    const score = 1 + this.draw() % PLAY_SCORE_MAX
    const before = unsent.read()
    this.finishCount += 1
    unsent.note({kind: FinishKind.finished, finishId: `finish ${this.finishCount}`, list, score})
    this.compareKept({rider, before, notedList: list})
    this.act({rider, event: {kind: ViewEventKind.finished}})
  }

  open(rider) {
    const isFromGame = this.chance(FROM_GAME_ONE_IN)
    this.act({rider, event: {kind: ViewEventKind.opened, list: this.anyList(), isFromGame}})
  }

  close(rider) {
    this.act({rider, event: {kind: ViewEventKind.closed}})
  }

  pick(rider) {
    this.act({rider, event: {kind: ViewEventKind.listPicked, list: this.anyList()}})
  }

  type(rider) {
    const text = anyOf(["a", "ada", "bob", "ass", "x1", ""], this.draw)
    this.act({rider, event: {kind: ViewEventKind.typed, text}})
  }

  save(rider) {
    const text = anyOf([INITIALS, OTHER_INITIALS, BLOCKED_INITIALS], this.draw)
    this.act({rider, event: {kind: ViewEventKind.typed, text}})
    this.act({rider, event: {kind: ViewEventKind.savePicked}})
  }

  skip(rider) {
    const {list: skippedList} = rider.page.state()
    this.act({rider, event: {kind: ViewEventKind.skipPicked}, skippedList})
  }

  retry(rider) {
    this.act({rider, event: {kind: ViewEventKind.retryPicked}})
  }

  lose(rider) {
    this.linkTo({rider, link: LinkKind.offline})
  }

  connect(rider) {
    if (rider.isLive) {
      return
    }

    this.linkTo({rider, link: LinkKind.offline})

    if (this.chance(UNSERVED_ONE_IN)) {
      this.linkTo({rider, link: LinkKind.unserved})
    } else {
      this.linkTo({rider, link: LinkKind.live})
    }
  }

  turnList() {
    const list = this.anyList()
    const held = this.server.held.get(list)
    held.isAvailable = !held.isAvailable
  }

  // An operator deletes the scores of a list and starts the server again, which ends
  // every connection.
  empty() {
    const list = this.anyList()
    this.server.held.get(list).rows = []
    count("emptied")

    for (const rider of this.riders) {
      this.linkTo({rider, link: LinkKind.offline})
    }
  }

  reload(rider) {
    if (this.isRefusing) {
      return
    }

    count("reload")
    rider.connection.close()
    const opened = this.newRider()
    const [other] = this.riders.filter((another) => another !== rider)
    this.riders = [opened, other]
  }

  // A score saved in every list, and a server at fault every other time.
  crowd() {
    const [rider] = this.riders
    const {unsent} = rider.page
    this.faultyOneIn = 2

    for (const list of lists) {
      unsent.note({kind: FinishKind.finished, finishId: "saved", list, score: 1})
      const {open: {entryId}} = rider.keptOf(list)
      unsent.giveInitials({list, entryId, initials: INITIALS})
    }

    this.connect(rider)
  }

  step() {
    const rider = anyOf(this.riders, this.draw)
    const name = anyOf(steps, this.draw)
    this.storage.isFull = this.isRefusing && this.chance(REFUSED_WRITE_ONE_IN)
    this[name](rider)

    for (const each of this.riders) {
      this.act({rider: each, event: {kind: ViewEventKind.keptChanged}})
    }

    const stepMs = this.draw() % STEP_MS_MAX
    this.pass(stepMs)
  }

  // A server that answers, and connections that hold: every score with initials is
  // settled, and no screen waits.
  end() {
    this.isEnding = true
    this.storage.isFull = false

    for (const held of this.server.held.values()) {
      held.isAvailable = true
    }

    for (const rider of this.riders) {
      this.linkTo({rider, link: LinkKind.offline})
      this.linkTo({rider, link: LinkKind.live})
      this.act({rider, event: {kind: ViewEventKind.opened, list: null, isFromGame: false}})
    }

    this.pass(SETTLED_MS)

    for (const rider of this.riders) {
      this.act({rider, event: {kind: ViewEventKind.keptChanged}})
      const {messageText, noteText, isRetryOffered} = rider.page.shown()
      deepStrictEqual([messageText, noteText, isRetryOffered], [NO_TEXT, NO_TEXT, false], `${this.at}: every screen comes to rest`)
      const waiting = rider.page.unsent.listGiven()
      deepStrictEqual(waiting, [], `${this.at}: every score with initials is settled in the end`)
    }

    for (const [list, {rows}] of this.server.held) {
      const finishIds = []

      for (const {entryId} of rows) {
        if (this.finishIds.has(entryId)) {
          const finishId = this.finishIds.get(entryId)
          finishIds.push(finishId)
        }
      }

      strictEqual(new Set(finishIds).size, finishIds.length, `${this.at}: no finish is twice in ${list}`)
    }
  }
}

for (let seed = 1; seed <= PLAY_COUNT; seed += 1) {
  const play = new Play({seed, isRefusing: seed % REFUSING_PLAY_ONE_IN === 0})

  if (seed % CROWDED_PLAY_ONE_IN === 0) {
    play.crowd()
  }

  for (let stepCount = 0; stepCount < PLAY_STEP_COUNT; stepCount += 1) {
    play.step()
  }

  play.end()
}

const expectedCounts = [
  "asked",
  "sent",
  "own row",
  "passed",
  "emptied",
  "reload",
  "lost answer",
  "lost lists",
  "lost with the connection",
  "silence after a send",
  "silence after a read",
  "a send that waits its turn",
  "said to be stored",
  "said to be kept by the page",
  "heard too late",
  "heard entered",
  "heard notEntered",
  "heard refused",
  "heard busy",
  "heard unavailable"
]

for (const name of expectedCounts) {
  const times = eventCounts.get(name)
  ok(times >= EVENT_COUNT_MIN, `the random part comes often enough to ${name}: ${times}`)
}

console.log(`high scores play: all cases pass, ${PLAY_COUNT} random plays of ${PLAY_STEP_COUNT} steps`)
