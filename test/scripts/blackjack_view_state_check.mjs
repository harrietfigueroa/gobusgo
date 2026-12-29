// Checks what Blackjack's view does next: its state and the effects it asks for
// after each thing the rider, the window of the games, storage, or the games'
// worker does. Each case plays the view against the worker's own session over the
// games' built WebAssembly and against the stored settings over a storage of its
// own, with the seeds of its hands written out, a clock moved by hand, and each
// message between the page and the worker handed over when the case says so. The
// last part plays two such windows over one storage at random, from written seeds,
// with closes, reloads, presses at any moment and twice over, storage that is
// full for a while, and workers that fail. After every step it holds that the
// view sends nothing the rules refuse, hears a press only where it should, draws
// no state out of turn, says every change, and has a button that goes on. Run it
// after `mix gobusgo.assets.core` with
// `node test/scripts/blackjack_view_state_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual, fail, ok, strictEqual, throws} from "node:assert/strict"
import {readFileSync} from "node:fs"
import {RunWriteKind} from "../../assets/js/blackjack_progress.js"
import {blackjackGame} from "../../assets/js/blackjack_session.js"
import {
  FocusKind,
  KeyUse,
  PRESS_GUARD_MS,
  ScreenKind,
  ShownKind,
  ViewEffectKind,
  ViewEventKind,
  controlsOf,
  focusTargetOf,
  keyUseOf,
  noticeTextOf,
  openedView,
  shownKindOf,
  transition
} from "../../assets/js/blackjack_view_state.js"
import {NO_TEXT, QUESTION_TEXT, TAKEN_TEXT, UNSAVED_TEXT, changeText, refusalText, tableText, takenText} from "../../assets/js/blackjack_view_text.js"
import {AssertionError} from "../../assets/js/core/assert.js"
import {AnswerKind, BlackjackActionKind, BlackjackMove, BlackjackRefusal, BlackjackReplyKind, GameName, RequestKind} from "../../assets/js/games_messages.js"
import {createWorkerSessions} from "../../assets/js/games_worker_sessions.js"
import {RetiredStorageKey, StorageKey, openStoredSettings} from "../../assets/js/stored_settings.js"
import * as binding from "../../priv/static/assets/games/gobusgo_games.js"

const MODULE_URL = new URL("../../priv/static/assets/games/gobusgo_games_bg.wasm", import.meta.url)
// The first two deal hands that take a hit and are still in play, the third a
// natural, and the fourth a hand to split.
const HIT_SEED = 3
const OTHER_HIT_SEED = 4
const NATURAL_SEED = 11
const PAIR_SEED = 36
const SESSION = 1
const SPLIT_COUNT = 2
const SECOND_HAND = 2
const LOWEST_BET = 10
const BET = 20
const MIDDLE_BET = 50
const HIGHEST_BET = 100
// Chips that cover the bet of 20 and not the one of 50.
const CHIPS_SHORT = 45
const CHIPS_FIRST = 100
const ENTER = "Enter"
const SPACE = " "
// The time of a double click, and the least time a press waits after a drawing.
const GUARD_MS = 500
const TOGETHER_MS = 1000
const MESSAGE_COUNT_MAX = 100
const RUN_STEP_COUNT_MAX = 700

// The random part.
const PLAY_COUNT = 1200
const PLAY_STEP_COUNT = 320
const RELOAD_ONE_IN = 90
const PAUSE_ONE_IN = 25
const FAIL_ONE_IN = 160
const FULL_ONE_IN = 120
const DOUBLE_ONE_IN = 3
const HEARD_ONE_IN = 2
const MEETING_COUNT_MIN = 400
const REFLEX_MS = 90
const DOUBLE_CLICK_MS = 250
const WAITS_MS = Object.freeze([0, 1, REFLEX_MS, DOUBLE_CLICK_MS, GUARD_MS - 1, GUARD_MS, GUARD_MS + 1, TOGETHER_MS])

// A linear congruential generator, with the factors of Numerical Recipes, whose
// lowest bits repeat soonest.
const GENERATOR_FACTOR = 1_664_525
const GENERATOR_INCREMENT = 1_013_904_223
const LOW_BIT_COUNT = 8

const {hit, stand, double, split} = BlackjackMove
const DEAL = Object.freeze({kind: ViewEventKind.dealPicked})
const NEW_RUN = Object.freeze({kind: ViewEventKind.newRunPicked})
const RETRY = Object.freeze({kind: ViewEventKind.retryPicked})
const DEAL_FOCUS = Object.freeze({kind: FocusKind.deal})
const NEW_RUN_FOCUS = Object.freeze({kind: FocusKind.newRun})

binding.initSync({module: readFileSync(MODULE_URL)})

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

function moving(move) {
  return {kind: ViewEventKind.movePicked, move}
}

function betting(bet) {
  return {kind: ViewEventKind.betPicked, bet}
}

function moveFocus(move) {
  return {kind: FocusKind.move, move}
}

function betFocus(bet) {
  return {kind: FocusKind.bet, bet}
}

function listed(seeds) {
  const remaining = Array.from(seeds)

  return function next() {
    ok(remaining.length > 0, "a seed is drawn no more often than the case says")
    return remaining.shift()
  }
}

function isAct({kind}) {
  return kind === ViewEffectKind.act
}

function isGoingOn({kind}) {
  return kind === ViewEffectKind.act || kind === ViewEffectKind.start
}

function isFocusMove({kind}) {
  return kind === ViewEffectKind.focus
}

function isOfferedOne({isOffered}) {
  return isOffered
}

function isPickedOffer({isPicked, isOffered}) {
  return isPicked && isOffered
}

function withoutReply(table) {
  return {...table, reply: null}
}

// A storage of the keys the stored settings read, which can be full.
class SharedStorage {
  constructor() {
    this.isFull = false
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

    this.values.set(key, text)
  }

  removeItem(key) {
    this.values.set(key, null)
  }
}

let runCount = 0

function drawRunId() {
  runCount += 1
  return `run-${runCount}`
}

function noTimer() {
  fail("nothing of a run wakes by itself")
}

// The view in a window of its own, with its worker, over a `storage` it can share.
// `sent` holds the action of every message, and `live` the text of the live region.
class Page {
  constructor({storage = new SharedStorage(), seeds = [], drawSeed = listed(seeds), nowMs = 0} = {}) {
    this.nowMs = nowMs
    this.drawSeed = drawSeed
    this.settings = openStoredSettings({storage: () => storage, warn() { /* A full storage warns at each write. */ }})
    this.sent = []
    this.live = NO_TEXT
    this.said = []
    this.startCount = 0
    this.lastNumber = 0
    this.openSession()
    this.apply(openedView({atMs: nowMs}))
  }

  openSession() {
    this.toWorker = []
    this.toPage = []
    this.sessions = createWorkerSessions({
      games: {[GameName.blackjack]: blackjackGame({binding, drawSeed: this.drawSeed, drawRunId})},
      post: (answer) => { this.toPage.push(answer) },
      now() { return 0 },
      setTimer: noTimer,
      clearTimer: noTimer
    })
  }

  apply({state, effects}) {
    this.state = state
    this.effects = effects

    for (const effect of effects) {
      switch (effect.kind) {
        case ViewEffectKind.start:
          this.startCount += 1
          this.checkNumber(effect.number)
          this.openSession()
          this.post({kind: RequestKind.start, game: GameName.blackjack, session: SESSION, options: {number: effect.number, stored: this.settings.readBlackjackRun()}})
          break
        case ViewEffectKind.act:
          this.checkNumber(effect.action.number)
          this.sent.push(effect.action)
          this.post({kind: RequestKind.act, session: SESSION, action: {...effect.action, stored: this.settings.readBlackjackRun()}})
          break
        case ViewEffectKind.announce:
          this.say(effect.text)
          break
        case ViewEffectKind.focus:
          break
        default:
          fail(`an effect of the kind ${String(effect.kind)}`)
      }
    }
  }

  // No number is given twice, by a session that is started again either.
  checkNumber(number) {
    strictEqual(number, this.lastNumber + 1, "each message has the next number")
    this.lastNumber = number
  }

  post(request) {
    this.toWorker.push(structuredClone(request))
  }

  // Words that stand in the live region already are no news to a screen reader.
  say(text) {
    ok(text === NO_TEXT || text !== this.live, `the live region changes as it is written: ${text}`)
    this.live = text

    if (text !== NO_TEXT) {
      this.said.push(text)
    }
  }

  send(event) {
    this.apply(transition({state: this.state, event: {...event, atMs: this.nowMs}}))
  }

  wait(ms = GUARD_MS) {
    this.nowMs += ms
  }

  work() {
    this.sessions.receive(this.toWorker.shift())
  }

  // Has the page hear the next answer.
  hear() {
    const {kind, state, value} = structuredClone(this.toPage.shift())
    ok(kind !== AnswerKind.failed, "the session takes every message")

    if (kind === AnswerKind.state) {
      this.send({kind: ViewEventKind.received, state})
    } else if (kind === AnswerKind.store) {
      this.send({kind: ViewEventKind.wrote, outcome: this.settings.writeBlackjackRun(value)})
    }
  }

  isSettled() {
    return this.toWorker.length + this.toPage.length === 0
  }

  settle() {
    for (let count = 0; count < MESSAGE_COUNT_MAX; count += 1) {
      if (this.isSettled()) {
        return
      }

      if (this.toPage.length > 0) {
        this.hear()
      } else {
        this.work()
      }
    }

    fail("the page and the worker go on answering each other")
  }

  // The worker is given up, and nothing it had to say is heard.
  fail() {
    this.toWorker = []
    this.toPage = []
    this.send({kind: ViewEventKind.failed})
  }

  // A press once it is heard, and all that follows from it.
  press(event) {
    this.wait()
    this.send(event)
    this.settle()
  }

  close() {
    this.send({kind: ViewEventKind.paused})
  }

  reopen() {
    this.send({kind: ViewEventKind.reopened})
  }

  table() {
    return this.state.screen.table
  }

  // The table without the reply, which differs between two windows that show the
  // same.
  cards() {
    return withoutReply(this.table())
  }

  wholeText() {
    return tableText(this.table())
  }

  takenText() {
    return takenText(this.table())
  }

  // Whether the last event sent an action, and whether it moved focus.
  isActing() {
    return this.effects.some(isAct)
  }

  isFocusing() {
    return this.effects.some(isFocusMove)
  }

  shown() {
    return shownKindOf(this.state)
  }

  focus() {
    return focusTargetOf(this.state)
  }

  notice() {
    return noticeTextOf(this.state)
  }
}

function pageOf(options) {
  const page = new Page(options)
  page.settle()
  return page
}

// A page with its first hand dealt from `seed`, and in play or not.
function dealtPage({seed = HIT_SEED, seeds = [], bet = BET, storage} = {}) {
  const page = pageOf({storage, seeds: [seed, ...seeds]})
  page.press(betting(bet))
  page.press(DEAL)
  return page
}

// Checks that `press` does nothing at all.
function checkUnheard({page, press, name}) {
  const {state, sent} = page
  const sentCount = sent.length
  page.send(press)
  strictEqual(page.state, state, `nothing changes: ${name}`)
  deepStrictEqual(page.effects, [], `and nothing is asked for: ${name}`)
  strictEqual(page.sent.length, sentCount, `and nothing is sent: ${name}`)
}

const presses = [betting(LOWEST_BET), betting(BET), DEAL, moving(hit), moving(stand), moving(double), moving(split), NEW_RUN, RETRY]

strictEqual(PRESS_GUARD_MS, GUARD_MS, "a press waits for as long as a double click takes")

// The opening: a wait, in which no press is heard, and the table it ends with.
{
  const page = new Page({seeds: [HIT_SEED]})
  strictEqual(page.shown(), ShownKind.preparing, "the view waits for the worker")
  strictEqual(page.startCount, 1, "a session is started")
  deepStrictEqual(page.focus(), {kind: FocusKind.cover}, "with focus on the words of the wait")
  deepStrictEqual(controlsOf(page.state), {bets: [], moves: [], isNewRunOffered: false}, "and no control")
  page.wait()

  for (const press of presses) {
    checkUnheard({page, press, name: `a ${press.kind} before the first table`})
  }

  page.settle()
  strictEqual(page.shown(), ShownKind.betting, "a run begins")
  deepStrictEqual(page.focus(), DEAL_FOCUS, "with focus on Deal")
  strictEqual(page.state.screen.bet, LOWEST_BET, "and the lowest bet picked")
  strictEqual(page.live, NO_TEXT, "and nothing said")
  strictEqual(controlsOf(page.state).isNewRunOffered, false, "New run is not there before a hand is dealt")
  page.wait(GUARD_MS - 1)
  checkUnheard({page, press: DEAL, name: "a press just before the guard is over"})
  page.wait(1)
  checkUnheard({page, press: NEW_RUN, name: "a new run before the first hand"})
  checkUnheard({page, press: moving(hit), name: "a move with no hand"})
  checkUnheard({page, press: RETRY, name: "a retry with nothing failed"})
  page.send(DEAL)
  deepStrictEqual(page.sent, [{kind: BlackjackActionKind.deal, bet: LOWEST_BET, number: 2}], "the first press after it is")
}

{
  const page = dealtPage()
  strictEqual(page.live, page.wholeText(), "a deal is told whole")
  page.wait()
  page.send(moving(hit))
  strictEqual(page.live, NO_TEXT, "a press empties the live region, so that the same words again are news")
}

// While an answer is awaited no press is heard, nor in the time of a double click
// after it.
for (const press of [DEAL, moving(hit), moving(double)]) {
  const page = dealtPage({seeds: [OTHER_HIT_SEED]})

  if (press === DEAL) {
    page.press(moving(stand))
  }

  page.wait()
  page.send(press)
  const sentCount = page.sent.length

  for (const second of presses) {
    checkUnheard({page, press: second, name: `a ${second.kind} during the answer to ${press.kind}`})
  }

  page.settle()

  for (const second of presses) {
    checkUnheard({page, press: second, name: `a ${second.kind} right after the answer to ${press.kind}`})
  }

  page.wait(GUARD_MS - 1)
  checkUnheard({page, press: moving(hit), name: "a second click at the last moment"})
  strictEqual(page.sent.length, sentCount, "a double click acts once")
}

// The controls of each table.
{
  const page = dealtPage()
  const {bets, moves, isNewRunOffered} = controlsOf(page.state)
  deepStrictEqual(moves, [{move: hit, isOffered: true}, {move: stand, isOffered: true}, {move: double, isOffered: true}, {move: split, isOffered: false}], "every move is there, offered or not")
  strictEqual(isNewRunOffered, true, "and New run")
  const isBetOffered = bets.some(isOfferedOne)
  strictEqual(isBetOffered, false, "no bet is offered in a hand")
  page.wait()
  checkUnheard({page, press: moving(split), name: "a split of no pair"})
  checkUnheard({page, press: DEAL, name: "a deal in the middle of a hand"})
  checkUnheard({page, press: betting(BET), name: "a bet in the middle of a hand"})
  checkUnheard({page, press: moving("surrender"), name: "a move there is not"})
  page.press(moving(stand))
  const {chips} = page.table()
  const offers = Array.from([LOWEST_BET, BET, MIDDLE_BET, HIGHEST_BET], (bet) => ({bet, isPicked: bet === BET, isOffered: bet <= chips}))
  deepStrictEqual(controlsOf(page.state).bets, offers, "the last bet is picked again")
}

// The bet that is picked.
{
  const page = pageOf({seeds: [HIT_SEED, OTHER_HIT_SEED]})
  page.press(betting(HIGHEST_BET))
  strictEqual(page.state.screen.bet, HIGHEST_BET, "a press picks a bet")
  deepStrictEqual([page.sent, page.focus()], [[], betFocus(HIGHEST_BET)], "which sends nothing and keeps focus")
  page.send(betting(MIDDLE_BET))
  strictEqual(page.state.screen.bet, MIDDLE_BET, "and the next is heard at once, since the table stands")
  page.close()
  page.reopen()
  page.settle()
  strictEqual(page.state.screen.bet, MIDDLE_BET, "the bet stays over a close")
  deepStrictEqual(page.focus(), betFocus(MIDDLE_BET), "and so does focus")
  page.press(betting(HIGHEST_BET))
  page.press(DEAL)
  deepStrictEqual(page.sent[page.sent.length - 1], {kind: BlackjackActionKind.deal, bet: HIGHEST_BET, number: 3}, "the picked bet is dealt at")
  strictEqual(page.table().chips, 0, "with every chip on the table")
}

// The bet after a hand whose chips no longer cover it, and in a new run.
{
  const page = dealtPage({bet: MIDDLE_BET})
  page.press(moving(stand))
  const dealt = page.table()
  const bets = []

  for (const {bet} of dealt.bets) {
    bets.push({bet, isOffered: bet <= CHIPS_SHORT})
  }

  const table = {...dealt, chips: CHIPS_SHORT, bets, reply: {kind: BlackjackReplyKind.accepted, number: page.state.nextNumber}}
  page.close()
  page.reopen()
  page.toWorker = []
  page.send({kind: ViewEventKind.received, state: table})
  strictEqual(page.state.screen.bet, BET, "the highest bet the chips cover is picked in place of the last")
  const renewed = dealtPage({bet: MIDDLE_BET})
  renewed.press(NEW_RUN)
  renewed.press(NEW_RUN)
  strictEqual(renewed.state.screen.bet, LOWEST_BET, "a new run begins with the lowest")
}

// Focus after each act.
{
  const page = pageOf({seeds: [HIT_SEED, OTHER_HIT_SEED, NATURAL_SEED, HIT_SEED]})
  page.press(DEAL)
  deepStrictEqual(page.focus(), moveFocus(hit), "a deal moves focus to Hit")
  strictEqual(page.isFocusing(), true, "by an effect")
  page.press(moving(hit))
  deepStrictEqual([page.shown(), page.focus()], [ShownKind.playing, moveFocus(hit)], "a hit leaves it there")
  strictEqual(page.isFocusing(), false, "with nothing moved")
  page.press(moving(stand))
  deepStrictEqual([page.shown(), page.focus()], [ShownKind.betting, DEAL_FOCUS], "the end of a hand moves it to Deal")
  page.press(NEW_RUN)
  deepStrictEqual(page.focus(), NEW_RUN_FOCUS, "the question keeps it on New run")
  page.press(NEW_RUN)
  deepStrictEqual([page.table().riderHands, page.focus()], [[], DEAL_FOCUS], "and a new run moves it to Deal")
  page.press(DEAL)
  page.press(moving(stand))
  page.press(DEAL)
  deepStrictEqual([page.shown(), page.focus()], [ShownKind.betting, DEAL_FOCUS], "a natural leaves it on Deal")
}

// Focus on the hands of a split.
{
  const page = dealtPage({seed: PAIR_SEED})
  ok(page.table().moves.includes(split), "the hand is a pair")
  page.press(moving(split))
  strictEqual(page.table().riderHands.length, SPLIT_COUNT, "a split makes two hands")
  deepStrictEqual(page.focus(), moveFocus(hit), "and moves focus to Hit, since it is offered once")
  page.press(moving(stand))
  deepStrictEqual([page.table().handInPlay, page.focus()], [1, moveFocus(stand)], "Stand keeps it for the second hand")
}

// The question before a run is ended, and what takes it back.
{
  const takenBackBy = [
    {name: "a bet", isInPlay: false, act(page) { page.press(betting(BET)) }},
    {name: "a deal", isInPlay: false, act(page) { page.press(DEAL) }},
    {name: "a move", isInPlay: true, act(page) { page.press(moving(hit)) }},
    {name: "a close and an opening", isInPlay: true, act(page) { page.close(); page.reopen(); page.settle() }},
    {name: "a page that is hidden", isInPlay: false, act(page) { page.close() }}
  ]

  for (const {name, isInPlay, act} of takenBackBy) {
    const page = dealtPage({seeds: [OTHER_HIT_SEED]})

    if (!isInPlay) {
      page.press(moving(stand))
    }

    const sentCount = page.sent.length
    page.press(NEW_RUN)
    strictEqual(page.state.isRunQuestioned, true, `a run that is not over is asked about: ${name}`)
    strictEqual(page.sent.length, sentCount, `and nothing is sent: ${name}`)
    strictEqual(page.live, QUESTION_TEXT, `the question is said: ${name}`)
    page.wait(GUARD_MS - 1)
    checkUnheard({page, press: NEW_RUN, name: `a double click does not answer it: ${name}`})
    act(page)
    strictEqual(page.state.isRunQuestioned, false, `it is taken back: ${name}`)
    ok(page.live !== QUESTION_TEXT, `and out of the live region: ${name}`)
    page.press(NEW_RUN)
    strictEqual(page.state.isRunQuestioned, true, `and asked anew: ${name}`)
    strictEqual(page.live, QUESTION_TEXT, `aloud: ${name}`)
    page.press(NEW_RUN)
    deepStrictEqual([page.state.isRunQuestioned, page.table().riderHands], [false, []], `and the next press ends the run: ${name}`)
    strictEqual(page.live, "New run. You have 100 chips. Place your bet.", `and says so: ${name}`)
  }

  const page = dealtPage()
  page.press(NEW_RUN)
  page.wait()
  checkUnheard({page, press: moving(split), name: "a move that is not offered, over the question"})
  strictEqual(page.state.isRunQuestioned, true, "takes nothing back")
}

// A whole run: every hand dealt at once and stood on, and nothing asked at its end.
{
  const page = pageOf({drawSeed: numbersFrom(HIT_SEED)})
  let stepCount = 0

  while (page.shown() !== ShownKind.over) {
    stepCount += 1
    ok(stepCount < RUN_STEP_COUNT_MAX, "a run ends")

    if (page.shown() === ShownKind.betting) {
      page.press(DEAL)
    } else {
      page.press(moving(stand))
    }
  }

  deepStrictEqual(page.focus(), NEW_RUN_FOCUS, "the end of a run moves focus to New run")
  ok(page.live.includes("The run is over after hand"), "and is said")
  page.wait()
  checkUnheard({page, press: DEAL, name: "a deal after the end"})
  page.press(NEW_RUN)
  deepStrictEqual([page.table().riderHands, page.table().chips, page.focus()], [[], CHIPS_FIRST, DEAL_FOCUS], "one press begins the next")
}

function twoPages({seeds = [], otherSeeds = []} = {}) {
  const storage = new SharedStorage()
  const first = dealtPage({storage, seeds})
  const second = pageOf({storage, seeds: otherSeeds})
  deepStrictEqual(second.cards(), first.cards(), "the second window goes on with the hand of the first")
  strictEqual(second.live, first.wholeText(), "and tells the whole of it, since its rider has heard none")
  return {storage, first, second}
}

// A press on a hand another window has played on plays nothing, and the run that
// is drawn in its place is told as the other window's.
{
  const {first, second} = twoPages({otherSeeds: [OTHER_HIT_SEED]})
  first.press(moving(stand))
  second.press(moving(hit))
  deepStrictEqual(second.cards(), first.cards(), "the hand of the other window is drawn")
  strictEqual(second.live, first.takenText(), "and said to be its")
  strictEqual(second.notice(), TAKEN_TEXT, "and a line says so")
  deepStrictEqual(second.focus(), DEAL_FOCUS, "with focus on what goes on with it")
  checkUnheard({page: second, press: DEAL, name: "a double click on a hand taken from another window"})
  second.press(DEAL)
  strictEqual(second.notice(), NO_TEXT, "the line goes at the next press")
  strictEqual(second.table().handNumber, SECOND_HAND, "which is played")
}

// A new run agreed to over a hand that another window has played on is asked
// about again, over the hand that is drawn.
{
  const {first, second} = twoPages()
  second.press(NEW_RUN)
  first.press(moving(hit))
  second.press(NEW_RUN)
  deepStrictEqual([second.state.isRunQuestioned, second.cards()], [false, first.cards()], "the run goes on")
  deepStrictEqual(second.focus(), NEW_RUN_FOCUS, "with focus on New run")
  second.press(NEW_RUN)
  strictEqual(second.state.isRunQuestioned, true, "which asks")
  second.press(NEW_RUN)
  deepStrictEqual(second.table().riderHands, [], "before it ends it")
}

// A write that is `behind`: nothing is drawn until the stored run is, and it is
// said once.
{
  const {first, second} = twoPages()
  const before = first.table()
  first.wait()
  first.send(moving(hit))
  first.close()
  first.reopen()
  second.press(moving(stand))
  first.work()
  first.work()
  const saidCount = first.said.length

  while (first.toPage.length > 0) {
    first.hear()
    strictEqual(first.table(), before, "a card that was never stored is not drawn")
    strictEqual(first.said.length, saidCount, "nor said")
  }

  deepStrictEqual(first.sent[first.sent.length - 1], {kind: BlackjackActionKind.takeStored, number: 5}, "the stored run is asked for")
  first.wait()
  checkUnheard({page: first, press: moving(hit), name: "a press until it is drawn"})
  first.settle()
  deepStrictEqual(first.cards(), second.cards(), "and is drawn")
  strictEqual(first.live, second.takenText(), "and said")
}

// Of two openings in a row, the first takes the other window's run, and the
// second finds nothing new. Both are drawn, so the run is said to be another's.
{
  const {first, second} = twoPages()
  second.press(moving(stand))
  first.wait(TOGETHER_MS)
  first.close()
  first.reopen()
  first.close()
  first.reopen()
  first.settle()
  strictEqual(first.live, second.takenText(), "what the first answer says is not lost in the second")
  strictEqual(first.notice(), TAKEN_TEXT, "nor is the line")
}

// Storage that refuses the run: its line stands and is said once, with the card
// that came with it, until a write succeeds.
{
  const storage = new SharedStorage()
  const page = dealtPage({storage})
  storage.isFull = true
  const before = page.table()
  page.press(moving(hit))
  strictEqual(page.shown(), ShownKind.playing, "the hand goes on")
  strictEqual(page.notice(), UNSAVED_TEXT, "under a line that it is not saved")
  strictEqual(page.live, `${changeText({before, after: page.table()})} ${UNSAVED_TEXT}`, "which is said after the card")
  page.close()
  page.reopen()
  page.settle()
  strictEqual(page.notice(), UNSAVED_TEXT, "the line stays over a close")
  page.press(moving(stand))
  strictEqual(page.live.includes(UNSAVED_TEXT), false, "and is not said again")
  strictEqual(page.notice(), UNSAVED_TEXT, "while it stands")
  storage.isFull = false
  page.press(NEW_RUN)
  page.press(NEW_RUN)
  strictEqual(page.notice(), NO_TEXT, "a write that succeeds takes it away")
}

// A run that could not be saved gives way to one stored since, which is saved.
{
  const {storage, first, second} = twoPages()
  storage.isFull = true
  first.press(moving(hit))
  strictEqual(first.notice(), UNSAVED_TEXT, "the first window's run is not saved")
  storage.isFull = false
  second.press(moving(stand))
  first.press(moving(stand))
  strictEqual(first.notice(), TAKEN_TEXT, "the second one's, which it takes, is")
  storage.isFull = true
  first.wait(TOGETHER_MS)
  first.close()
  first.reopen()
  first.settle()
  strictEqual(first.live, NO_TEXT, "an opening that changes nothing says nothing")
}

// What comes at once is said together, and what the rider missed is said again.
{
  const {first, second} = twoPages()
  const before = first.table()
  first.wait()
  first.send(moving(hit))
  first.work()
  first.hear()
  second.press(moving(stand))
  second.press(moving(stand))
  first.close()
  first.reopen()
  first.hear()
  const hitText = changeText({before, after: first.table()})
  strictEqual(first.live, hitText, "the card is said")
  first.settle()
  strictEqual(first.live, `${hitText} ${second.takenText()}`, "with the other window's table after it, in one text")
}

{
  const page = dealtPage()
  const before = page.table()
  page.wait()
  page.send(moving(hit))
  page.close()
  page.settle()
  const text = changeText({before, after: page.table()})
  ok(text !== NO_TEXT, "a card drawn is news")
  strictEqual(page.live, text, "an answer to a closed window is drawn and said")
  page.wait(TOGETHER_MS)
  page.reopen()
  strictEqual(page.live, NO_TEXT, "a live region that comes back is emptied")
  page.settle()
  strictEqual(page.live, text, "and what was missed is said again")
  page.close()
  page.reopen()
  page.settle()
  strictEqual(page.live, text, "words cut short by a close are too")
  page.wait(TOGETHER_MS)
  page.close()
  page.reopen()
  page.settle()
  strictEqual(page.live, NO_TEXT, "and those that were heard are not")
  page.press(moving(stand))
  strictEqual(page.live.startsWith("You stand"), true, "the next act says its own words alone")
}

// A page that was hidden calls nothing as it is seen again, and the rider's press
// shows that they are back.
{
  const page = dealtPage()
  page.wait()
  page.send(moving(hit))
  page.close()
  page.settle()
  page.press(moving(stand))
  strictEqual(page.live.startsWith("You stand"), true, "a press on a page that was hidden is heard, and nothing old is said")
}

// The window opened by the first of two clicks.
{
  const page = dealtPage()
  page.wait()
  page.close()
  page.reopen()
  strictEqual(page.isFocusing(), true, "an opening gives focus back")
  page.settle()
  page.wait(GUARD_MS - 1)
  checkUnheard({page, press: moving(hit), name: "the second click of an opening"})
  page.wait(1)
  page.send(moving(hit))
  strictEqual(page.isActing(), true, "the guard ends")
}

// A worker that fails, and what Try again comes to.
{
  const page = new Page({seeds: [HIT_SEED]})
  page.wait()
  page.fail()
  strictEqual(page.shown(), ShownKind.failed, "a start that fails")
  deepStrictEqual(page.state.screen.message, {headline: "The game could not start", caption: "Try again, or reload the page."}, "says so")
  strictEqual(page.live, "The game could not start. Try again, or reload the page.", "aloud")
  deepStrictEqual(page.focus(), {kind: FocusKind.retry}, "with focus on Try again")

  for (const press of presses) {
    checkUnheard({page, press, name: `a ${press.kind} in the time of a double click`})
  }

  page.wait()

  for (const press of presses) {
    if (press !== RETRY) {
      checkUnheard({page, press, name: `a ${press.kind} over a failure`})
    }
  }

  page.send(RETRY)
  strictEqual(page.shown(), ShownKind.preparing, "a retry waits")
  strictEqual(page.live, NO_TEXT, "and empties the live region, for the next failure to be news")
  page.settle()
  strictEqual(page.shown(), ShownKind.betting, "and begins")
}

{
  const {storage, first: page} = twoPages()
  page.press(moving(hit))
  const before = page.table()
  page.wait()
  page.send(moving(stand))
  page.fail()
  const cardsBefore = withoutReply(before)
  strictEqual(page.state.screen.message.caption, "Try again to go on from your last saved action.", "a run that is stored goes on")
  page.close()
  page.reopen()
  page.settle()
  deepStrictEqual(page.cards(), cardsBefore, "from its last action, an opening being a retry too")
  strictEqual(page.live, tableText(before), "and is told whole")

  storage.isFull = true
  page.press(moving(hit))
  page.fail()
  strictEqual(page.state.screen.message.caption, "This run could not be saved. Try again to start a new one.", "a run that storage refused does not")
  strictEqual(page.notice(), NO_TEXT, "and its line goes with its table")
  page.press(RETRY)
  deepStrictEqual(page.table().riderHands, [], "and a new one begins")
  page.fail()
  strictEqual(page.state.screen.message.caption, "Try again to start your run.", "a run with no hand dealt has nothing to go on from")
}

{
  const {first, second} = twoPages()
  first.wait()
  first.send(moving(hit))
  second.press(moving(stand))
  first.work()
  first.hear()
  first.fail()
  strictEqual(first.state.screen.message.caption, "Try again to go on with the run from your other window.", "a run that another window has moved on")
  first.press(RETRY)
  deepStrictEqual(first.cards(), second.cards(), "goes on there")
}

// What a worker given up has said is not heard, and neither are the outcomes of
// its writes.
{
  const page = dealtPage()
  const table = page.table()
  page.fail()
  const {state} = page
  page.send({kind: ViewEventKind.received, state: table})
  page.send({kind: ViewEventKind.wrote, outcome: RunWriteKind.behind})
  page.send({kind: ViewEventKind.failed})
  strictEqual(page.state, state, "a failed screen stands")
}

// A refusal, which only a table that is not the session's could bring.
{
  const page = dealtPage()
  const table = page.table()
  page.wait()
  page.send(moving(hit))
  page.toWorker = []
  const reply = {kind: BlackjackReplyKind.refused, number: page.state.nextNumber - 1, reason: BlackjackRefusal.notPair}
  page.send({kind: ViewEventKind.received, state: {...table, reply}})
  strictEqual(page.live, refusalText(BlackjackRefusal.notPair), "a refusal is said")
  page.send(moving(hit))
  strictEqual(page.isActing(), true, "and holds nothing up, since the table stands")
  throws(() => page.send({kind: ViewEventKind.received, state: {...table, reply: {...reply, number: 1}}}), AssertionError, "an answer comes in its turn")
  throws(() => page.send({kind: "shuffled"}), AssertionError, "an event there is not")
}

// Keys. Enter and the space bar press the button that has focus, once.
{
  const {browser, dropped} = KeyUse
  const cases = [
    {name: "Enter on a button", key: ENTER, use: browser},
    {name: "a held Enter on a button", key: ENTER, isRepeated: true, use: dropped},
    {name: "a held space bar on a button", key: SPACE, isRepeated: true, use: dropped},
    {name: "a held space bar elsewhere, which scrolls", key: SPACE, isRepeated: true, isOnButton: false, use: browser},
    {name: "a held shortcut", key: ENTER, isRepeated: true, isShortcut: true, use: browser},
    {name: "Tab, held", key: "Tab", isRepeated: true, use: browser},
    {name: "Escape, which closes the window", key: "Escape", use: browser}
  ]

  for (const {name, key, use, isRepeated = false, isShortcut = false, isOnButton = true} of cases) {
    strictEqual(keyUseOf({key, isRepeated, isShortcut, isOnButton}), use, name)
  }
}

// Two windows at random. What each step has to hold is worked out here, from the
// messages and the clock, and not from the fields of the view's state.
class Player {
  constructor({storage, draw, counts}) {
    this.draw = draw
    this.counts = counts
    this.page = new Page({storage, drawSeed: draw})
    this.awaited = 1
    this.drawnNumberMin = 1
    this.guardedAtMs = 0
    this.questioned = null
    this.recent = []
    this.recentAtMs = 0
    this.isAway = false
  }

  isOneIn(count) {
    return this.draw() % count === 0
  }

  // Counts what an event sent, and has the harness's own numbers follow.
  follow() {
    for (const effect of this.page.effects) {
      if (isAct(effect)) {
        this.awaited += 1
      }

      if (effect.kind === ViewEffectKind.start) {
        this.awaited = 1
      }
    }
  }

  check() {
    const {page} = this
    const {state} = page
    const {kind, bet, move} = page.focus()
    const {bets, moves, isNewRunOffered} = controlsOf(state)
    const focusable = {
      [FocusKind.cover]: page.shown() === ShownKind.preparing,
      [FocusKind.retry]: page.shown() === ShownKind.failed,
      [FocusKind.deal]: page.shown() === ShownKind.betting,
      [FocusKind.bet]: bets.some((offer) => offer.isOffered && offer.bet === bet),
      [FocusKind.move]: moves.some((offer) => offer.isOffered && offer.move === move),
      [FocusKind.newRun]: isNewRunOffered
    }
    strictEqual(focusable[kind], true, `focus is on a control that is offered: ${kind} over ${page.shown()}`)

    if (page.shown() === ShownKind.betting) {
      const isPickOffered = bets.some(isPickedOffer)
      strictEqual(isPickOffered, true, "the picked bet is offered")
    }

    if (this.awaited === 0) {
      this.checkGoingOn()
    }
  }

  // From where nothing is awaited, a press goes on once the guard is over.
  checkGoingOn() {
    const {page} = this
    const mains = {
      [ShownKind.betting]: DEAL,
      [ShownKind.playing]: moving(hit),
      [ShownKind.over]: NEW_RUN,
      [ShownKind.failed]: RETRY
    }
    const event = {...mains[page.shown()], atMs: page.nowMs + GUARD_MS}
    const {effects} = transition({state: page.state, event})
    const isGone = effects.some(isGoingOn)
    ok(isGone, `a press goes on from ${page.shown()}`)
  }

  // Notes `text`, said now, and checks that the live region holds it with every
  // other text of this moment.
  checkSaid(text) {
    const {page} = this

    if (page.nowMs - this.recentAtMs >= TOGETHER_MS) {
      this.recent = []
    }

    this.recent.push(text)
    this.recentAtMs = page.nowMs

    for (const part of this.recent) {
      ok(page.live.includes(part), `what comes at once is all said: ${part}`)
    }
  }

  hear() {
    const {page} = this
    const [answer] = page.toPage
    const {screen: before} = page.state
    const isState = answer.kind === AnswerKind.state
    page.effects = []
    page.hear()
    this.follow()

    if (!isState) {
      const isBehind = page.effects.some(isAct)

      if (isBehind) {
        this.drawnNumberMin = page.sent[page.sent.length - 1].number
        this.counts.behind += 1
      }

      strictEqual(page.state.screen, before, "a write draws nothing")
      return
    }

    this.awaited -= 1
    this.checkDrawn({state: answer.state, before})
  }

  checkDrawn({state, before}) {
    const {page, counts} = this
    const {reply} = state
    ok(reply.kind !== BlackjackReplyKind.refused, `nothing is sent that the rules refuse: ${String(reply.reason)}`)

    if (reply.number < this.drawnNumberMin) {
      strictEqual(page.state.screen, before, "no state is drawn before the stored run is taken")
      counts.undrawn += 1
      return
    }

    deepStrictEqual(page.table(), state, "every other state is drawn")
    const isTaken = reply.kind === BlackjackReplyKind.playedElsewhere
    const isFirst = before.kind !== ScreenKind.table
    const isKept = !isFirst && JSON.stringify(withoutReply(before.table)) === JSON.stringify(withoutReply(state))
    const isChange = !isFirst && !isKept
    const isNews = isTaken || !isKept

    if (isTaken) {
      counts.taken += 1
      strictEqual(page.notice(), TAKEN_TEXT, "a run of another window is said to be its")
      this.checkSaid(takenText(state))
    } else if (isChange) {
      this.checkSaid(changeText({before: before.table, after: state}))
    }

    if (isNews) {
      this.guardedAtMs = page.nowMs
      this.questioned = null
    }
  }

  // A press at any moment of any button, of one that is not there too.
  press() {
    const {page} = this
    const press = anyOf(presses, this.draw)
    this.pressOne(press)

    if (this.isOneIn(DOUBLE_ONE_IN)) {
      page.wait(anyOf(WAITS_MS, this.draw) % GUARD_MS)
      this.pressOne(press)
    }
  }

  pressOne(press) {
    const {page, counts} = this
    const isHeard = this.awaited === 0 && page.nowMs - this.guardedAtMs >= GUARD_MS

    if (!isHeard) {
      checkUnheard({page, press, name: `a ${press.kind} that comes too soon`})
      counts.unheard += 1
      return
    }

    const shown = page.shown()
    const table = page.table()
    const wasQuestioned = this.questioned === table && table !== undefined
    page.send(press)
    this.follow()
    const acts = page.effects.filter(isAct)
    ok(acts.length <= 1, "a press acts once")
    const isDone = page.effects.length > 0
    const isRunEnded = press === NEW_RUN && acts.length === 1
    const isRetried = press === RETRY && shown === ShownKind.failed

    if (isDone) {
      this.recent = []
      this.questioned = null
    }

    if (isRunEnded) {
      ok(shown === ShownKind.over || wasQuestioned, "no run is ended without its question")
      counts.newRun += 1
    }

    const isQuestioned = isDone && page.live === QUESTION_TEXT

    if (isQuestioned) {
      this.questioned = table
      this.guardedAtMs = page.nowMs
    }

    if (isRetried) {
      this.restarted()
    }
  }

  restarted() {
    strictEqual(this.page.shown(), ShownKind.preparing, "a retry starts again")
    this.drawnNumberMin = 1
    this.guardedAtMs = this.page.nowMs
    this.recent = []
  }

  leave() {
    this.page.close()
    this.follow()
    this.questioned = null
    this.recent = []
    this.isAway = true
    this.counts.closed += 1
  }

  comeBack() {
    const wasFailed = this.page.shown() === ShownKind.failed
    this.page.reopen()
    this.follow()
    this.isAway = false
    this.recent = []
    this.guardedAtMs = this.page.nowMs

    if (wasFailed) {
      this.restarted()
    }
  }

  failWorker() {
    const {page, counts} = this
    page.fail()
    this.awaited = 0
    this.guardedAtMs = page.nowMs
    this.questioned = null
    this.checkSaid(page.state.screen.message.caption)
    counts.failed += 1
  }

  step() {
    const {page} = this

    // A page that is hidden comes back with no call, and a closed window with one.
    if (this.isAway) {
      const isBack = this.isOneIn(PAUSE_ONE_IN) && page.isSettled()
      this.isAway = !isBack

      if (this.isOneIn(DOUBLE_ONE_IN)) {
        this.comeBack()
        return
      }
    }

    const isFailing = this.isOneIn(FAIL_ONE_IN) && page.shown() !== ShownKind.failed

    if (isFailing) {
      this.failWorker()
      return
    }

    if (this.isOneIn(PAUSE_ONE_IN)) {
      this.leave()
      return
    }

    page.wait(anyOf(WAITS_MS, this.draw))
    const isHeardNow = page.toPage.length > 0 && this.isOneIn(HEARD_ONE_IN)
    const isWorkedNow = page.toWorker.length > 0 && this.isOneIn(HEARD_ONE_IN)

    if (isHeardNow) {
      this.hear()
    } else if (isWorkedNow) {
      page.work()
    } else if (!this.isAway) {
      this.press()
    }
  }

  finish() {
    const {page} = this

    while (!page.isSettled()) {
      if (page.toPage.length > 0) {
        this.hear()
      } else {
        page.work()
      }
    }

    strictEqual(this.awaited, 0, "every answer has come")
    this.check()
  }
}

{
  const totals = {behind: 0, undrawn: 0, taken: 0, unheard: 0, newRun: 0, closed: 0, failed: 0, reload: 0, full: 0}

  for (let seed = 0; seed < PLAY_COUNT; seed += 1) {
    const draw = numbersFrom(seed)
    const storage = new SharedStorage()
    const players = [new Player({storage, draw, counts: totals}), new Player({storage, draw, counts: totals})]

    try {
      for (let count = 0; count < PLAY_STEP_COUNT; count += 1) {
        const index = draw() % players.length

        if (draw() % FULL_ONE_IN === 0) {
          storage.isFull = !storage.isFull
          totals.full += 1
        }

        if (draw() % RELOAD_ONE_IN === 0) {
          players[index] = new Player({storage, draw, counts: totals})
          totals.reload += 1
        } else {
          players[index].step()
        }

        players[index].check()
      }

      for (const player of players) {
        player.finish()
      }
    } catch (error) {
      throw new Error(`the random play of seed ${seed} breaks a rule`, {cause: error})
    }
  }

  for (const [name, count] of Object.entries(totals)) {
    ok(count >= MEETING_COUNT_MIN, `the random plays meet often enough: ${name}, ${count}`)
  }

  console.log(`blackjack view state: ${PLAY_COUNT} random plays`, totals)
}

console.log("blackjack view state: all cases pass")
