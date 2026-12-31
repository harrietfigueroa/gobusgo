// Checks a session of Solitaire as the games' worker plays it, over the rules
// and the deals of the core through the games' WebAssembly binding. Each step is
// handed what the rider did or that its wake is due, with a time and the seeds
// of its deals written out by hand, and the check compares what it sends to draw
// and to store and when it next wakes. A game is won by the moves the core's own
// search returns with a deal. The cases of two windows play two sessions in two
// workers over one storage, each worker's clock and timers moved by hand and
// each value to store handed to the page when the case says so. Run it after
// `mix gobusgo.assets.core` with `node test/scripts/solitaire_session_check.mjs`;
// it exits non-zero on the first case that differs.

import {deepStrictEqual, fail, ok, strictEqual, throws} from "node:assert/strict"
import {readFileSync} from "node:fs"
import {
  AnswerKind,
  CARD_RANK_COUNT,
  CardSuit,
  FinishKind,
  GameName,
  HighScoreList,
  RequestKind,
  SolitaireActionKind,
  SolitaireAgreementKind,
  SolitaireMoveKind,
  SolitairePhase,
  SolitairePileKind,
  SolitaireRefusal,
  SolitaireReplyKind,
  SolitaireStateKind
} from "../../assets/js/games_messages.js"
import {WakeKind, createWorkerSessions} from "../../assets/js/games_worker_sessions.js"
import {cardsOf, textOfCards} from "../../assets/js/playing_card_record_text.js"
import {GameWriteKind, NO_AGREEMENT, NO_STORED_GAME, RECORD_VERSION, StoredGameKind} from "../../assets/js/solitaire_progress.js"
import {textOfMoves} from "../../assets/js/solitaire_record_text.js"
import {solitaireGame} from "../../assets/js/solitaire_session.js"
import {RetiredStorageKey, StorageKey, openStoredSettings} from "../../assets/js/stored_settings.js"
import * as binding from "../../priv/static/assets/games/gobusgo_games.js"

const MODULE_URL = new URL("../../priv/static/assets/games/gobusgo_games_bg.wasm", import.meta.url)
// The first seeds each give a deal at the first attempt, and the last one
// misses once.
const FIRST_SEED = 1
const SECOND_SEED = 2
const THIRD_SEED = 3
const MISSED_SEED = 4
const NO_WAKE = Object.freeze({kind: WakeKind.none})
const NO_FINISH = Object.freeze({kind: FinishKind.none})
const NO_REPLY = Object.freeze({kind: SolitaireReplyKind.none})
// The number of an action whose case names none, and the answer to it.
const ACTION_NUMBER = 1
const ACCEPTED = Object.freeze({kind: SolitaireReplyKind.accepted, number: ACTION_NUMBER})
const TURN = Object.freeze({kind: SolitaireMoveKind.turnStock})
const TURN_OVER = Object.freeze({kind: SolitaireMoveKind.turnWasteOver})
const COLUMN_COUNT = 7
const CARD_COUNT = 52
const STOCK_COUNT = 24
// The cards face up at a deal, one a column.
const DEAL_FACE_UP_COUNT = 7
// More than the wakes of any case here.
const WAKE_COUNT_MAX = 100
const MESSAGE_COUNT_MAX = 100
const HIGH_NUMBER = 9_000_000
const SECOND_DEAL_NUMBER = 2
// A move and the undo that takes it back.
const REVISIONS_PER_MOVE_UNDONE = 2
const SESSION = 1
const SECOND_MS = 1000
// A code's count of cards, and the numbers of the piles it moves them between.
const CARD_COUNT_UNIT = 256
const PLACE_UNIT = 16
const WASTE_NUMBER = 1
const FOUNDATION_NUMBER_FIRST = 2
const COLUMN_NUMBER_FIRST = 6
const TURN_CODE = 257
const TURN_OVER_CODE = 272
const suits = Object.values(CardSuit)

const module = readFileSync(MODULE_URL)
binding.initSync({module})
const AssertionError = binding.assertionErrorClass()
const attemptCountMax = binding.solitaireAttemptCountMax()
const firstDeal = binding.solitaireAttemptDeal(FIRST_SEED)
const secondDeal = binding.solitaireAttemptDeal(SECOND_SEED)
const thirdDeal = binding.solitaireAttemptDeal(THIRD_SEED)

function seedsOf(seeds) {
  const remaining = Array.from(seeds)

  return function drawSeed() {
    ok(remaining.length > 0, "a seed is drawn for each search and for nothing else")
    return remaining.shift()
  }
}

function found(record) {
  return {kind: StoredGameKind.found, record}
}

function recordOf({deal = firstDeal.deal, codes = [], dealNumber = 1, revision = codes.length, elapsedMs = 0, isWon = false} = {}) {
  return {version: RECORD_VERSION, dealNumber, deal: textOfCards(deal), moves: textOfMoves(codes), revision, elapsedMs, isWon}
}

function started({seeds = [FIRST_SEED], stored = NO_STORED_GAME, rules = binding, nowMs = 0} = {}) {
  const game = solitaireGame(rules, seedsOf(seeds))
  return {game, step: game.start({options: {number: ACTION_NUMBER, stored}, nowMs})}
}

function agreedTo(dealNumber) {
  return {kind: SolitaireAgreementKind.deal, dealNumber}
}

function act({game, step, action, nowMs = 0}) {
  return game.act({session: step.session, action: {number: ACTION_NUMBER, ...action}, nowMs})
}

function startOverUnknownKind() {
  started({stored: {kind: "damaged"}})
}

function played({game, step, move, nowMs, number = 1}) {
  return act({game, step, action: {kind: SolitaireActionKind.play, number, move}, nowMs})
}

function woken({game, step, nowMs = step.wake.atMs}) {
  return game.wake({session: step.session, nowMs})
}

// Wakes `step` at `nowMs` until it is not due by then, and gives the last step.
function settled({game, step, nowMs = 0}) {
  let next = step

  for (let wakeCount = 0; wakeCount < WAKE_COUNT_MAX; wakeCount += 1) {
    const isDue = next.wake.kind === WakeKind.due && next.wake.atMs <= nowMs

    if (!isDue) {
      return next
    }

    next = woken({game, step: next, nowMs})
  }

  return fail("the session went on waking past its bound")
}

function dealt({seeds, nowMs = 0} = {}) {
  const {game, step} = started({seeds, nowMs})
  return {game, step: settled({game, step, nowMs})}
}

function kindOf({kind}) {
  return kind
}

function lastOf(list) {
  return list[list.length - 1]
}

function kindsOf(step) {
  return Array.from(step.answers, kindOf)
}

function isStateAnswer({kind}) {
  return kind === AnswerKind.state
}

function isStoreAnswer({kind}) {
  return kind === AnswerKind.store
}

function stateOf(step) {
  return step.answers.find(isStateAnswer).state
}

function storeOf(step) {
  return step.answers.find(isStoreAnswer).value
}

function pileOf(place) {
  if (place === WASTE_NUMBER) {
    return {kind: SolitairePileKind.waste}
  }

  if (place < COLUMN_NUMBER_FIRST) {
    return {kind: SolitairePileKind.foundation, suit: suits[place - FOUNDATION_NUMBER_FIRST]}
  }

  return {kind: SolitairePileKind.column, column: place - COLUMN_NUMBER_FIRST}
}

// The move a code writes, as a page sends it.
function moveOf(code) {
  if (code === TURN_CODE) {
    return TURN
  }

  if (code === TURN_OVER_CODE) {
    return TURN_OVER
  }

  const places = code % CARD_COUNT_UNIT
  const source = pileOf(Math.floor(places / PLACE_UNIT))
  const target = pileOf(places % PLACE_UNIT)

  if (source.kind === SolitairePileKind.column) {
    return {kind: SolitaireMoveKind.carry, source: {...source, cardCount: Math.floor(code / CARD_COUNT_UNIT)}, target}
  }

  return {kind: SolitaireMoveKind.carry, source, target}
}

// Every card a state names.
function cardsNamedIn({columns, waste, liftableCards}) {
  const named = new Set([...waste, ...liftableCards])

  for (const {faceUpCards} of columns) {
    for (const card of faceUpCards) {
      named.add(card)
    }
  }

  return named
}

// The page's names are the core's.
const suitNames = binding.solitaireSuitNames()
deepStrictEqual(Object.values(suitNames), suits, "the suits are the core's, in its order")
deepStrictEqual({...binding.solitaireMoveKindNames()}, {...SolitaireMoveKind}, "the kinds of a move are the core's")
deepStrictEqual({...binding.solitairePileKindNames()}, {...SolitairePileKind}, "the kinds of a pile are the core's")
deepStrictEqual({...binding.solitairePhaseNames()}, {...SolitairePhase}, "the phases are the core's")
const {noBoard, notAsked} = SolitaireRefusal
deepStrictEqual({noBoard, notAsked, ...binding.solitairePlayRefusalNames()}, {...SolitaireRefusal}, "the refusals are the core's and two more")
strictEqual(binding.solitaireRankCount(), CARD_RANK_COUNT, "the count of ranks is the core's")

// A first start says that a deal is made, and then draws and stores it.
{
  const {game, step: first} = started()
  deepStrictEqual(first.answers, [{kind: AnswerKind.state, state: {kind: SolitaireStateKind.dealing, reply: ACCEPTED}}], "a start with no game says that a deal is made, and names its number")
  deepStrictEqual(first.wake, {kind: WakeKind.due, atMs: 0}, "and is due at once")
  const step = settled({game, step: first})
  const dealtGame = binding.solitaireNewGame(firstDeal.deal)
  const piles = binding.solitairePiles(dealtGame)
  const liftable = binding.solitaireLiftableCards(dealtGame)
  const columns = []

  for (const [index, {faceUpCards}] of piles.columns.entries()) {
    columns.push({faceDownCount: index, faceUpCards: Array.from(faceUpCards)})
  }

  const expected = {
    kind: SolitaireStateKind.board,
    dealNumber: 1,
    phase: SolitairePhase.ready,
    elapsedMs: 0,
    canUndo: false,
    columns,
    waste: [],
    stockCount: STOCK_COUNT,
    foundationCounts: [0, 0, 0, 0],
    liftableCards: Array.from(liftable),
    reply: NO_REPLY
  }
  const value = {record: recordOf(), refused: NO_STORED_GAME, agreed: NO_AGREEMENT}
  deepStrictEqual(step.answers, [{kind: AnswerKind.store, value, finish: NO_FINISH}, {kind: AnswerKind.state, state: expected}], "a deal is stored, and then drawn in plain lists")
  deepStrictEqual(step.wake, NO_WAKE, "a game that waits for its first move wakes for nothing")
  strictEqual(columns.length, COLUMN_COUNT, "there are seven columns")
  strictEqual(cardsNamedIn(stateOf(step)).size, DEAL_FACE_UP_COUNT, "and a state names no card that lies face down")
  deepStrictEqual(cardsOf(value.record.deal), Array.from(firstDeal.deal), "the deal stored is the deal")
  const text = JSON.stringify(value)
  deepStrictEqual(JSON.parse(text), value, "a stored value goes through JSON as it is")
}

// One attempt a wake, each from the seed the one before it gives.
{
  const missed = binding.solitaireAttemptDeal(MISSED_SEED)
  const next = binding.solitaireAttemptDeal(missed.nextSeed)
  const {game, step: first} = started({seeds: [MISSED_SEED]})
  const second = woken({game, step: first})
  deepStrictEqual(second.answers, [], "a missed attempt draws nothing")
  deepStrictEqual(second.wake, {kind: WakeKind.due, atMs: 0}, "and the next is due at once")
  const step = settled({game, step: second})
  strictEqual(storeOf(step).record.deal, textOfCards(next.deal), "the next attempt is made from the seed the miss gave")
}

// A pause ends a search at once, whatever it has come to, and the deal of an
// attempt that ran as the pause came is dropped.
{
  const {game, step: first} = started({seeds: [MISSED_SEED, SECOND_SEED, THIRD_SEED]})
  const missed = woken({game, step: first})
  const proved = woken({game, step: missed})
  deepStrictEqual(proved.answers, [], "a deal found is not drawn in the task that found it")
  const paused = {kind: AnswerKind.state, state: {kind: SolitaireStateKind.dealPaused, reply: ACCEPTED}}

  for (const [name, step] of Object.entries({first, missed, proved})) {
    const stopped = act({game, step, action: {kind: SolitaireActionKind.pause}, nowMs: 5})
    deepStrictEqual(stopped.answers, [paused], `a pause says that the search has ended: ${name}`)
    deepStrictEqual(stopped.wake, NO_WAKE, `and nothing wakes: ${name}`)
    const again = act({game, step: stopped, action: {kind: SolitaireActionKind.pause}, nowMs: 6})
    deepStrictEqual(again, stopped, `a second pause is answered as the first: ${name}`)
    const caughtUp = act({game, step: stopped, action: {kind: SolitaireActionKind.catchUp, stored: NO_STORED_GAME}, nowMs: 7})
    deepStrictEqual(caughtUp, stopped, `a page that catches up starts no search: ${name}`)
  }

  const stopped = act({game, step: proved, action: {kind: SolitaireActionKind.pause}, nowMs: 5})
  const resumed = act({game, step: stopped, action: {kind: SolitaireActionKind.resume, stored: NO_STORED_GAME}, nowMs: 9})
  deepStrictEqual(kindsOf(resumed), [AnswerKind.state], "a resume stores nothing")
  strictEqual(stateOf(resumed).kind, SolitaireStateKind.dealing, "and says that a deal is made")
  strictEqual(storeOf(settled({game, step: resumed, nowMs: 9})).record.deal, textOfCards(secondDeal.deal), "from a new seed")
  const resumedAgain = act({game, step: resumed, action: {kind: SolitaireActionKind.resume, stored: NO_STORED_GAME}, nowMs: 9})
  deepStrictEqual(resumedAgain, resumed, "and a second one leaves a search that runs as it is")
}

// A search with no attempt left.
{
  const attempts = []

  function missedDeal(seed) {
    attempts.push(seed)
    return {kind: binding.solitaireAttemptKindNames().missed, nextSeed: seed + 1}
  }

  const rules = {...binding, solitaireAttemptDeal: missedDeal}
  const {game, step: first} = started({seeds: [FIRST_SEED, MISSED_SEED, SECOND_SEED], rules})
  const step = settled({game, step: first})
  strictEqual(attempts.length, attemptCountMax, "a search makes as many attempts as the core allows")
  deepStrictEqual(step.answers, [{kind: AnswerKind.state, state: {kind: SolitaireStateKind.unavailable, reply: NO_REPLY}}], "and then says that it found none")
  deepStrictEqual(step.wake, NO_WAKE, "and is made no further")
  const paused = act({game, step, action: {kind: SolitaireActionKind.pause}})
  deepStrictEqual(stateOf(paused), {kind: SolitaireStateKind.unavailable, reply: ACCEPTED}, "a pause leaves it said")
  const again = act({game, step, action: {kind: SolitaireActionKind.newDeal, stored: NO_STORED_GAME, agreed: NO_AGREEMENT}})
  strictEqual(stateOf(again).kind, SolitaireStateKind.dealing, "another try searches again")
  settled({game, step: again})
  strictEqual(attempts[attemptCountMax], MISSED_SEED, "from a new seed")
  strictEqual(attempts.length, attemptCountMax + attemptCountMax, "with every attempt anew")
  const resumed = act({game, step, action: {kind: SolitaireActionKind.resume, stored: NO_STORED_GAME}})
  strictEqual(stateOf(resumed).kind, SolitaireStateKind.dealing, "and so does a resume")
}

// The moves, their numbers, and the clock.
{
  const tickedMs = 1003
  const {game, step: ready} = dealt()
  const first = played({game, step: ready, move: TURN, nowMs: 1000.7, number: 41})
  const {phase, reply, waste, stockCount, canUndo, liftableCards} = stateOf(first)
  strictEqual(phase, SolitairePhase.running, "the first move starts the clock")
  deepStrictEqual(reply, {kind: SolitaireReplyKind.accepted, number: 41}, "and its answer names it")
  strictEqual(waste.length, 1, "a card is turned")
  strictEqual(stockCount, STOCK_COUNT - 1, "from the stock")
  strictEqual(canUndo, true, "which can be undone")
  ok(liftableCards.includes(waste[0]), "and the card can be lifted")
  deepStrictEqual(kindsOf(first), [AnswerKind.state, AnswerKind.store], "a move is drawn and stored")
  deepStrictEqual(storeOf(first).record, recordOf({codes: [TURN_CODE]}), "with the move, and one more revision")
  deepStrictEqual(first.wake, {kind: WakeKind.due, atMs: 2000}, "a running game wakes at its next whole second")

  const ticked = woken({game, step: first, nowMs: 2003.2})
  deepStrictEqual(kindsOf(ticked), [AnswerKind.state], "a wake of the clock stores nothing")
  strictEqual(stateOf(ticked).elapsedMs, tickedMs, "and draws the time")
  deepStrictEqual(stateOf(ticked).reply, NO_REPLY, "and answers no move")
  deepStrictEqual(ticked.wake, {kind: WakeKind.due, atMs: 3000}, "a late wake is made up at the next one")

  const refused = played({game, step: ticked, move: TURN_OVER, nowMs: 2100, number: 42})
  deepStrictEqual(kindsOf(refused), [AnswerKind.state], "a refused move is answered and stores nothing")
  deepStrictEqual(stateOf(refused), {...stateOf(ticked), reply: {kind: SolitaireReplyKind.refused, number: 42, reason: SolitaireRefusal.stockLeft}}, "with its number, its reason, and the board as it was")
  deepStrictEqual(refused.wake, ticked.wake, "and leaves the clock's wake")

  const undone = act({game, step: refused, action: {kind: SolitaireActionKind.undo, number: 43}, nowMs: 2500})
  deepStrictEqual(stateOf(undone).reply, {kind: SolitaireReplyKind.accepted, number: 43}, "an undo is named too")
  strictEqual(stateOf(undone).stockCount, STOCK_COUNT, "and takes the card back")
  strictEqual(stateOf(undone).phase, SolitairePhase.running, "and the clock goes on at the deal")
  strictEqual(stateOf(undone).canUndo, false, "with nothing to undo")
  deepStrictEqual(storeOf(undone).record, recordOf({revision: 2, elapsedMs: 1500}), "an undo raises the revision")
  const none = act({game, step: undone, action: {kind: SolitaireActionKind.undo, number: 44}, nowMs: 2600})
  deepStrictEqual(stateOf(none).reply, {kind: SolitaireReplyKind.refused, number: 44, reason: SolitaireRefusal.nothingToUndo}, "an undo of a deal is refused")
  deepStrictEqual(kindsOf(none), [AnswerKind.state], "and stores nothing")

  const paused = act({game, step: first, action: {kind: SolitaireActionKind.pause}, nowMs: 1900})
  strictEqual(stateOf(paused).phase, SolitairePhase.paused, "a pause stops the clock")
  deepStrictEqual(storeOf(paused).record, recordOf({codes: [TURN_CODE], elapsedMs: 900}), "and stores the time alone")
  deepStrictEqual(paused.wake, NO_WAKE, "a paused game wakes for nothing")
  const pausedAgain = act({game, step: paused, action: {kind: SolitaireActionKind.pause}, nowMs: 5000})
  deepStrictEqual(pausedAgain, {...paused, answers: [paused.answers[0]]}, "a second pause is drawn and stores nothing")
  const whilePaused = played({game, step: paused, move: TURN, nowMs: 5000, number: 45})
  deepStrictEqual(stateOf(whilePaused).reply, {kind: SolitaireReplyKind.refused, number: 45, reason: SolitaireRefusal.paused}, "a move of a paused game is refused")
  const caughtUp = act({game, step: paused, action: {kind: SolitaireActionKind.catchUp, stored: NO_STORED_GAME}, nowMs: 5000})
  deepStrictEqual(caughtUp, pausedAgain, "a catch-up draws the game, its clock standing")
  const resumed = act({game, step: paused, action: {kind: SolitaireActionKind.resume, stored: NO_STORED_GAME}, nowMs: 9000})
  strictEqual(stateOf(resumed).phase, SolitairePhase.running, "a resume starts the clock")
  deepStrictEqual(kindsOf(resumed), [AnswerKind.state], "and stores nothing")
  deepStrictEqual(resumed.wake, {kind: WakeKind.due, atMs: 9100}, "from the time played")
  const resumedReady = act({game, step: ready, action: {kind: SolitaireActionKind.resume, stored: NO_STORED_GAME}, nowMs: 9000})
  deepStrictEqual(resumedReady.answers, [{kind: AnswerKind.state, state: {...stateOf(ready), reply: ACCEPTED}}], "a resume of a game not begun draws it")
  deepStrictEqual([resumedReady.session, resumedReady.wake], [ready.session, NO_WAKE], "and starts nothing")
}

// A whole game, won by the moves the core found, with no face-down card named
// on the way, and undone to the deal from one move before the win.
{
  const {game, step: ready} = dealt()
  const faceDown = Array.from(firstDeal.deal)
  strictEqual(faceDown.length, CARD_COUNT, "a deal holds every card")
  let step = ready
  let before = ready
  let nowMs = 0

  for (const [number, code] of firstDeal.solution.entries()) {
    nowMs += 100
    before = step
    step = played({game, step, move: moveOf(code), nowMs, number})
    const state = stateOf(step)
    deepStrictEqual(state.reply, {kind: SolitaireReplyKind.accepted, number}, `the move ${number} is accepted`)
    let hiddenCount = state.stockCount

    for (const {faceDownCount} of state.columns) {
      hiddenCount += faceDownCount
    }

    let foundationCount = 0

    for (const count of state.foundationCounts) {
      foundationCount += count
    }

    const foundationTops = state.liftableCards.filter((card) => state.foundationCounts[Math.floor(card / CARD_RANK_COUNT)] === card % CARD_RANK_COUNT + 1)
    strictEqual(cardsNamedIn(state).size - foundationTops.length + foundationCount + hiddenCount, CARD_COUNT, `the move ${number} leaves each hidden card a count`)
  }

  const {phase, canUndo, liftableCards, elapsedMs} = stateOf(step)
  strictEqual(phase, SolitairePhase.won, "the last move wins")
  strictEqual(canUndo, false, "a won game is not undone")
  deepStrictEqual(liftableCards, [], "and lifts no card")
  deepStrictEqual(step.wake, NO_WAKE, "and wakes for nothing")
  const {record} = storeOf(step)
  deepStrictEqual(record, recordOf({codes: firstDeal.solution, elapsedMs, isWon: true}), "a win is stored")
  const {finish} = step.answers.find(isStoreAnswer)
  deepStrictEqual(finish, {kind: FinishKind.finished, finishId: textOfCards(firstDeal.deal), list: HighScoreList.solitaire, score: Math.floor(elapsedMs / SECOND_MS)}, "with its finish, in whole seconds")
  deepStrictEqual(before.answers.find(isStoreAnswer).finish, NO_FINISH, "which the move before it had not")
  const refused = act({game, step, action: {kind: SolitaireActionKind.undo, number: 900}, nowMs})
  deepStrictEqual(stateOf(refused).reply, {kind: SolitaireReplyKind.refused, number: 900, reason: SolitaireRefusal.won}, "an undo after a win is refused")
  const resumed = act({game, step, action: {kind: SolitaireActionKind.resume, stored: found(record)}, nowMs})
  deepStrictEqual(resumed.wake, NO_WAKE, "a resume of a won game starts nothing")

  const {step: reloaded} = started({seeds: [], stored: found(record)})
  deepStrictEqual(kindsOf(reloaded), [AnswerKind.state], "a reload stores nothing")
  deepStrictEqual(stateOf(reloaded), {...stateOf(step), reply: ACCEPTED}, "and shows the win")
  deepStrictEqual(reloaded.wake, NO_WAKE, "and wakes for nothing")

  let back = before

  for (let count = 1; count < firstDeal.solution.length; count += 1) {
    back = act({game, step: back, action: {kind: SolitaireActionKind.undo, number: count}, nowMs})
  }

  const {columns, waste, stockCount, foundationCounts} = stateOf(back)
  const {columns: dealtColumns} = stateOf(ready)
  deepStrictEqual({columns, waste, stockCount, foundationCounts}, {columns: dealtColumns, waste: [], stockCount: STOCK_COUNT, foundationCounts: [0, 0, 0, 0]}, "undos take the game back to its deal")
  strictEqual(storeOf(back).record.revision, (firstDeal.solution.length - 1) * REVISIONS_PER_MOVE_UNDONE, "each of them one more revision")
}

// A new deal while a game is held.
{
  const {game, step: ready} = dealt({seeds: [FIRST_SEED, SECOND_SEED, THIRD_SEED]})
  const running = played({game, step: ready, move: TURN, nowMs: 0})
  const {record} = storeOf(running)
  const unasked = act({game, step: running, action: {kind: SolitaireActionKind.newDeal, stored: found(record), agreed: agreedTo(SECOND_DEAL_NUMBER), number: 7}, nowMs: 700})
  const {session: unaskedSession, answers: unaskedAnswers, wake: unaskedWake} = unasked
  deepStrictEqual(unaskedAnswers, [{kind: AnswerKind.state, state: {...stateOf(running), reply: {kind: SolitaireReplyKind.refused, number: 7, reason: SolitaireRefusal.notAsked}}}], "a new deal over a game the rider was not asked about draws it, and stores nothing")
  deepStrictEqual([unaskedSession.held, unaskedWake], [running.session.held, running.wake], "and leaves it running")
  const asked = act({game, step: running, action: {kind: SolitaireActionKind.newDeal, stored: found(record), agreed: agreedTo(1)}, nowMs: 700})
  deepStrictEqual(kindsOf(asked), [AnswerKind.state, AnswerKind.store], "a new deal draws and stores")
  strictEqual(stateOf(asked).kind, SolitaireStateKind.dealing, "it says that a deal is made")
  deepStrictEqual(storeOf(asked).record, {...record, elapsedMs: 700}, "and the game before is kept, with its time")
  const {step: closed} = started({seeds: [], stored: found(storeOf(asked).record)})
  strictEqual(stateOf(closed).waste.length, 1, "a session after one that closed as it searched goes on with that game")

  const refused = played({game, step: asked, move: TURN, nowMs: 710, number: 8})
  deepStrictEqual(refused.answers, [{kind: AnswerKind.state, state: {kind: SolitaireStateKind.dealing, reply: {kind: SolitaireReplyKind.refused, number: 8, reason: SolitaireRefusal.noBoard}}}], "a move with no board is refused by its number")
  const undo = act({game, step: asked, action: {kind: SolitaireActionKind.undo, number: 9}, nowMs: 710})
  deepStrictEqual(stateOf(undo).reply, {kind: SolitaireReplyKind.refused, number: 9, reason: SolitaireRefusal.noBoard}, "and so is an undo")

  const again = act({game, step: asked, action: {kind: SolitaireActionKind.newDeal, stored: found(storeOf(asked).record), agreed: agreedTo(1)}, nowMs: 720})
  deepStrictEqual(kindsOf(again), [AnswerKind.state], "a new deal asked for twice stores nothing more")
  const drawn = settled({game, step: again, nowMs: 720})
  strictEqual(stateOf(drawn).dealNumber, SECOND_DEAL_NUMBER, "a new deal has the next number")
  strictEqual(stateOf(drawn).phase, SolitairePhase.ready, "and waits for its first move")
  deepStrictEqual(storeOf(drawn).record, recordOf({deal: secondDeal.deal, dealNumber: 2}), "and is stored over the one before")

  const paused = act({game, step: asked, action: {kind: SolitaireActionKind.pause}, nowMs: 730})
  deepStrictEqual(kindsOf(paused), [AnswerKind.state], "a pause of the search stores nothing")
  strictEqual(stateOf(paused).kind, SolitaireStateKind.dealPaused, "and says that it has ended")
  const resumed = act({game, step: paused, action: {kind: SolitaireActionKind.resume, stored: found(storeOf(asked).record)}, nowMs: 9000})
  strictEqual(stateOf(resumed).kind, SolitaireStateKind.dealing, "a resume makes the deal the rider asked for")
  deepStrictEqual(storeOf(settled({game, step: resumed, nowMs: 9000})).record, recordOf({deal: thirdDeal.deal, dealNumber: 2}), "from a new seed")
}

// What storage holds, against a game of deal 5 with two moves.
{
  const codes = [TURN_CODE, TURN_CODE]
  const held = found(recordOf({codes, dealNumber: 5, revision: 4, elapsedMs: 5000}))
  const threeTurned = [...codes, TURN_CODE]
  const records = [
    {name: "a later deal", record: recordOf({deal: secondDeal.deal, dealNumber: 6}), isTaken: true},
    {name: "an earlier deal that is won", record: recordOf({codes: firstDeal.solution, dealNumber: 4, isWon: true}), isTaken: false},
    {name: "a win of fewer revisions", record: recordOf({codes: firstDeal.solution, dealNumber: 5, revision: 1, isWon: true}), isTaken: true},
    {name: "a higher revision in less time", record: recordOf({codes: threeTurned, dealNumber: 5, revision: 5, elapsedMs: 10}), isTaken: true},
    {name: "as high a revision and more time", record: recordOf({codes: threeTurned, dealNumber: 5, revision: 4, elapsedMs: 5001}), isTaken: true},
    {name: "as high a revision in as much time", record: recordOf({codes: threeTurned, dealNumber: 5, revision: 4, elapsedMs: 5000}), isTaken: false},
    {name: "a lower revision and more time", record: recordOf({codes: threeTurned, dealNumber: 5, revision: 3, elapsedMs: 9000}), isTaken: false}
  ]

  for (const {name, record, isTaken} of records) {
    let expected = held.record

    if (isTaken) {
      expected = record
    }

    const {step: shown} = started({seeds: [], stored: found(expected)})
    const {game, step} = started({seeds: [SECOND_SEED], stored: held})

    for (const kind of [SolitaireActionKind.resume, SolitaireActionKind.catchUp]) {
      const taken = act({game, step, action: {kind, stored: found(record)}, nowMs: 0})
      const {columns, waste, dealNumber, elapsedMs} = stateOf(taken)
      const {columns: shownColumns, waste: shownWaste} = stateOf(shown)
      deepStrictEqual({columns, waste, dealNumber, elapsedMs}, {columns: shownColumns, waste: shownWaste, dealNumber: expected.dealNumber, elapsedMs: expected.elapsedMs}, `a ${kind} over ${name}`)
      deepStrictEqual(kindsOf(taken), [AnswerKind.state], `a ${kind} over ${name} stores nothing`)
    }

    const asked = act({game, step, action: {kind: SolitaireActionKind.newDeal, stored: found(record), agreed: agreedTo(expected.dealNumber)}, nowMs: 0})
    const drawn = settled({game, step: asked})
    strictEqual(storeOf(drawn).record.dealNumber, expected.dealNumber + 1, `a new deal over ${name} takes a number above both`)
    const later = found(recordOf({dealNumber: HIGH_NUMBER}))
    const caughtUp = act({game, step: asked, action: {kind: SolitaireActionKind.catchUp, stored: later}, nowMs: 0})
    strictEqual(storeOf(settled({game, step: caughtUp})).record.dealNumber, later.record.dealNumber + 1, "and so it does over one read as it searched")
  }

  const {game, step} = started({seeds: [], stored: held})
  strictEqual(stateOf(step).phase, SolitairePhase.paused, "a stored game opens paused")
  const running = act({game, step, action: {kind: SolitaireActionKind.resume, stored: held}, nowMs: 100})
  const aheadRevision = 6
  const ahead = found(recordOf({codes: threeTurned, dealNumber: 5, revision: aheadRevision, elapsedMs: 5400}))
  const caughtUp = act({game, step: running, action: {kind: SolitaireActionKind.catchUp, stored: ahead}, nowMs: 300})
  strictEqual(stateOf(caughtUp).phase, SolitairePhase.running, "a game taken over a running one runs")
  deepStrictEqual(caughtUp.wake, {kind: WakeKind.due, atMs: 900}, "from the time it holds")
  strictEqual(storeOf(played({game, step: caughtUp, move: TURN, nowMs: 400})).record.revision, aheadRevision + 1, "and its revisions count on")
}

// Records the rules refuse. Each reads as no game, and the next deal is stored
// with what was refused, so that the page can write over it.
{
  const repeated = Array.from(firstDeal.deal).with(0, firstDeal.deal[1])
  const refusedRecords = [
    {name: "a card twice", record: {...recordOf(), deal: textOfCards(repeated)}},
    {name: "a card too few", record: {...recordOf(), deal: recordOf().deal.slice(1)}},
    {name: "a character that is no digit", record: {...recordOf(), deal: recordOf().deal.replace("A", "?")}},
    {name: "an illegal move", record: recordOf({codes: [TURN_OVER_CODE]})},
    {name: "half a move", record: {...recordOf(), moves: "E"}},
    {name: "a time past the most a game counts", record: recordOf({elapsedMs: Number.MAX_SAFE_INTEGER})},
    {name: "a win that the moves are not", record: recordOf({codes: [TURN_CODE], isWon: true})},
    {name: "a won game that says it is not", record: recordOf({codes: firstDeal.solution})}
  ]

  for (const {name, record} of refusedRecords) {
    const stored = found({...record, dealNumber: HIGH_NUMBER})
    const {game, step: first} = started({seeds: [FIRST_SEED], stored})
    strictEqual(stateOf(first).kind, SolitaireStateKind.dealing, `a refused record reads as no game: ${name}`)
    const step = settled({game, step: first})
    deepStrictEqual(storeOf(step), {record: recordOf(), refused: stored, agreed: NO_AGREEMENT}, `the first deal is stored as such over it: ${name}`)
    const {game: other, step: ready} = dealt()
    const caughtUp = act({game: other, step: ready, action: {kind: SolitaireActionKind.catchUp, stored}, nowMs: 0})
    const healing = {kind: AnswerKind.store, value: {record: recordOf(), refused: stored, agreed: NO_AGREEMENT}, finish: NO_FINISH}
    deepStrictEqual(caughtUp.answers, [{kind: AnswerKind.state, state: {...stateOf(ready), reply: ACCEPTED}}, healing], `a game held is stored over it at once: ${name}`)
    const healed = act({game: other, step: caughtUp, action: {kind: SolitaireActionKind.resume, stored: found(recordOf())}, nowMs: 0})
    deepStrictEqual(kindsOf(healed), [AnswerKind.state], `and not once storage holds it: ${name}`)
    deepStrictEqual(storeOf(played({game: other, step: healed, move: TURN, nowMs: 0})).refused, NO_STORED_GAME, `nor is the next change marked: ${name}`)
  }
}

// Storage for two windows, which refuses writes while it is full. A key with
// no value is held as null, which is what Storage answers for it.
// https://html.spec.whatwg.org/multipage/webstorage.html#dom-storage-getitem — checked 2026-12-28
class SharedStorage {
  constructor() {
    this.isFull = false
    this.empty()
  }

  empty() {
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

  record() {
    return JSON.parse(this.getItem(StorageKey.solitaire))
  }
}

// A window's page and worker over `storage` as a view of the game wires them.
// What the worker posts waits until `deliver`, and its timers until `run`.
function openWindow({storage, seeds, clock}) {
  const posted = []
  const timers = new Map()
  const drawn = []
  const writes = []
  const warnings = []
  const settings = openStoredSettings({storage: () => storage, warn(description) { warnings.push(description) }})
  let timerLast = 0
  let number = 0

  const sessions = createWorkerSessions({
    games: {[GameName.solitaire]: solitaireGame(binding, seedsOf(seeds))},
    post(answer) { posted.push(answer) },
    now() { return clock.nowMs },
    setTimer(callback, delayMs) {
      timerLast += 1
      timers.set(timerLast, {callback, atMs: clock.nowMs + delayMs})
      return timerLast
    },
    clearTimer(timer) { timers.delete(timer) }
  })

  function send(action) {
    number += 1
    sessions.receive({kind: RequestKind.act, session: SESSION, action: {...action, number}})
  }

  function take(answer) {
    if (answer.kind === AnswerKind.state) {
      drawn.push(answer.state)
    }

    if (answer.kind !== AnswerKind.store) {
      return
    }

    const written = settings.writeSolitaireGame(answer.value)
    writes.push(written)

    if (written === GameWriteKind.behind) {
      send({kind: SolitaireActionKind.catchUp, stored: settings.readSolitaireGame()})
    }
  }

  function deliver() {
    for (let count = 0; count < MESSAGE_COUNT_MAX; count += 1) {
      if (posted.length === 0) {
        return
      }

      const answer = posted.shift()
      take(answer)
    }

    fail("the window and its worker go on answering each other")
  }

  function runTimers() {
    for (let count = 0; count < WAKE_COUNT_MAX; count += 1) {
      const due = Array.from(timers).find(([, {atMs}]) => atMs <= clock.nowMs)

      if (due === undefined) {
        return
      }

      const [timer, {callback}] = due
      timers.delete(timer)
      callback()
    }

    fail("the worker wakes past its bound")
  }

  sessions.receive({kind: RequestKind.start, game: GameName.solitaire, session: SESSION, options: {number, stored: settings.readSolitaireGame()}})

  return {
    writes,
    warnings,
    send,
    deliver,
    // Everything there is to do now, on both sides.
    run() {
      runTimers()
      deliver()
      runTimers()
      deliver()
    },
    ask(kind) { send({kind, stored: settings.readSolitaireGame()}) },
    // Asks for a new deal where the rider has agreed to end the deal `dealNumber`.
    deal(dealNumber) { send({kind: SolitaireActionKind.newDeal, stored: settings.readSolitaireGame(), agreed: agreedTo(dealNumber)}) },
    play(move) { send({kind: SolitaireActionKind.play, move}) },
    undo() { send({kind: SolitaireActionKind.undo}) },
    pause() { send({kind: SolitaireActionKind.pause}) },
    close() { sessions.receive({kind: RequestKind.end, session: SESSION}) },
    timerCount() { return timers.size },
    state() { return lastOf(drawn) }
  }
}

// Two windows on one game with one card turned, both running.
function twoWindows({seeds = [SECOND_SEED, THIRD_SEED], otherSeeds = [THIRD_SEED]} = {}) {
  const storage = new SharedStorage()
  const clock = {nowMs: 0}
  const first = openWindow({storage, seeds: [FIRST_SEED, ...seeds], clock})
  first.run()
  first.play(TURN)
  first.run()
  const second = openWindow({storage, seeds: otherSeeds, clock})
  second.ask(SolitaireActionKind.resume)
  second.run()
  strictEqual(second.state().phase, SolitairePhase.running, "the second window goes on with the first one's game")
  return {storage, clock, first, second}
}

// One window ahead, and the other closing.
{
  const {storage, clock, first, second} = twoWindows()
  first.play(TURN)
  first.play(TURN)
  first.run()
  const ahead = storage.record()
  clock.nowMs = 900
  second.pause()
  second.run()
  deepStrictEqual(second.writes, [GameWriteKind.behind], "a window that is behind stores nothing as it closes")
  deepStrictEqual(storage.record(), ahead, "so storage keeps the game that is ahead")
  deepStrictEqual(second.state().waste, first.state().waste, "and the window that closed holds it")
  strictEqual(second.state().phase, SolitairePhase.paused, "its clock standing")
  strictEqual(second.timerCount(), 0, "and nothing wakes in it")
  second.ask(SolitaireActionKind.resume)
  second.play(TURN)
  second.run()
  strictEqual(storage.record().revision, ahead.revision + 1, "open again, it plays on from there")
  first.pause()
  first.run()
  deepStrictEqual(first.state().waste, second.state().waste, "and the first window follows")
}

// One window wins as the other plays.
{
  const {storage, first, second} = twoWindows()
  first.undo()

  for (const code of firstDeal.solution) {
    first.play(moveOf(code))
    first.deliver()
  }

  strictEqual(first.state().phase, SolitairePhase.won, "the first window wins")
  second.play(TURN)
  second.run()
  strictEqual(second.state().phase, SolitairePhase.won, "the other shows the win at its next move")
  strictEqual(storage.record().isWon, true, "and storage keeps it")
  strictEqual(second.timerCount(), 0, "and nothing wakes in a won game")
}

// A new deal in one window as the other plays.
{
  const {storage, first, second} = twoWindows()
  first.deal(1)
  first.run()
  strictEqual(storage.record().dealNumber, SECOND_DEAL_NUMBER, "a new deal is stored")
  second.play(TURN)
  second.run()
  strictEqual(second.state().dealNumber, SECOND_DEAL_NUMBER, "the other window goes on with it at its next move")
  strictEqual(second.state().phase, SolitairePhase.ready, "before its first move")
  strictEqual(storage.record().deal, textOfCards(secondDeal.deal), "and storage keeps the new deal")
}

// A new deal asked for in a window that is behind and closes at once: it takes
// the game that is ahead, and searches only once it is open again.
{
  const {storage, first, second} = twoWindows({otherSeeds: [SECOND_SEED, THIRD_SEED]})
  second.deal(1)
  first.play(TURN)
  first.run()
  second.pause()
  second.run()
  deepStrictEqual(second.writes, [GameWriteKind.behind], "the game it held is behind")
  strictEqual(second.state().kind, SolitaireStateKind.dealPaused, "a closed window searches for nothing")
  strictEqual(second.timerCount(), 0, "and nothing wakes in it")
  strictEqual(storage.record().dealNumber, 1, "and the game before stands")
  second.ask(SolitaireActionKind.resume)
  second.run()
  strictEqual(storage.record().dealNumber, SECOND_DEAL_NUMBER, "open again, it makes the deal the rider asked for")
}

// An undo in one window.
// A game that another window has begun, and a new deal whose rider was asked
// about none. The deal is asked for before the first move there, and after it.
{
  const storage = new SharedStorage()
  const clock = {nowMs: 0}
  const here = openWindow({storage, seeds: [FIRST_SEED, SECOND_SEED, THIRD_SEED, FIRST_SEED], clock})
  here.run()
  const other = openWindow({storage, seeds: [], clock})
  other.run()
  other.play(TURN)
  other.run()
  const begun = storage.record()
  here.send({kind: SolitaireActionKind.newDeal, stored: found(begun), agreed: NO_AGREEMENT})
  here.run()
  deepStrictEqual(here.state().reply.reason, SolitaireRefusal.notAsked, "a deal is refused over a game begun elsewhere")
  strictEqual(here.state().waste.length, 1, "which is drawn")
  strictEqual(here.timerCount(), 0, "and nothing is searched for")
  deepStrictEqual(storage.record(), begun, "and nothing stored")
  here.deal(begun.dealNumber)
  here.pause()
  here.run()
  storage.setItem(StorageKey.solitaire, JSON.stringify({...begun, dealNumber: SECOND_DEAL_NUMBER}))
  here.ask(SolitaireActionKind.resume)
  here.run()
  strictEqual(here.state().dealNumber, SECOND_DEAL_NUMBER, "a search ends at a started game the rider was not asked about")
  strictEqual(storage.record().dealNumber, SECOND_DEAL_NUMBER, "which stands")
}

{
  const storage = new SharedStorage()
  const clock = {nowMs: 0}
  const here = openWindow({storage, seeds: [FIRST_SEED, SECOND_SEED], clock})
  here.run()
  const other = openWindow({storage, seeds: [], clock})
  here.send({kind: SolitaireActionKind.newDeal, stored: found(storage.record()), agreed: NO_AGREEMENT})
  other.play(TURN)
  other.run()
  here.run()
  deepStrictEqual(lastOf(here.writes), GameWriteKind.behind, "a deal found is not stored over a game begun as it was searched for")
  deepStrictEqual([here.state().dealNumber, here.state().waste.length], [1, 1], "and gives way to that game")
  strictEqual(storage.record().revision, 1, "which stands")
}

// An undo in one window.
{
  const {storage, clock, first, second} = twoWindows()
  const {revision} = storage.record()
  first.undo()
  first.run()
  strictEqual(storage.record().revision, revision + 1, "an undo is stored over the move it takes back")
  clock.nowMs = 900
  second.pause()
  second.run()
  strictEqual(second.state().stockCount, STOCK_COUNT, "and the other window takes it on")
}

// A page hidden as its first deal is searched for, while another window stores
// a game.
{
  const storage = new SharedStorage()
  const clock = {nowMs: 0}
  const hidden = openWindow({storage, seeds: [SECOND_SEED], clock})
  hidden.pause()
  hidden.run()
  strictEqual(hidden.state().kind, SolitaireStateKind.dealPaused, "a hidden page's search ends")
  strictEqual(hidden.timerCount(), 0, "and nothing wakes")
  strictEqual(storage.getItem(StorageKey.solitaire), null, "and it stores nothing")
  const other = openWindow({storage, seeds: [FIRST_SEED], clock})
  other.run()
  hidden.ask(SolitaireActionKind.resume)
  hidden.run()
  strictEqual(hidden.state().kind, SolitaireStateKind.board, "a resume goes on with a game stored since")
  strictEqual(storage.record().deal, textOfCards(firstDeal.deal), "and deals no other")
}

// A storage that is full, and one that is emptied.
{
  const {storage, first} = twoWindows()
  const kept = storage.record()
  storage.isFull = true
  first.play(TURN)
  first.run()
  first.deal(1)
  first.run()
  strictEqual(lastOf(first.writes), GameWriteKind.failed, "a write that storage refuses says so")
  deepStrictEqual(storage.record(), kept, "and changes nothing")
  first.play(TURN)
  first.pause()
  first.ask(SolitaireActionKind.resume)
  first.run()
  strictEqual(first.state().dealNumber, SECOND_DEAL_NUMBER, "the session keeps its own game over the older one stored")
  strictEqual(first.state().waste.length, 1, "with its move")
  ok(first.warnings.includes("Solitaire game not stored"), "and the page is warned")
  storage.isFull = false
  first.play(TURN)
  first.run()
  strictEqual(storage.record().dealNumber, SECOND_DEAL_NUMBER, "storage with room again takes the game")
  const {waste} = first.state()
  storage.empty()
  first.pause()
  first.ask(SolitaireActionKind.resume)
  first.run()
  deepStrictEqual(first.state().waste, waste, "a storage emptied since loses the session nothing")
}

// A damaged record of a high deal number, in two windows.
{
  const storage = new SharedStorage()
  const clock = {nowMs: 0}
  const damaged = {...recordOf({dealNumber: HIGH_NUMBER, isWon: true}), deal: "?"}
  storage.setItem(StorageKey.solitaire, JSON.stringify(damaged))
  const first = openWindow({storage, seeds: [FIRST_SEED], clock})
  const second = openWindow({storage, seeds: [SECOND_SEED], clock})
  first.run()
  first.play(TURN)
  first.run()
  strictEqual(storage.record().dealNumber, 1, "the first deal is stored over it")
  second.run()
  strictEqual(storage.record().revision, 1, "the other window's deal is not stored over the first one's game")
  strictEqual(second.state().waste.length, 1, "which it goes on with")

  const {revision} = storage.record()
  storage.setItem(StorageKey.solitaire, JSON.stringify({...damaged, deal: "!"}))
  const writeCount = first.writes.length
  first.play(TURN)
  first.run()
  deepStrictEqual(first.writes.slice(writeCount), [GameWriteKind.behind, GameWriteKind.stored], "a record damaged since is written over too")
  strictEqual(storage.record().revision, revision + 1, "by the game held")
}

// A session that ends.
{
  const {first, second} = twoWindows()
  strictEqual(first.timerCount(), 1, "a running game has one wake")
  first.close()
  strictEqual(first.timerCount(), 0, "and none once its session ends")
  second.deal(1)
  second.close()
  strictEqual(second.timerCount(), 0, "nor has a search")
}

// Calls no page makes.
{
  const {game, step} = dealt()
  const sessionFailure = {name: "Error", message: /solitaire session/}
  throws(() => act({game, step, action: {kind: "shuffle"}}), sessionFailure, "an unknown action")
  throws(() => woken({game, step, nowMs: 0}), sessionFailure, "a wake of a game that waits")
  throws(startOverUnknownKind, sessionFailure, "a stored value of unknown kind")
  throws(() => played({game, step, move: {kind: "cheat"}, nowMs: 0}), AssertionError, "an unknown move")
  throws(() => act({game, step, action: {kind: SolitaireActionKind.pause, number: "1"}, nowMs: 0}), sessionFailure, "an action whose number is none")
  throws(() => act({game, step, action: {kind: "reopen", stored: NO_STORED_GAME}, nowMs: 0}), sessionFailure, "a reopen, which a resume stands for")
  strictEqual(stateOf(played({game, step, move: TURN, nowMs: 0})).reply.kind, SolitaireReplyKind.accepted, "a game goes on after each")
}

console.log("solitaire session: all cases pass")
