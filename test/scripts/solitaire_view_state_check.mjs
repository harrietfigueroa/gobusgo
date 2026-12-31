// Checks what Solitaire's view does next: its state and the effects it asks
// for after each thing the rider, the window of the games, storage, or the
// games' worker does. Each case plays the view against the worker's own
// session over the games' built WebAssembly, with the seeds of its deals
// written out, a clock moved by hand, and each message between the two handed
// over when the case says so. One deal is won three times, by taps,
// by keys, and by dragging, and the three send the same moves. Run it after
// `mix gobusgo.assets.core` with `node test/scripts/solitaire_view_state_check.mjs`;
// it exits non-zero on the first case that differs.

import {deepStrictEqual, fail, ok, strictEqual} from "node:assert/strict"
import {readFileSync} from "node:fs"
import {
  AnswerKind,
  CardSuit,
  SolitaireActionKind,
  SolitaireAgreementKind,
  SolitaireMoveKind,
  SolitairePhase,
  SolitaireRefusal,
  SolitaireReplyKind
} from "../../assets/js/games_messages.js"
import {WakeKind} from "../../assets/js/games_worker_sessions.js"
import {textOfCards} from "../../assets/js/playing_card_record_text.js"
import {NO_PLACE, PlaceKind, controlOfPile, isControl, isSamePlace, pileOf, runFrom} from "../../assets/js/solitaire_board.js"
import {NO_AGREEMENT, NO_STORED_GAME, StoredGameKind, isBehind} from "../../assets/js/solitaire_progress.js"
import {solitaireGame} from "../../assets/js/solitaire_session.js"
import {textOfMoves} from "../../assets/js/solitaire_record_text.js"
import {
  FocusTarget,
  HELD_COUNT_MAX,
  KeyUse,
  ScreenKind,
  ShownKind,
  ViewEffectKind,
  ViewEventKind,
  focusTargetOf,
  keyUseOf,
  liftsOf,
  openedView,
  pickedCardsOf,
  shownKindOf,
  transition
} from "../../assets/js/solitaire_view_state.js"
import {CAUGHT_UP_TEXT, NEW_DEAL_TEXT, NO_TEXT, QUESTION_TEXT, refusalText} from "../../assets/js/solitaire_view_text.js"
import * as binding from "../../priv/static/assets/games/gobusgo_games.js"

const MODULE_URL = new URL("../../priv/static/assets/games/gobusgo_games_bg.wasm", import.meta.url)
// Each gives a deal at the first attempt. The first deals, on its columns from
// the first, the 9 and 10 of spades, the 10 of hearts, the 5 of spades, the 9
// of clubs, the 7 of hearts, and the king of hearts.
const FIRST_SEED = 1
const SECOND_SEED = 2
const THIRD_SEED = 3
const NINE_OF_SPADES = 8
const TEN_OF_SPADES = 9
const TEN_OF_HEARTS = 22
const KING_OF_HEARTS = 25
const NINE_OF_CLUBS = 34
const TEN_COLUMN = 2
const NINE_COLUMN = 4
const STEP_COUNT_MAX = 2000
const KEY_COUNT_MAX = 40
const POINTER = 5
const OTHER_POINTER = 6
const TURN_CODE = 257
const TURN_OVER_CODE = 272
const CARD_COUNT_UNIT = 256
const PLACE_UNIT = 16
const WASTE_NUMBER = 1
const FOUNDATION_NUMBER_FIRST = 2
const COLUMN_NUMBER_FIRST = 6
const suits = Object.values(CardSuit)
const storingActions = [SolitaireActionKind.newDeal, SolitaireActionKind.resume, SolitaireActionKind.catchUp]
const STOCK = Object.freeze({kind: PlaceKind.stock})

binding.initSync({module: readFileSync(MODULE_URL)})
const firstDeal = binding.solitaireAttemptDeal(FIRST_SEED)

const SECOND_MS = 1000
const START_PX = 100
const LIFT_PX = 20
// The start of a session has the first number.
const MOVE_NUMBERS = Object.freeze(Object.values({first: 2, second: 3, third: 4}))

function lastOf(list) {
  return list[list.length - 1]
}

function isPlay({kind}) {
  return kind === SolitaireActionKind.play
}

function isFocusEffect({kind}) {
  return kind === ViewEffectKind.focus
}

function numberIn({number}) {
  return number
}

// Checks a count against one written out by hand.
function counts({actual, count, message}) {
  strictEqual(actual, count, message)
}

function drawSecondSeed() {
  return SECOND_SEED
}

function cardPlace(card) {
  return {kind: PlaceKind.card, card}
}

function columnPlace(column) {
  return {kind: PlaceKind.column, column}
}

function foundationPlace(suit) {
  return {kind: PlaceKind.foundation, suit}
}

function copyOf(value) {
  return JSON.parse(JSON.stringify(value))
}

// The rules with a search that never finds a deal.
function missedDeal(seed) {
  return {kind: binding.solitaireAttemptKindNames().missed, nextSeed: seed + 1}
}

const NO_DEALS = {...binding, solitaireAttemptDeal: missedDeal}

// A page and a worker with a message queue each way. `sent` holds every action
// the page sent, `said` each text it announced, and `focusCount` how many times
// it moved focus.
class Table {
  constructor({seeds = [FIRST_SEED], storage = {stored: NO_STORED_GAME}, rules = binding} = {}) {
    this.seeds = Array.from(seeds)
    this.game = solitaireGame(rules, () => this.seeds.shift())
    this.storage = storage
    this.nowMs = 0
    this.wake = {kind: WakeKind.none}
    this.toWorker = []
    this.toPage = []
    this.sent = []
    this.said = []
    this.focusCount = 0
    this.startCount = 0
    this.apply(openedView())
  }

  apply({state, effects}) {
    this.state = state
    this.effects = effects

    for (const effect of effects) {
      switch (effect.kind) {
        case ViewEffectKind.start:
          this.startCount += 1
          this.toWorker.push({kind: "start", options: {number: effect.number, stored: this.storage.stored}})
          break
        case ViewEffectKind.act:
          this.sent.push(effect.action)
          this.toWorker.push(this.withStored(effect.action))
          break
        case ViewEffectKind.announce:
          this.said.push(effect.text)
          break
        case ViewEffectKind.focus:
          this.focusCount += 1
          break
        default:
          fail(`an effect of the kind ${String(effect.kind)}`)
      }
    }
  }

  withStored(action) {
    if (storingActions.includes(action.kind)) {
      return {...action, stored: this.storage.stored}
    }

    return action
  }

  send(event) {
    this.apply(transition({state: this.state, event}))
  }

  // Has the worker hear the next message, or wake where it is due.
  work() {
    const [message, ...rest] = this.toWorker
    const {nowMs} = this
    let step

    if (message === undefined) {
      step = this.game.wake({session: this.session, nowMs})
    } else if (message.kind === "start") {
      step = this.game.start({options: message.options, nowMs})
    } else {
      step = this.game.act({session: this.session, action: message, nowMs})
    }

    this.toWorker = rest
    this.session = step.session
    this.wake = step.wake
    this.toPage = [...this.toPage, ...copyOf(step.answers)]
  }

  // Has the page hear the next answer.
  hear() {
    const answer = this.toPage.shift()

    if (answer.kind === AnswerKind.state) {
      this.send({kind: ViewEventKind.received, state: answer.state})
      return
    }

    if (isBehind({stored: this.storage.stored, value: answer.value})) {
      this.send({kind: ViewEventKind.fellBehind})
      return
    }

    this.storage.stored = {kind: StoredGameKind.found, record: answer.value.record}
  }

  isWorkDue() {
    const isWakeDue = this.wake.kind === WakeKind.due && this.wake.atMs <= this.nowMs
    return this.toWorker.length > 0 || isWakeDue
  }

  // Runs the worker until it has nothing to do, its answers still on their way.
  workAll() {
    for (let count = 0; count < STEP_COUNT_MAX; count += 1) {
      if (!this.isWorkDue()) {
        return
      }

      this.work()
    }

    fail("the worker went on past its bound")
  }

  // Hands every message over until none is left.
  settle() {
    for (let count = 0; count < STEP_COUNT_MAX; count += 1) {
      if (this.toPage.length > 0) {
        this.hear()
      } else if (this.isWorkDue()) {
        this.work()
      } else {
        return
      }
    }

    fail("the page and the worker went on past their bound")
  }

  tick(ms) {
    this.nowMs += ms
    this.settle()
  }

  tap(place, isByPointer = true) {
    this.send({kind: ViewEventKind.tapped, place, isByPointer})
  }

  // A key on the control of the board that has focus, as a browser has it.
  press(key) {
    const use = keyUseOf({state: this.state, key, isRepeated: false, isShortcut: false, isOnBoard: true, isOnButton: true})

    if (use === KeyUse.view) {
      this.send({kind: ViewEventKind.keyPressed, key})
      return
    }

    strictEqual(use, KeyUse.browser, `the key ${key} is heard`)
    this.tap(this.state.focus, false)
  }

  get board() {
    strictEqual(this.state.screen.kind, ScreenKind.board, "a board is shown")
    return this.state.screen.board
  }

  get shown() {
    return shownKindOf(this.state)
  }

  get moves() {
    return this.sent.filter(isPlay)
  }

  get lastSent() {
    return lastOf(this.sent)
  }

  get lastSaid() {
    return lastOf(this.said)
  }
}

function dealt(options) {
  const table = new Table(options)
  table.settle()
  strictEqual(table.shown, ShownKind.playing, "a deal is shown")
  return table
}

function wastePlace(table) {
  return controlOfPile({board: table.board, pile: {kind: PlaceKind.waste}})
}

function pileOfNumber(number) {
  if (number === WASTE_NUMBER) {
    return {kind: PlaceKind.waste}
  }

  if (number < COLUMN_NUMBER_FIRST) {
    return foundationPlace(suits[number - FOUNDATION_NUMBER_FIRST])
  }

  return columnPlace(number - COLUMN_NUMBER_FIRST)
}

// What the rider takes and where to, for the move that `code` writes.
function carryOf({code, board}) {
  const places = code % CARD_COUNT_UNIT
  const cardCount = Math.floor(code / CARD_COUNT_UNIT)
  const source = pileOfNumber(Math.floor(places / PLACE_UNIT))
  const pile = pileOfNumber(places % PLACE_UNIT)
  const {card: top} = controlOfPile({board, pile: source})

  if (source.kind !== PlaceKind.column) {
    return {card: top, pile, move: {kind: SolitaireMoveKind.carry, source, target: pile}}
  }

  const card = board.columns[source.column].faceUpCards.at(-cardCount)
  return {card, pile, move: {kind: SolitaireMoveKind.carry, source: {...source, cardCount}, target: pile}}
}

function carryByTaps({table, card, pile}) {
  table.tap(cardPlace(card))
  deepStrictEqual(table.state.pick, cardPlace(card), "a tap picks a card")
  table.tap(controlOfPile({board: table.board, pile}))
}

// Moves focus with the arrows alone: to the pile, and then up it.
function walkTo({table, place}) {
  const pile = pileOf({board: table.board, place})

  for (let count = 0; count < KEY_COUNT_MAX; count += 1) {
    if (isSamePlace({place: table.state.focus, other: place})) {
      return
    }

    const focusPile = pileOf({board: table.board, place: table.state.focus})

    if (isSamePlace({place: focusPile, other: pile})) {
      table.press("ArrowUp")
    } else {
      table.press("ArrowRight")
    }
  }

  fail("the arrows reach every place")
}

function carryByKeys({table, card, pile}) {
  walkTo({table, place: controlOfPile({board: table.board, pile: pileOf({board: table.board, place: cardPlace(card)})})})
  walkTo({table, place: cardPlace(card)})
  table.press("Enter")
  deepStrictEqual(table.state.pick, cardPlace(card), "Enter picks a card")
  walkTo({table, place: controlOfPile({board: table.board, pile})})
  table.press(" ")
}

function lift({table, card, x = 0, y = LIFT_PX}) {
  table.send({kind: ViewEventKind.pointerPressed, pointerId: POINTER, place: cardPlace(card), x: START_PX, y: START_PX})
  table.send({kind: ViewEventKind.pointerMoved, pointerId: POINTER, x: START_PX + x, y: START_PX + y})
}

function release({table, pile}) {
  table.send({kind: ViewEventKind.pointerReleased, pointerId: POINTER, pile})
}

function carryByDrag({table, card, pile}) {
  const run = runFrom({board: table.board, card})
  lift({table, card})
  deepStrictEqual(liftsOf(table.state), [{cards: run, x: 0, y: LIFT_PX}], "a drag lifts a card and those on it")
  release({table, pile})
  table.tap(cardPlace(card))
}

function turnByTap(table) {
  table.tap(STOCK)
}

function turnByKeys(table) {
  walkTo({table, place: STOCK})
  table.press("Enter")
}

// Wins the first deal by the moves the core's search found, and gives the
// actions sent.
function wonDeal({carry, turn}) {
  const table = dealt()
  const expected = []

  for (const [index, code] of firstDeal.solution.entries()) {
    table.nowMs += 100
    const number = table.state.nextNumber

    if (code === TURN_CODE) {
      expected.push({kind: SolitaireActionKind.play, number, move: {kind: SolitaireMoveKind.turnStock}})
      turn(table)
    } else if (code === TURN_OVER_CODE) {
      expected.push({kind: SolitaireActionKind.play, number, move: {kind: SolitaireMoveKind.turnWasteOver}})
      turn(table)
    } else {
      const {card, pile, move} = carryOf({code, board: table.board})
      expected.push({kind: SolitaireActionKind.play, number, move})
      carry({table, card, pile})
      table.settle()

      if (table.shown === ShownKind.playing) {
        deepStrictEqual(table.state.focus, cardPlace(card), `focus stays with the card of the move ${index}`)
      }
    }

    table.settle()
    const {phase} = table.board
    ok(phase === SolitairePhase.running || phase === SolitairePhase.won, "the game goes on")
    ok(isControl({board: table.board, place: table.state.focus}), `focus is on a control after the move ${index}`)
    deepStrictEqual(table.state.pick, NO_PLACE, `nothing is picked after the move ${index}`)
    deepStrictEqual(liftsOf(table.state), [], `and nothing is lifted after the move ${index}`)
  }

  strictEqual(table.shown, ShownKind.won, "the last move wins")
  strictEqual(focusTargetOf(table.state), FocusTarget.button, "and focus is on the button that deals")
  deepStrictEqual(lastOf(table.effects), {kind: ViewEffectKind.focus}, "to which it is moved")
  ok(table.lastSaid.startsWith("Solved in "), "the win is announced")
  deepStrictEqual(table.moves, expected, "each move is sent once, as the core found it")
  return table.moves
}

{
  const byTaps = wonDeal({carry: carryByTaps, turn: turnByTap})
  const byKeys = wonDeal({carry: carryByKeys, turn: turnByKeys})
  const byDrags = wonDeal({carry: carryByDrag, turn: turnByTap})
  strictEqual(byTaps.length, firstDeal.solution.length, "a deal is won by taps")
  deepStrictEqual(byKeys, byTaps, "the keys send what the taps send")
  deepStrictEqual(byDrags, byTaps, "and so does dragging")
}

// The first open: a deal is made, and then shown.
{
  const table = new Table()
  deepStrictEqual(table.effects, [{kind: ViewEffectKind.start, number: 1}, {kind: ViewEffectKind.focus}], "an open starts a session and takes focus")
  strictEqual(table.shown, ShownKind.preparing, "and waits for the worker")
  strictEqual(focusTargetOf(table.state), FocusTarget.cover, "with focus on the words in the board's place")
  table.work()
  table.hear()
  strictEqual(table.shown, ShownKind.dealing, "the search is shown")
  table.settle()
  strictEqual(table.shown, ShownKind.playing, "and then the deal")
  strictEqual(focusTargetOf(table.state), FocusTarget.place, "with focus on the board")
  deepStrictEqual(table.state.focus, cardPlace(NINE_OF_SPADES), "on the first column's card")
  deepStrictEqual(lastOf(table.effects), {kind: ViewEffectKind.focus}, "to which it is moved")
  deepStrictEqual(table.sent, [], "a deal waits for its first move")
}

// A stored game goes on, once its board is drawn, and a won one shows its win.
{
  const storage = {stored: NO_STORED_GAME}
  const before = dealt({storage})
  before.tap(STOCK)
  before.settle()
  const table = new Table({seeds: [], storage})
  table.work()
  table.hear()
  strictEqual(table.board.phase, SolitairePhase.paused, "a stored game opens paused")
  strictEqual(table.shown, ShownKind.playing, "and is shown at once")
  deepStrictEqual(table.sent, [{kind: SolitaireActionKind.resume, number: 2}], "with its clock asked for")
  table.settle()
  strictEqual(table.board.phase, SolitairePhase.running, "and started")
  strictEqual(table.sent.length, 1, "once")
  deepStrictEqual(table.said, [], "and nothing said")

  const {record} = storage.stored
  const wonStorage = {stored: {kind: StoredGameKind.found, record: {...record, moves: textOfMoves(firstDeal.solution), elapsedMs: 254_000, isWon: true}}}
  const reloaded = new Table({seeds: [SECOND_SEED], storage: wonStorage})
  reloaded.settle()
  strictEqual(reloaded.shown, ShownKind.won, "a won game shows its win")
  deepStrictEqual(reloaded.sent, [], "and asks for no clock")
  reloaded.tap(cardPlace(KING_OF_HEARTS))
  reloaded.send({kind: ViewEventKind.undoPicked})
  deepStrictEqual(reloaded.sent, [], "it takes no move and no undo")
  reloaded.send({kind: ViewEventKind.mainPicked})
  strictEqual(reloaded.shown, ShownKind.dealing, "its button deals at once")
  reloaded.settle()
  strictEqual(reloaded.shown, ShownKind.playing, "another game")
  counts({actual: reloaded.board.dealNumber, count: 2, message: "the next one"})
  strictEqual(reloaded.lastSaid, NEW_DEAL_TEXT, "which is announced")
}

// A pause and a resume.
{
  const table = dealt()
  table.tap(STOCK)
  table.settle()
  table.tap(cardPlace(KING_OF_HEARTS))
  table.nowMs += SECOND_MS
  table.work()
  table.send({kind: ViewEventKind.paused})
  strictEqual(table.shown, ShownKind.paused, "a pause covers the board before the worker answers")
  deepStrictEqual(table.state.pick, NO_PLACE, "and puts the card down")
  deepStrictEqual(table.effects, [{kind: ViewEffectKind.act, action: {kind: SolitaireActionKind.pause, number: 3}}, {kind: ViewEffectKind.focus}], "is sent, and moves focus")
  strictEqual(focusTargetOf(table.state), FocusTarget.button, "to the button that goes on")
  table.hear()
  strictEqual(table.board.elapsedMs, SECOND_MS, "a state of the clock on its way is drawn")
  strictEqual(table.shown, ShownKind.paused, "and leaves the cover")
  table.settle()
  const sentCount = table.sent.length
  table.send({kind: ViewEventKind.paused})
  table.tap(STOCK)
  table.tap(cardPlace(KING_OF_HEARTS))
  table.send({kind: ViewEventKind.undoPicked})
  lift({table, card: KING_OF_HEARTS})
  strictEqual(table.sent.length, sentCount, "a paused game sends nothing")
  deepStrictEqual([table.state.pick, liftsOf(table.state)], [NO_PLACE, []], "and picks and lifts nothing")
  table.send({kind: ViewEventKind.mainPicked})
  strictEqual(table.shown, ShownKind.playing, "a resume uncovers the board at once")
  deepStrictEqual(lastOf(table.effects), {kind: ViewEffectKind.focus}, "and moves focus")
  table.settle()
  strictEqual(table.board.phase, SolitairePhase.running, "with the clock on")
  table.send({kind: ViewEventKind.mainPicked})
  table.settle()
  strictEqual(table.shown, ShownKind.paused, "the same button pauses")
  table.send({kind: ViewEventKind.reopened})
  table.settle()
  strictEqual(table.shown, ShownKind.playing, "a window opened again goes on")
  strictEqual(table.board.phase, SolitairePhase.running, "with its clock")
}

// A game that waits for its first move is covered by a pause too.
{
  const table = dealt()
  table.send({kind: ViewEventKind.paused})
  table.settle()
  strictEqual(table.shown, ShownKind.paused, "a deal not begun is covered")
  table.send({kind: ViewEventKind.reopened})
  table.settle()
  strictEqual(table.shown, ShownKind.playing, "and uncovered")
  strictEqual(table.board.phase, SolitairePhase.ready, "with its clock still to start")
  table.tap(STOCK)
  table.settle()
  strictEqual(table.board.waste.length, 1, "and takes a move")
}

// A pause during a search, before the worker's first answer and after it.
{
  for (const isHeard of [false, true]) {
    const table = new Table({seeds: [FIRST_SEED, SECOND_SEED]})

    if (isHeard) {
      table.work()
      table.hear()
    }

    table.send({kind: ViewEventKind.paused})
    table.settle()
    strictEqual(table.shown, ShownKind.dealPaused, "a pause ends a search")
    strictEqual(focusTargetOf(table.state), FocusTarget.button, "with focus on the button that goes on")
    table.send({kind: ViewEventKind.reopened})
    ok(table.shown === ShownKind.dealing || table.shown === ShownKind.preparing, "a reopen searches again")
    table.settle()
    strictEqual(table.shown, ShownKind.playing, "and shows its deal")
  }
}

// A deal on its way as the rider closes the window stays covered.
{
  const table = new Table()
  table.workAll()
  table.send({kind: ViewEventKind.paused})
  table.settle()
  strictEqual(table.shown, ShownKind.paused, "a deal that arrives after a pause is covered")
}

// A search with no deal, and another try.
{
  const table = new Table({seeds: [FIRST_SEED, SECOND_SEED, FIRST_SEED], rules: NO_DEALS})
  table.settle()
  strictEqual(table.shown, ShownKind.unavailable, "a search can find nothing")
  strictEqual(table.lastSaid, table.state.screen.message.headline, "which is announced")
  strictEqual(focusTargetOf(table.state), FocusTarget.button, "with focus on the button that tries again")
  table.send({kind: ViewEventKind.mainPicked})
  strictEqual(table.shown, ShownKind.dealing, "another try searches")
  deepStrictEqual(table.lastSent, {kind: SolitaireActionKind.newDeal, number: 2, agreed: NO_AGREEMENT}, "for a new deal")
  table.settle()
  strictEqual(table.shown, ShownKind.unavailable, "and can find nothing again")
  const saidCount = table.said.length
  table.send({kind: ViewEventKind.paused})
  table.settle()
  strictEqual(table.said.length, saidCount, "a pause then says nothing again")
}

// A worker that fails, before a board and in play.
{
  const table = new Table()
  table.send({kind: ViewEventKind.failed})
  strictEqual(table.shown, ShownKind.failed, "a failure is shown")
  const {headline} = table.state.screen.message
  strictEqual(table.lastSaid, headline, "and announced")
  table.send({kind: ViewEventKind.paused})
  table.send({kind: ViewEventKind.fellBehind})
  deepStrictEqual(table.sent, [], "a failed worker is sent nothing")
  table.toWorker = []
  table.send({kind: ViewEventKind.reopened})
  counts({actual: table.startCount, count: 2, message: "a window opened again starts a session"})
  table.settle()
  strictEqual(table.shown, ShownKind.playing, "which plays")
  table.tap(STOCK)
  table.send({kind: ViewEventKind.undoPicked})
  table.send({kind: ViewEventKind.failed})
  ok(table.state.screen.message.headline !== headline, "a failure in play has words of its own")
  table.toWorker = []
  table.send({kind: ViewEventKind.mainPicked})
  counts({actual: table.startCount, count: 3, message: "Try again starts a session"})
  strictEqual(table.shown, ShownKind.preparing, "and waits for it")
  table.settle()
  strictEqual(table.board.waste.length, 0, "with nothing left of what was under way")
  table.tap(STOCK)
  table.settle()
  strictEqual(table.board.waste.length, 1, "and the game is played on")
}

// Picking a card, and what a second tap does.
{
  const table = dealt()
  table.tap(cardPlace(TEN_OF_SPADES))
  deepStrictEqual(table.state.pick, cardPlace(TEN_OF_SPADES), "a tap picks a card")
  deepStrictEqual(pickedCardsOf(table.state), [TEN_OF_SPADES], "which is marked")
  deepStrictEqual(table.sent, [], "and sends nothing")
  table.tap(cardPlace(TEN_OF_SPADES))
  deepStrictEqual(table.state.pick, NO_PLACE, "a tap on the picked card puts it down")
  table.tap(foundationPlace(CardSuit.spades))
  deepStrictEqual([table.state.pick, table.sent], [NO_PLACE, []], "a tap on an empty pile with nothing picked does nothing")

  table.tap(cardPlace(TEN_OF_SPADES))
  table.tap(cardPlace(TEN_OF_HEARTS))
  strictEqual(table.sent.length, 1, "a second tap tries the move")
  deepStrictEqual(table.state.pick, cardPlace(TEN_OF_SPADES), "and the card stays picked until the answer")
  table.settle()
  strictEqual(table.lastSaid, refusalText(SolitaireRefusal.doesNotFollow), "a refusal is said with its reason")
  deepStrictEqual(table.state.pick, cardPlace(TEN_OF_HEARTS), "and the card tapped is picked in its place")
  deepStrictEqual(table.state.focus, cardPlace(TEN_OF_HEARTS), "where focus stays")

  table.tap(foundationPlace(CardSuit.hearts))
  table.settle()
  strictEqual(table.lastSaid, refusalText(SolitaireRefusal.notNext), "a refusal on an empty pile")
  deepStrictEqual(table.state.pick, NO_PLACE, "leaves nothing picked")

  table.tap(cardPlace(NINE_OF_SPADES))
  table.tap(cardPlace(TEN_OF_HEARTS))
  deepStrictEqual(table.effects, [{kind: ViewEffectKind.announce, text: NO_TEXT}, {kind: ViewEffectKind.act, action: table.lastSent}], "a move empties the live region first, so the same words are news again")
  table.settle()
  strictEqual(table.lastSaid, "9 of spades moved to column 3.", "a move is said")
  deepStrictEqual(table.state.focus, cardPlace(NINE_OF_SPADES), "focus goes with the card")
  const isMoved = table.effects.some(isFocusEffect)
  ok(isMoved, "and is moved")
  table.tap(cardPlace(TEN_OF_HEARTS))
  deepStrictEqual(pickedCardsOf(table.state), [TEN_OF_HEARTS, NINE_OF_SPADES], "a card is picked with those on it")
  table.tap(cardPlace(NINE_OF_SPADES))
  table.settle()
  deepStrictEqual(table.lastSent.move.target, columnPlace(TEN_COLUMN), "another card of the same column is a move for the rules to judge")
  deepStrictEqual(table.state.pick, cardPlace(NINE_OF_SPADES), "and becomes the pick")

  table.tap(cardPlace(KING_OF_HEARTS))
  table.settle()
  table.tap(columnPlace(0))
  table.settle()
  ok(table.lastSaid.startsWith("King of hearts moved to column 1. "), "a king goes to an empty column")
  ok(table.lastSaid.endsWith(" turned up in column 7."), "and the card it uncovers is said")
}

// The waste is no place to move to, so a tap on its card picks it, and a tap
// on the stock turns it whatever is picked.
{
  const table = dealt()
  table.tap(cardPlace(KING_OF_HEARTS))
  table.tap(STOCK)
  deepStrictEqual(table.lastSent.move, {kind: SolitaireMoveKind.turnStock}, "a tap on the stock turns it")
  deepStrictEqual(table.state.pick, NO_PLACE, "and puts the picked card down")
  table.settle()
  deepStrictEqual(table.state.focus, STOCK, "focus stays on the stock")
  const [wasteCard] = table.board.waste
  table.tap(cardPlace(KING_OF_HEARTS))
  table.tap(cardPlace(wasteCard))
  strictEqual(table.sent.length, 1, "no move ends on the waste")
  deepStrictEqual(table.state.pick, cardPlace(wasteCard), "so its card is picked")

  for (let count = table.board.stockCount; count > 0; count -= 1) {
    table.tap(STOCK)
    table.settle()
  }

  table.tap(STOCK)
  deepStrictEqual(table.lastSent.move, {kind: SolitaireMoveKind.turnWasteOver}, "an empty stock turns the waste over")
  table.settle()
  strictEqual(table.lastSaid, "The deck is turned over.", "which is said")
}

// What the rider does while an answer is waited for is held, in order, and
// done on the board of the answer.
{
  const table = dealt()
  table.tap(cardPlace(NINE_OF_SPADES))
  table.tap(cardPlace(TEN_OF_HEARTS))
  table.tap(cardPlace(KING_OF_HEARTS))
  table.tap(cardPlace(TEN_OF_SPADES))
  table.tap(STOCK)
  strictEqual(table.sent.length, 1, "a move waits for the answer to the one before it")
  table.tick(0)
  counts({actual: table.sent.length, count: 3, message: "and then each is sent"})
  deepStrictEqual(table.sent[1].move, {kind: SolitaireMoveKind.carry, source: {kind: PlaceKind.column, column: 6, cardCount: 1}, target: columnPlace(1)}, "in its order")
  deepStrictEqual(table.lastSent.move, {kind: SolitaireMoveKind.turnStock}, "to the last")
  const numbers = Array.from(table.sent, numberIn)
  deepStrictEqual(numbers, MOVE_NUMBERS, "each with a number of its own")

  // A run moves while a tap on what it left is held, so the tap that was meant
  // for a card finds it where it went.
  table.tap(cardPlace(NINE_OF_CLUBS))
  table.tap(cardPlace(NINE_OF_SPADES))
  table.tap(cardPlace(TEN_OF_HEARTS))
  table.tap(foundationPlace(CardSuit.hearts))
  table.settle()
  const last = table.lastSent.move
  counts({actual: last.source.cardCount, count: 2, message: "a held tap is worked out on the new board"})
}

// The clock's states and the wait for an answer.
{
  const table = dealt()
  table.tap(STOCK)
  table.settle()
  table.nowMs += SECOND_MS
  table.work()
  table.tap(cardPlace(NINE_OF_SPADES))
  table.tap(cardPlace(TEN_OF_HEARTS))
  table.tap(STOCK)
  strictEqual(table.toPage.length, 1, "a state of the clock is on its way")
  table.hear()
  strictEqual(table.board.elapsedMs, SECOND_MS, "it is drawn")
  counts({actual: table.sent.length, count: 2, message: "and is not taken for the answer"})
  deepStrictEqual(table.state.pick, cardPlace(NINE_OF_SPADES), "the card stays picked")
  table.settle()
  counts({actual: table.sent.length, count: 3, message: "the answer lets the next move go"})
}

// The number held is bounded.
{
  const table = dealt()

  for (let count = 0; count < HELD_COUNT_MAX + HELD_COUNT_MAX; count += 1) {
    table.tap(STOCK)
  }

  strictEqual(table.state.held.length, HELD_COUNT_MAX, "no more is held than the bound")
  table.settle()
  strictEqual(table.board.waste.length, HELD_COUNT_MAX + 1, "and each of those is done")
}

// Focus that the rider moved on while a move was judged stays where it is.
{
  const table = dealt()
  table.tap(cardPlace(NINE_OF_SPADES))
  table.tap(cardPlace(TEN_OF_HEARTS))
  table.press("ArrowRight")
  const {focus} = table.state
  table.settle()
  deepStrictEqual(table.state.focus, focus, "focus is not taken from where the rider went")
}

// A screen reader and a script put focus on a card with no key and no tap. The
// arrows go on from there, and nothing else changes.
{
  const table = dealt()
  table.tap(cardPlace(TEN_OF_HEARTS))
  table.send({kind: ViewEventKind.focused, place: cardPlace(NINE_OF_CLUBS)})
  deepStrictEqual(table.state.focus, cardPlace(NINE_OF_CLUBS), "focus is where it was put")
  deepStrictEqual(table.effects, [], "and is moved nowhere")
  deepStrictEqual(table.state.pick, cardPlace(TEN_OF_HEARTS), "a pick stays")
  table.press("ArrowLeft")
  const pile = pileOf({board: table.board, place: table.state.focus})
  deepStrictEqual(pile, columnPlace(NINE_COLUMN - 1), "an arrow goes on from there")
  table.send({kind: ViewEventKind.paused})
  const {focus} = table.state
  table.send({kind: ViewEventKind.focused, place: STOCK})
  deepStrictEqual(table.state.focus, focus, "a covered board keeps its place")
}

// A new deal in a started game.
{
  const table = dealt({seeds: [FIRST_SEED, SECOND_SEED, FIRST_SEED]})
  table.send({kind: ViewEventKind.newDealPicked})
  strictEqual(table.shown, ShownKind.dealing, "a game not begun is dealt over at once")
  table.settle()
  strictEqual(table.lastSaid, NEW_DEAL_TEXT, "a new deal is announced")
  deepStrictEqual(lastOf(table.effects), {kind: ViewEffectKind.focus}, "and takes focus")
  table.tap(STOCK)
  table.settle()
  const sentCount = table.sent.length
  table.send({kind: ViewEventKind.newDealPicked})
  strictEqual(table.state.isDealQuestioned, true, "a started game asks once more")
  strictEqual(focusTargetOf(table.state), FocusTarget.newDeal, "with focus on the button that asks")
  strictEqual(table.lastSaid, QUESTION_TEXT, "and says so")
  strictEqual(table.sent.length, sentCount, "and sends nothing")
  table.tick(SECOND_MS)
  strictEqual(table.state.isDealQuestioned, true, "the clock leaves the question")

  const others = {
    tap: () => table.tap(wastePlace(table)),
    undo: () => table.send({kind: ViewEventKind.undoPicked}),
    stock: () => table.tap(STOCK),
    arrow: () => table.press("ArrowRight"),
    pause: () => table.send({kind: ViewEventKind.paused}),
    resume: () => table.send({kind: ViewEventKind.reopened}),
    drag: () => lift({table, card: wastePlace(table).card})
  }

  for (const [name, act] of Object.entries(others)) {
    if (!table.state.isDealQuestioned) {
      table.send({kind: ViewEventKind.newDealPicked})
    }

    strictEqual(table.state.isDealQuestioned, true, `the question is asked before the ${name}`)
    act()
    table.settle()
    strictEqual(table.state.isDealQuestioned, false, `the ${name} takes the question back`)
  }

  release({table, pile: NO_PLACE})
  table.nowMs += SECOND_MS
  table.work()
  table.send({kind: ViewEventKind.newDealPicked})
  table.send({kind: ViewEventKind.newDealPicked})
  deepStrictEqual([table.lastSent.kind, table.lastSent.agreed], [SolitaireActionKind.newDeal, {kind: SolitaireAgreementKind.deal, dealNumber: 2}], "a second press deals, and names the game it ends")
  strictEqual(table.shown, ShownKind.dealing, "and says so at once")
  table.hear()
  strictEqual(table.shown, ShownKind.dealing, "a state of the game before, on its way, brings no board back")
  table.settle()
  counts({actual: table.board.dealNumber, count: 3, message: "the next deal comes"})
  deepStrictEqual(table.state.focus, controlOfPile({board: table.board, pile: columnPlace(0)}), "with focus on its first column")
}

// A first move and a new deal pressed before it is answered.
{
  const table = dealt({seeds: [FIRST_SEED, SECOND_SEED]})
  table.tap(STOCK)
  table.send({kind: ViewEventKind.newDealPicked})
  table.settle()
  strictEqual(table.shown, ShownKind.playing, "a game whose first move is under way is not dealt over")
  strictEqual(table.state.isDealQuestioned, true, "before the rider is asked")
}

// Undo.
{
  const table = dealt()
  table.send({kind: ViewEventKind.undoPicked})
  deepStrictEqual(table.sent, [], "a deal has nothing to undo")
  table.tap(STOCK)
  table.settle()
  const [card] = table.board.waste
  table.tap(cardPlace(card))
  table.send({kind: ViewEventKind.undoPicked})
  deepStrictEqual(table.lastSent, {kind: SolitaireActionKind.undo, number: 3}, "an undo is sent with a number")
  table.settle()
  ok(table.lastSaid.endsWith(" is back in the deck."), "and said")
  deepStrictEqual(table.state.pick, NO_PLACE, "with nothing picked")
  deepStrictEqual(table.state.focus, STOCK, "focus on a card that is gone goes to its pile, and from an empty waste to the stock")
  ok(!table.effects.some(isFocusEffect), "and an undo takes no focus from its button")

  table.tap(cardPlace(NINE_OF_SPADES))
  table.tap(cardPlace(TEN_OF_HEARTS))
  table.settle()
  table.tap(columnPlace(0))
  table.send({kind: ViewEventKind.undoPicked})
  table.settle()
  deepStrictEqual(table.state.focus, cardPlace(NINE_OF_SPADES), "focus on an empty column goes to the card that fills it")
  strictEqual(table.lastSaid, "Undone: 9 of spades is back in column 1.", "an undone move is said")
}

// The use of each key.
{
  const idle = dealt()
  const picked = dealt()
  picked.tap(cardPlace(KING_OF_HEARTS))
  const lifted = dealt()
  lift({table: lifted, card: KING_OF_HEARTS})
  const {browser, view, dropped} = KeyUse
  const cases = [
    {name: "an arrow on the board", key: "ArrowUp", use: view},
    {name: "a held arrow on the board", key: "ArrowUp", isRepeated: true, use: view},
    {name: "an arrow on another button", key: "ArrowUp", isOnBoard: false, use: browser},
    {name: "Enter on a button", key: "Enter", use: browser},
    {name: "Space on a button", key: " ", use: browser},
    {name: "a held Enter", key: "Enter", isRepeated: true, use: dropped},
    {name: "a held Space", key: " ", isRepeated: true, use: dropped},
    {name: "a held Enter on another button", key: "Enter", isOnBoard: false, isRepeated: true, use: dropped},
    {name: "Space on no button", key: " ", isOnBoard: false, isOnButton: false, use: browser},
    {name: "Escape with nothing picked", key: "Escape", use: browser},
    {name: "Escape with a card picked", table: picked, key: "Escape", use: view},
    {name: "Escape with a card picked and focus elsewhere", table: picked, key: "Escape", isOnBoard: false, use: view},
    {name: "Escape with a card lifted", table: lifted, key: "Escape", use: view},
    {name: "a held Escape", key: "Escape", isRepeated: true, use: dropped},
    {name: "a shortcut", key: "ArrowLeft", isShortcut: true, use: browser},
    {name: "Escape as a shortcut", table: picked, key: "Escape", isShortcut: true, use: browser},
    {name: "Tab", key: "Tab", use: browser},
    {name: "a letter", key: "n", use: browser}
  ]

  for (const {name, table = idle, key, isRepeated = false, isShortcut = false, isOnBoard = true, isOnButton = true, use} of cases) {
    strictEqual(keyUseOf({state: table.state, key, isRepeated, isShortcut, isOnBoard, isOnButton}), use, name)
  }

  picked.press("Escape")
  deepStrictEqual(picked.state.pick, NO_PLACE, "Escape puts the picked card down")
  deepStrictEqual(picked.sent, [], "and sends nothing")
  strictEqual(picked.shown, ShownKind.playing, "and the game goes on")
  lifted.press("Escape")
  deepStrictEqual(liftsOf(lifted.state), [], "Escape puts lifted cards back")
  release({table: lifted, pile: columnPlace(0)})
  deepStrictEqual(lifted.sent, [], "and their release moves nothing")

  idle.press("ArrowUp")
  deepStrictEqual(idle.state.focus, foundationPlace(CardSuit.spades), "an arrow moves focus")
  deepStrictEqual(idle.effects, [{kind: ViewEffectKind.focus}], "and asks for it")
}

// Escape while a move is judged: the card tapped is not picked in place of the
// one put down.
{
  const table = dealt()
  table.tap(cardPlace(TEN_OF_SPADES))
  table.tap(cardPlace(TEN_OF_HEARTS))
  table.press("Escape")
  table.settle()
  deepStrictEqual(table.state.pick, NO_PLACE, "nothing is picked")
}

// Dragging.
{
  const table = dealt()
  table.tap(cardPlace(TEN_OF_SPADES))
  table.send({kind: ViewEventKind.pointerPressed, pointerId: POINTER, place: cardPlace(NINE_OF_SPADES), x: 10, y: 10})
  table.send({kind: ViewEventKind.pointerMoved, pointerId: POINTER, x: 13, y: 14})
  deepStrictEqual(liftsOf(table.state), [], "a finger that shakes lifts nothing")
  release({table, pile: columnPlace(0)})
  table.tap(cardPlace(NINE_OF_SPADES))
  strictEqual(table.sent.length, 1, "and its click is a tap")
  table.settle()

  table.send({kind: ViewEventKind.pointerPressed, pointerId: POINTER, place: cardPlace(NINE_OF_SPADES), x: 10, y: 10})
  table.send({kind: ViewEventKind.pointerMoved, pointerId: OTHER_POINTER, x: 90, y: 90})
  deepStrictEqual(liftsOf(table.state), [], "another pointer moves nothing")
  table.send({kind: ViewEventKind.pointerMoved, pointerId: POINTER, x: 10, y: 17})
  deepStrictEqual(liftsOf(table.state), [{cards: [NINE_OF_SPADES], x: 0, y: 7}], "a few pixels lift the card")
  deepStrictEqual(table.state.pick, NO_PLACE, "and put the picked one down")
  table.send({kind: ViewEventKind.pointerMoved, pointerId: POINTER, x: 60, y: 12})
  deepStrictEqual(liftsOf(table.state), [{cards: [NINE_OF_SPADES], x: 50, y: 2}], "which follows the finger")
  release({table, pile: columnPlace(TEN_COLUMN)})
  deepStrictEqual(table.lastSent.move, {kind: SolitaireMoveKind.carry, source: {kind: PlaceKind.column, column: 0, cardCount: 1}, target: columnPlace(TEN_COLUMN)}, "a drop asks for the move")
  deepStrictEqual(liftsOf(table.state), [{cards: [NINE_OF_SPADES], x: 50, y: 2}], "and the card stays where it was dropped")
  table.tap(cardPlace(NINE_OF_SPADES))
  deepStrictEqual([table.state.pick, table.state.held], [NO_PLACE, []], "the click after a drop is no tap")
  table.nowMs += SECOND_MS
  table.settle()
  deepStrictEqual(liftsOf(table.state), [], "until the answer puts it in its place")
  deepStrictEqual(table.board.columns[TEN_COLUMN].faceUpCards, [TEN_OF_HEARTS, NINE_OF_SPADES], "on the column")
  table.tap(cardPlace(NINE_OF_SPADES))
  deepStrictEqual(table.state.pick, cardPlace(NINE_OF_SPADES), "and the next click is a tap")

  lift({table, card: TEN_OF_HEARTS})
  release({table, pile: foundationPlace(CardSuit.hearts)})
  table.tap(cardPlace(TEN_OF_HEARTS), false)
  table.settle()
  deepStrictEqual(liftsOf(table.state), [], "a refused drop puts the cards back")
  const reason = refusalText(SolitaireRefusal.severalCards)
  ok(table.said.includes(reason), "and says why")
  deepStrictEqual(table.state.pick, cardPlace(TEN_OF_HEARTS), "a click that no pointer made is a tap, after a drop too")

  const sentCount = table.sent.length
  lift({table, card: KING_OF_HEARTS})
  release({table, pile: NO_PLACE})
  deepStrictEqual([table.sent.length, liftsOf(table.state)], [sentCount, []], "a drop over no pile puts the card back")
  deepStrictEqual(table.state.focus, cardPlace(KING_OF_HEARTS), "with focus on it")
  lift({table, card: KING_OF_HEARTS})
  table.send({kind: ViewEventKind.pointerCanceled, pointerId: OTHER_POINTER})
  strictEqual(liftsOf(table.state).length, 1, "another pointer's cancel ends nothing")
  table.send({kind: ViewEventKind.pointerCanceled, pointerId: POINTER})
  deepStrictEqual(liftsOf(table.state), [], "a cancel puts the card back")
  table.tap(cardPlace(KING_OF_HEARTS))
  deepStrictEqual(table.state.pick, cardPlace(KING_OF_HEARTS), "and leaves the next click a tap")

  table.tap(cardPlace(KING_OF_HEARTS))
  lift({table, card: KING_OF_HEARTS})
  table.send({kind: ViewEventKind.pointerPressed, pointerId: OTHER_POINTER, place: cardPlace(TEN_OF_SPADES), x: 1, y: 1})
  deepStrictEqual(liftsOf(table.state), [], "a second finger puts the card back")
  table.send({kind: ViewEventKind.pointerMoved, pointerId: POINTER, x: 300, y: 300})
  table.send({kind: ViewEventKind.pointerMoved, pointerId: OTHER_POINTER, x: 300, y: 300})
  release({table, pile: columnPlace(0)})
  table.tap(cardPlace(KING_OF_HEARTS))
  deepStrictEqual([table.sent.length, table.state.pick, liftsOf(table.state)], [sentCount, NO_PLACE, []], "and neither finger lifts, drops, or taps until it is up")

  table.send({kind: ViewEventKind.pointerPressed, pointerId: POINTER, place: STOCK, x: 1, y: 1})
  table.send({kind: ViewEventKind.pointerMoved, pointerId: POINTER, x: 50, y: 50})
  deepStrictEqual(liftsOf(table.state), [], "the stock is not lifted")
}

// A drag, and what arrives in the middle of it.
{
  const table = dealt()
  table.tap(STOCK)
  table.settle()
  lift({table, card: KING_OF_HEARTS})
  table.tick(SECOND_MS)
  strictEqual(liftsOf(table.state).length, 1, "a state of the clock leaves a drag")
  release({table, pile: NO_PLACE})

  table.tap(cardPlace(NINE_OF_SPADES), false)
  table.tap(cardPlace(TEN_OF_HEARTS), false)
  lift({table, card: KING_OF_HEARTS})
  table.settle()
  strictEqual(liftsOf(table.state).length, 1, "and so does a board on which the lifted card stands as it did")
  release({table, pile: columnPlace(0)})
  table.settle()
  deepStrictEqual(table.board.columns[0].faceUpCards, [KING_OF_HEARTS], "which can then be dropped")

  table.send({kind: ViewEventKind.undoPicked})
  lift({table, card: KING_OF_HEARTS})
  table.settle()
  deepStrictEqual(liftsOf(table.state), [], "a board that moves the lifted card ends the drag")
  const sentCount = table.sent.length
  release({table, pile: columnPlace(0)})
  table.tap(cardPlace(KING_OF_HEARTS))
  deepStrictEqual([table.sent.length, table.state.pick], [sentCount, NO_PLACE], "and its release is neither a drop nor a tap")

  lift({table, card: KING_OF_HEARTS})
  table.send({kind: ViewEventKind.paused})
  deepStrictEqual(liftsOf(table.state), [], "a pause ends a drag")
  release({table, pile: columnPlace(0)})
  table.settle()
  strictEqual(table.moves.length, sentCount - 1, "and its release moves nothing")
}

// A board of another size, and a drag whose pointer the browser took away,
// with the finger still down.
{
  const table = dealt()
  table.send({kind: ViewEventKind.dragStopped})
  table.tap(cardPlace(KING_OF_HEARTS))
  deepStrictEqual(table.state.pick, cardPlace(KING_OF_HEARTS), "with no drag there is nothing to stop")
  table.tap(cardPlace(KING_OF_HEARTS))
  lift({table, card: KING_OF_HEARTS})
  table.send({kind: ViewEventKind.dragStopped})
  deepStrictEqual(liftsOf(table.state), [], "a drag that is stopped puts the card back")
  table.send({kind: ViewEventKind.pointerMoved, pointerId: POINTER, x: 300, y: 300})
  release({table, pile: columnPlace(0)})
  table.tap(cardPlace(KING_OF_HEARTS))
  deepStrictEqual([table.sent.length, table.state.pick, liftsOf(table.state)], [0, NO_PLACE, []], "and its finger lifts, drops, and taps nothing until it is up")
  table.tap(cardPlace(KING_OF_HEARTS))
  deepStrictEqual(table.state.pick, cardPlace(KING_OF_HEARTS), "and the next click is a tap")
}

// A drop made while an answer is waited for stays where it was let go, and is
// asked for on the board of the answer.
{
  const table = dealt()
  lift({table, card: NINE_OF_SPADES, x: 80, y: 5})
  release({table, pile: columnPlace(TEN_COLUMN)})
  lift({table, card: KING_OF_HEARTS, x: -200, y: 1})
  release({table, pile: columnPlace(0)})
  strictEqual(table.sent.length, 1, "the second drop waits")
  deepStrictEqual(liftsOf(table.state), [{cards: [NINE_OF_SPADES], x: 80, y: 5}, {cards: [KING_OF_HEARTS], x: -200, y: 1}], "with both cards where they were dropped")
  table.settle()
  deepStrictEqual(table.board.columns[0].faceUpCards, [KING_OF_HEARTS], "and is made once the column is empty")

  const other = dealt()
  other.tap(cardPlace(NINE_OF_SPADES))
  other.tap(cardPlace(TEN_OF_HEARTS))
  lift({table: other, card: TEN_OF_HEARTS})
  release({table: other, pile: foundationPlace(CardSuit.hearts)})
  other.settle()
  strictEqual(other.sent.length, 1, "a held drop of a card that another now lies on moves nothing")
  deepStrictEqual(liftsOf(other.state), [], "and its card goes back")
}

// Two windows on one game.
{
  const storage = {stored: NO_STORED_GAME}
  const here = dealt({storage})
  here.tap(STOCK)
  here.settle()
  const there = new Table({seeds: [], storage})
  there.settle()
  there.tap(STOCK)
  there.settle()
  there.tap(STOCK)
  there.settle()

  here.nowMs += SECOND_MS
  here.tap(cardPlace(NINE_OF_SPADES))
  here.tap(cardPlace(TEN_OF_HEARTS))
  here.work()
  here.hear()
  strictEqual(here.toPage.length, 1, "the value to store follows the board")
  here.nowMs += SECOND_MS
  here.work()
  here.hear()
  strictEqual(here.lastSent.kind, SolitaireActionKind.catchUp, "a write that is behind asks for the game that is ahead")
  here.tap(STOCK)
  const sentCount = here.sent.length
  strictEqual(here.toPage.length, 1, "a state of the clock comes first")
  here.hear()
  strictEqual(here.sent.length, sentCount, "and a move waits for the board that is ahead")
  here.work()
  here.hear()
  ok(here.said.includes(CAUGHT_UP_TEXT), "which is announced")
  counts({actual: here.board.waste.length, count: 3, message: "and drawn"})
  deepStrictEqual(here.lastSent.move, {kind: SolitaireMoveKind.turnStock}, "before the move is sent")
  here.settle()
  counts({actual: here.board.waste.length, count: 4, message: "and made on it"})
  counts({actual: storage.stored.record.revision, count: 4, message: "and stored"})

  // A window that is behind as it is opened again, or resumed, waits for the
  // newer board as well.
  there.send({kind: ViewEventKind.paused})
  there.settle()
  there.send({kind: ViewEventKind.reopened})
  there.tap(STOCK)
  counts({actual: there.moves.length, count: 2, message: "a move waits for the answer of a resume"})
  there.settle()
  counts({actual: there.board.waste.length, count: 5, message: "and is made on the board that is ahead"})
}

// A catch-up that finds nothing newer lets the rider go on.
{
  const table = dealt()
  table.tap(STOCK)
  table.settle()
  table.send({kind: ViewEventKind.fellBehind})
  table.tap(STOCK)
  table.settle()
  counts({actual: table.board.waste.length, count: 2, message: "in a running game"})
  strictEqual(table.said.includes(CAUGHT_UP_TEXT), false, "with nothing said of it")
  table.send({kind: ViewEventKind.paused})
  table.send({kind: ViewEventKind.fellBehind})
  table.settle()
  table.send({kind: ViewEventKind.reopened})
  table.tap(STOCK)
  table.settle()
  counts({actual: table.board.waste.length, count: 3, message: "and after a pause"})
}

// A game taken that has the cards of this one and more time looks like a state
// of the clock, and is the answer all the same.
{
  const storage = {stored: NO_STORED_GAME}
  const table = dealt({storage})
  table.tap(STOCK)
  table.settle()
  const {record} = storage.stored
  storage.stored = {kind: StoredGameKind.found, record: {...record, revision: 900, elapsedMs: record.elapsedMs + SECOND_MS}}
  table.send({kind: ViewEventKind.fellBehind})
  table.tap(STOCK)
  table.settle()
  counts({actual: table.board.waste.length, count: 2, message: "a move held for the answer is made at once"})
}

// A move between two columns alone, in another window.
{
  const storage = {stored: NO_STORED_GAME}
  const here = dealt({storage})
  const there = new Table({seeds: [], storage})
  there.settle()
  there.tap(cardPlace(NINE_OF_SPADES))
  there.tap(cardPlace(TEN_OF_HEARTS))
  there.settle()
  here.tap(cardPlace(NINE_OF_SPADES))
  here.send({kind: ViewEventKind.fellBehind})
  here.settle()
  strictEqual(here.lastSaid, CAUGHT_UP_TEXT, "a board whose columns alone differ is another one")
  deepStrictEqual(here.state.pick, NO_PLACE, "on which nothing is picked")
}

// A win in another window.
{
  const storage = {stored: NO_STORED_GAME}
  const table = dealt({storage})
  table.tap(STOCK)
  table.settle()
  const {record} = storage.stored
  storage.stored = {kind: StoredGameKind.found, record: {...record, moves: textOfMoves(firstDeal.solution), revision: 900, isWon: true}}
  table.send({kind: ViewEventKind.fellBehind})
  table.settle()
  strictEqual(table.shown, ShownKind.won, "a win taken from another window is shown")
  ok(table.lastSaid.startsWith("Solved in "), "and announced")
}

// An answer is known by its number.
{
  const table = dealt()
  table.tap(STOCK)
  const board = {...table.board, reply: {kind: SolitaireReplyKind.accepted, number: 99}}
  table.send({kind: ViewEventKind.received, state: board})
  strictEqual(table.state.asks.length, 1, "an answer with another number is not the one waited for")
}

// A second window over the game that `table` stored.
function besides({table, seeds = []}) {
  const other = new Table({seeds, storage: table.storage})
  other.settle()
  return other
}

function press({table, kind}) {
  table.send({kind})
  table.settle()
}

function turnCards({table, count}) {
  for (let turned = 0; turned < count; turned += 1) {
    table.tap(STOCK)
    table.settle()
  }
}

// Presses New deal over a game of another window's, which has `wasteCount`
// cards turned, and checks that the rider is asked before it ends.
function endsAfterQuestion({table, wasteCount, name}) {
  const {record} = table.storage.stored
  press({table, kind: ViewEventKind.newDealPicked})
  deepStrictEqual([table.shown, table.state.isDealQuestioned], [ShownKind.playing, true], `the question is asked: ${name}`)
  strictEqual(table.lastSaid, refusalText(SolitaireRefusal.notAsked), `and said, with whose game it is: ${name}`)
  strictEqual(focusTargetOf(table.state), FocusTarget.newDeal, `with focus on the button that asks: ${name}`)
  deepStrictEqual([table.board.dealNumber, table.board.waste.length], [record.dealNumber, wasteCount], `over the game that is ahead: ${name}`)
  strictEqual(table.board.phase, SolitairePhase.running, `which runs: ${name}`)
  deepStrictEqual(table.storage.stored.record, record, `and stands in storage: ${name}`)
  press({table, kind: ViewEventKind.newDealPicked})
  strictEqual(table.storage.stored.record.dealNumber, record.dealNumber + 1, `a second press deals: ${name}`)
  deepStrictEqual([table.shown, table.board.phase], [ShownKind.playing, SolitairePhase.ready], `and shows the deal: ${name}`)
}

const TURNED_COUNT = 12

// A new deal asked for by a window that shows a deal not begun, or a win, while
// another window has played on.
{
  const here = dealt({seeds: [FIRST_SEED, SECOND_SEED]})
  press({table: here, kind: ViewEventKind.paused})
  turnCards({table: besides({table: here}), count: TURNED_COUNT})
  endsAfterQuestion({table: here, wasteCount: TURNED_COUNT, name: "a deal begun elsewhere"})

  const won = {...here.storage.stored.record, moves: textOfMoves(firstDeal.solution), deal: textOfCards(firstDeal.deal), isWon: true, elapsedMs: 9}
  const storage = {stored: {kind: StoredGameKind.found, record: won}}
  const winner = new Table({seeds: [THIRD_SEED], storage})
  press({table: winner, kind: ViewEventKind.paused})
  const other = besides({table: winner, seeds: [SECOND_SEED]})
  press({table: other, kind: ViewEventKind.mainPicked})
  turnCards({table: other, count: TURNED_COUNT})
  strictEqual(winner.shown, ShownKind.won, "a window still shows its win")
  endsAfterQuestion({table: winner, wasteCount: TURNED_COUNT, name: "a deal after a win"})
}

// A question answered about one game, once another window plays the next one.
{
  const here = dealt({seeds: [FIRST_SEED, THIRD_SEED]})
  turnCards({table: here, count: 1})
  press({table: here, kind: ViewEventKind.newDealPicked})
  strictEqual(here.state.isDealQuestioned, true, "the question is asked about one game")
  const other = besides({table: here, seeds: [SECOND_SEED]})
  press({table: other, kind: ViewEventKind.newDealPicked})
  press({table: other, kind: ViewEventKind.newDealPicked})
  turnCards({table: other, count: 2})
  endsAfterQuestion({table: here, wasteCount: 2, name: "a game after the one asked about"})
}

// A deal the rider asked for, its search ended by a pause, while another window
// deals and plays.
{
  const here = dealt({seeds: [FIRST_SEED, THIRD_SEED, FIRST_SEED]})
  turnCards({table: here, count: 1})
  const other = besides({table: here, seeds: [SECOND_SEED]})
  press({table: here, kind: ViewEventKind.newDealPicked})
  here.send({kind: ViewEventKind.newDealPicked})
  press({table: here, kind: ViewEventKind.paused})
  strictEqual(here.shown, ShownKind.dealPaused, "a pause ends the search")
  press({table: other, kind: ViewEventKind.newDealPicked})
  press({table: other, kind: ViewEventKind.newDealPicked})
  turnCards({table: other, count: 2})
  const {record} = here.storage.stored
  press({table: here, kind: ViewEventKind.mainPicked})
  strictEqual(here.board.dealNumber, record.dealNumber, "a resume goes on with the started game")
  counts({actual: here.board.waste.length, count: 2, message: "as the other window left it"})
  strictEqual(here.lastSaid, CAUGHT_UP_TEXT, "and says whose it is")
  deepStrictEqual(here.storage.stored.record, record, "which stands in storage")
  strictEqual(here.state.isDealQuestioned, false, "with no question till the rider asks for a deal")
}

// A deal found as another window makes the first moves of the game before it.
{
  const here = dealt({seeds: [FIRST_SEED, SECOND_SEED]})
  const other = besides({table: here})
  here.send({kind: ViewEventKind.newDealPicked})
  here.workAll()
  turnCards({table: other, count: 2})
  here.settle()
  strictEqual(here.board.dealNumber, 1, "the started game is gone on with")
  counts({actual: here.board.waste.length, count: 2, message: "as the other window left it"})
  counts({actual: here.storage.stored.record.revision, count: 2, message: "and stands in storage"})
  strictEqual(here.lastSaid, CAUGHT_UP_TEXT, "which is said")
}

// Another try after a search that found nothing deals at once where the rider
// has agreed to end the game, and asks where another one is under way.
{
  const storage = {stored: NO_STORED_GAME}
  turnCards({table: dealt({storage}), count: 1})
  const here = new Table({seeds: [FIRST_SEED, SECOND_SEED, THIRD_SEED], storage, rules: NO_DEALS})
  here.settle()
  press({table: here, kind: ViewEventKind.newDealPicked})
  press({table: here, kind: ViewEventKind.newDealPicked})
  strictEqual(here.shown, ShownKind.unavailable, "the search finds nothing")
  here.game = solitaireGame(binding, drawSecondSeed)
  const {state, session} = here
  press({table: here, kind: ViewEventKind.mainPicked})
  counts({actual: storage.stored.record.dealNumber, count: 2, message: "another try deals at once"})
  turnCards({table: here, count: 3})
  const {record} = storage.stored
  here.state = state
  here.session = session
  press({table: here, kind: ViewEventKind.mainPicked})
  deepStrictEqual([here.board.dealNumber, here.state.isDealQuestioned], [record.dealNumber, true], "and asks over a game begun since")
  strictEqual(storage.stored.record.dealNumber, record.dealNumber, "which stands")
}

// What is pressed where there is no board is meant for none that comes.
{
  const storage = {stored: NO_STORED_GAME}
  turnCards({table: dealt({storage}), count: 2})
  const {record} = storage.stored
  const screens = {
    preparing: () => new Table({seeds: [SECOND_SEED], storage}),
    dealing: () => {
      const table = new Table({seeds: [SECOND_SEED, SECOND_SEED], storage: {stored: NO_STORED_GAME}})
      table.work()
      table.hear()
      table.storage = storage
      table.send({kind: ViewEventKind.paused})
      table.send({kind: ViewEventKind.reopened})
      return table
    },
    failed: () => {
      const table = new Table({seeds: [SECOND_SEED], storage})
      table.settle()
      table.send({kind: ViewEventKind.failed})
      return table
    }
  }

  for (const [name, open] of Object.entries(screens)) {
    const table = open()
    strictEqual(table.shown, ShownKind[name], `a window that is ${name}`)
    const sentCount = table.sent.length
    table.send({kind: ViewEventKind.undoPicked})
    table.send({kind: ViewEventKind.newDealPicked})
    table.tap(STOCK)
    table.press("Escape")
    deepStrictEqual([table.sent.length, table.state.held], [sentCount, []], `holds and sends nothing: ${name}`)

    if (name === "failed") {
      table.toWorker = []
      table.send({kind: ViewEventKind.mainPicked})
    }

    table.settle()
    counts({actual: table.board.waste.length, count: 2, message: `the board comes as it was: ${name}`})
    strictEqual(table.state.isDealQuestioned, false, `with no question: ${name}`)
    strictEqual(storage.stored.record.revision, record.revision, `and nothing changed: ${name}`)
  }
}

// An undo pressed on a covered board is not done as the cover goes.
{
  const table = dealt()
  turnCards({table, count: 2})
  table.send({kind: ViewEventKind.paused})
  table.send({kind: ViewEventKind.undoPicked})
  table.send({kind: ViewEventKind.reopened})
  table.settle()
  counts({actual: table.board.waste.length, count: 2, message: "both cards stay turned"})
}

// A new deal asked for as a pause of the search is on its way is dealt.
{
  const table = new Table({seeds: [FIRST_SEED, SECOND_SEED, THIRD_SEED]})
  table.work()
  table.hear()
  table.send({kind: ViewEventKind.paused})
  table.send({kind: ViewEventKind.newDealPicked})
  strictEqual(table.shown, ShownKind.dealing, "a press on a covered search searches anew")
  table.settle()
  strictEqual(table.shown, ShownKind.playing, "and shows its deal")
}

// Two presses before an answer: the second one answers no question, since none
// was shown as it was made.
{
  const table = dealt({seeds: [FIRST_SEED, SECOND_SEED]})
  table.tap(STOCK)
  table.send({kind: ViewEventKind.newDealPicked})
  table.send({kind: ViewEventKind.newDealPicked})
  table.settle()
  deepStrictEqual([table.board.dealNumber, table.state.isDealQuestioned], [1, true], "the game goes on, and the question is asked")
}

const PART_OF_SECOND_MS = 500

// One move made in two windows, in this one with less time played, and a pause
// within a second of it.
{
  const here = dealt({seeds: [FIRST_SEED, SECOND_SEED]})
  turnCards({table: here, count: 1})
  const other = besides({table: here})
  other.tick(PART_OF_SECOND_MS)
  turnCards({table: other, count: 1})
  turnCards({table: here, count: 1})
  press({table: here, kind: ViewEventKind.paused})
  deepStrictEqual(here.state.asks, [], "every action is answered")
  press({table: here, kind: ViewEventKind.newDealPicked})
  strictEqual(here.state.isDealQuestioned, true, "and a press asks its question")
  press({table: here, kind: ViewEventKind.mainPicked})
  counts({actual: here.storage.stored.record.dealNumber, count: 1, message: "which a resume takes back"})
}

// Random play of two windows over one storage: taps, drops, moves toward a win,
// each button, a page hidden and seen, a window closed for another, and each
// message handed over on its own, so that anything can come between two of them.
// The seeds are fixed, so a run that fails is the same run again. After every
// step, no started game has been stored over by another deal whose rider was not
// asked about it, and no win by the same deal unwon. At the end every action is
// answered, nothing is held, and both windows show what storage holds.
const EPISODE_COUNT = 400
const EPISODE_STEP_COUNT = 90
const SEED_COUNT = 60
const SEED_MAX = 500
const TICK_MS_MAX = 1200
const SOLVE_COUNT_MAX = 4
const UINT32_RANGE = 4_294_967_296
const COIN_SIDE_COUNT = 2
// A step is an act of the rider's or one message handed over.
const STEP_KIND_COUNT = 2
const TIED_COUNT_MAX = 200
// The numbers of a linear congruential generator of 32 bits.
const GENERATOR_FACTOR = 1_664_525
const GENERATOR_STEP = 1_013_904_223

function randomFrom(seed) {
  let value = seed

  // A whole number from 0 to under `bound`, of the generator's upper bits.
  return function below(bound) {
    value = (Math.imul(value, GENERATOR_FACTOR) + GENERATOR_STEP) >>> 0
    return Math.floor(value / UINT32_RANGE * bound)
  }
}

const solutionsByDeal = new Map()

function attemptKept(seed) {
  const attempt = binding.solitaireAttemptDeal(seed)

  if (attempt.kind === binding.solitaireAttemptKindNames().proved) {
    solutionsByDeal.set(textOfCards(attempt.deal), Array.from(attempt.solution))
  }

  return attempt
}

const KEPT_DEALS = {...binding, solitaireAttemptDeal: attemptKept}
attemptKept(FIRST_SEED)

function storedAtFirst(below) {
  const moveCounts = [0, 1, firstDeal.solution.length - 1, firstDeal.solution.length]
  const choice = below(moveCounts.length + 1)

  if (choice === moveCounts.length) {
    return NO_STORED_GAME
  }

  const moveCount = moveCounts[choice]
  const record = {
    version: 1,
    dealNumber: 1,
    deal: textOfCards(firstDeal.deal),
    moves: textOfMoves(firstDeal.solution.slice(0, moveCount)),
    revision: moveCount,
    elapsedMs: moveCount,
    isWon: moveCount === firstDeal.solution.length
  }
  return {kind: StoredGameKind.found, record}
}

// `storage` as `table` writes it, each write checked as it is made. `run` notes
// that two deals have one number.
class WatchedStorage {
  constructor({table, storage, run}) {
    this.table = table
    this.storage = storage
    this.run = run
  }

  get stored() {
    return this.storage.stored
  }

  set stored(next) {
    const {table, storage: {stored}, run: {name}} = this
    this.storage.stored = next

    if (stored.kind === StoredGameKind.none) {
      return
    }

    const change = {before: stored.record, after: next.record}
    this.run.isTied = this.run.isTied || areTied(change)

    if (!this.run.isTied) {
      checkStored({table, ...change, name})
    }
  }
}

function randomTable({below, storage, run, nowMs}) {
  const seeds = Array.from({length: SEED_COUNT}, () => below(SEED_MAX))
  const table = new Table({seeds, storage, rules: KEPT_DEALS})
  table.storage = new WatchedStorage({table, storage, run})
  table.nowMs = nowMs
  table.agreedDeals = new Set()
  table.wonDeals = new Set()
  return table
}

function pickedOf({below, list}) {
  return list[below(list.length)]
}

// A few moves of the deal's solution, where the game has followed it so far.
function solve({table, below}) {
  for (let count = below(SOLVE_COUNT_MAX); count > 0; count -= 1) {
    table.settle()
    const isIdle = table.shown === ShownKind.playing && table.state.pick.kind === PlaceKind.none

    if (!isIdle) {
      return
    }

    const {game} = table.session.held
    const solution = solutionsByDeal.get(textOfCards(game.deal))
    const moves = textOfMoves(game.moves)
    const isFollowed = moves === textOfMoves(solution.slice(0, game.moves.length))

    if (!isFollowed) {
      return
    }

    const code = solution[game.moves.length]
    const isTurn = code === TURN_CODE || code === TURN_OVER_CODE

    if (isTurn) {
      table.tap(STOCK)
    } else {
      carryByTaps({table, ...carryOf({code, board: table.board})})
    }
  }
}

function randomPlace({table, below}) {
  if (table.state.screen.kind !== ScreenKind.board) {
    return STOCK
  }

  const cards = Array.from(table.board.liftableCards, cardPlace)
  const columns = Array.from(table.board.columns.keys(), columnPlace)
  const foundations = Array.from(suits, foundationPlace)
  return pickedOf({below, list: [STOCK, STOCK, ...cards, ...columns, ...foundations]})
}

function pressNewDeal(table) {
  if (table.state.isDealQuestioned) {
    table.agreedDeals.add(table.board.dealNumber)
  }

  table.send({kind: ViewEventKind.newDealPicked})
}

const randomActs = [
  ({table, below}) => { table.tap(randomPlace({table, below})) },
  ({table, below}) => { table.tap(randomPlace({table, below})) },
  ({table}) => { table.tap(STOCK) },
  ({table, below}) => {
    const place = randomPlace({table, below})

    if (place.kind === PlaceKind.card) {
      lift({table, card: place.card})
      release({table, pile: columnPlace(below(TEN_COLUMN))})
      table.tap(place)
    }
  },
  ({table, below}) => { solve({table, below}) },
  ({table}) => { table.send({kind: ViewEventKind.undoPicked}) },
  ({table}) => { pressNewDeal(table) },
  ({table}) => { pressNewDeal(table) },
  ({table}) => { pressNewDeal(table) },
  ({table}) => { table.send({kind: ViewEventKind.mainPicked}) },
  ({table}) => { table.send({kind: ViewEventKind.paused}) },
  ({table}) => { table.send({kind: ViewEventKind.reopened}) },
  ({table}) => { table.settle() },
  ({table}) => { table.settle() }
]

// Hands one message over, or has the worker wake.
function handOver({table, below}) {
  const isHeard = table.toPage.length > 0 && below(COIN_SIDE_COUNT) === 0

  if (isHeard) {
    table.hear()
  } else if (table.isWorkDue()) {
    table.work()
  }
}

// Whether two windows gave two deals one number, which ends the run: storage
// tells the two apart by nothing.
function areTied({before, after}) {
  return before.dealNumber === after.dealNumber && before.deal !== after.deal
}

function checkStored({table, before, after, name}) {
  const isKept = before.dealNumber === after.dealNumber
  const isStarted = before.moves !== "" || before.elapsedMs > 0
  const isInPlay = isStarted && !before.isWon
  const isEnded = isInPlay && !isKept

  if (isEnded) {
    ok(table.agreedDeals.has(before.dealNumber), `no started game ends without its question: ${name}`)
  }

  if (before.isWon) {
    ok(after.isWon || after.dealNumber > before.dealNumber, `no win is lost: ${name}`)
  }
}

function checkShown({table, name}) {
  if (table.state.screen.kind !== ScreenKind.board) {
    return
  }

  const {dealNumber} = table.board

  if (table.shown === ShownKind.won) {
    table.wonDeals.add(dealNumber)
  } else {
    ok(!table.wonDeals.has(dealNumber), `no win gives way to its own deal: ${name}`)
  }
}

function checkSettled({tables, storage, run: {name}}) {
  for (const table of [...tables, ...tables]) {
    table.settle()
    deepStrictEqual([table.state.asks, table.state.held], [[], []], `every action is answered: ${name}`)
    table.send({kind: ViewEventKind.paused})
    table.settle()
  }

  for (const table of [...tables, ...tables]) {
    table.send({kind: ViewEventKind.reopened})
    table.settle()
  }

  for (const table of tables) {
    const {dealNumber, revision, game} = table.session.held
    const {record} = storage.stored
    deepStrictEqual([dealNumber, revision, textOfCards(game.deal)], [record.dealNumber, record.revision, record.deal], `each window holds what storage holds: ${name}`)
    deepStrictEqual([table.state.asks, table.board.dealNumber], [[], record.dealNumber], `and shows it: ${name}`)
  }
}

function playEpisode(seed) {
  const below = randomFrom(seed)
  const storage = {stored: storedAtFirst(below)}
  const run = {isTied: false, name: `seed ${seed}`}
  const tables = [randomTable({below, storage, run, nowMs: 0}), randomTable({below, storage, run, nowMs: 0})]

  for (let step = 0; step < EPISODE_STEP_COUNT; step += 1) {
    const index = below(tables.length)
    const table = tables[index]
    const choice = below(randomActs.length * STEP_KIND_COUNT)

    if (choice < randomActs.length) {
      randomActs[choice]({table, below})
    } else {
      handOver({table, below})
    }

    if (run.isTied) {
      return run
    }

    checkShown({table, name: run.name})

    if (below(EPISODE_STEP_COUNT) === 0) {
      table.send({kind: ViewEventKind.paused})
      table.settle()
      tables[index] = randomTable({below, storage, run, nowMs: table.nowMs})
    }

    const passedMs = below(TICK_MS_MAX) * below(COIN_SIDE_COUNT)

    for (const each of tables) {
      each.nowMs += passedMs
    }
  }

  for (const table of tables) {
    table.settle()
  }

  if (!run.isTied) {
    checkSettled({tables, storage, run})
  }

  return run
}

{
  let tiedCount = 0

  for (let seed = 1; seed <= EPISODE_COUNT; seed += 1) {
    const {isTied} = playEpisode(seed)
    tiedCount += Number(isTied)
  }

  ok(tiedCount < TIED_COUNT_MAX, `most runs are played to their end: ${tiedCount} tied`)
}
