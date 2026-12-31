// Checks a session of Blackjack as the games' worker plays it, over the rules of
// the core through the games' WebAssembly binding. Each step is handed what the
// rider did, what storage holds, and seeds written out by hand, and the check
// compares what it sends to store and to draw. The cases of two windows wire a
// page and a worker each over one storage, through the stored settings and the
// worker's sessions, and hand each message on when the case says so. The last
// part does that at random, from written seeds: which window reads, answers, or
// writes next, and what its rider does, are drawn, and after every message no
// hand has been shown with two sets of cards, storage has not gone back, no run
// has ended without its question, and what is drawn has been stored. A storage
// that refuses a write has cases of its own, since a window left open can then
// play a hand again. Run it after `mix gobusgo.assets.core` with
// `node test/scripts/blackjack_session_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual, fail, ok, strictEqual, throws} from "node:assert/strict"
import {readFileSync} from "node:fs"
import {
  NO_STORED_RUN,
  RUN_RECORD_VERSION,
  RunWriteKind,
  StoredRunKind,
  isEarlierRecord,
  isSameRecord,
  isWriteBehind,
  storedRunOf
} from "../../assets/js/blackjack_progress.js"
import {blackjackGame} from "../../assets/js/blackjack_session.js"
import {
  AnswerKind,
  BLACKJACK_HAND_COUNT_MAX,
  BlackjackActionKind,
  BlackjackMove,
  BlackjackRefusal,
  BlackjackReplyKind,
  BlackjackResultKind,
  BlackjackStateKind,
  FinishKind,
  GameName,
  HighScoreList,
  RequestKind
} from "../../assets/js/games_messages.js"
import {WakeKind, createWorkerSessions} from "../../assets/js/games_worker_sessions.js"
import {cardsOf, textOfCards} from "../../assets/js/playing_card_record_text.js"
import {numbersOf} from "../../assets/js/record_digits.js"
import {RetiredStorageKey, StorageKey, openStoredSettings} from "../../assets/js/stored_settings.js"
import * as binding from "../../priv/static/assets/games/gobusgo_games.js"

const MODULE_URL = new URL("../../priv/static/assets/games/gobusgo_games_bg.wasm", import.meta.url)
// The first two deal hands that take a hit and are still in play, the third a
// natural, and the fourth a hand to split.
const HIT_SEED = 3
const OTHER_HIT_SEED = 4
const NATURAL_SEED = 11
const PAIR_SEED = 36
const BET = 20
const CHIPS_FIRST = 100
const SHOE_CARD_COUNT = 43
const HIDDEN_CARD_INDEX = 3
const CARD_COUNT = 52
const SESSION = 1
// The number a window's start has.
const FIRST_NUMBER = 1
const START_NUMBER = 7
const ACTION_NUMBER = 8
const OTHER_NUMBER = 9
const SECOND_HAND_NUMBER = 2
// The dealer's card that is shown, and the one that is not.
const DEALER_CARD_COUNT = 2
// One more than the decks hold of each card.
const REPEATED_CARD_COUNT = 7
const CUT_CHARACTER_COUNT = 10
const MESSAGE_COUNT_MAX = 100
const HIGH_NUMBER = 1_000_000
const NOT_JSON_TEXT = "the stored text is not JSON"

// The random parts: how many plays of two windows, how many steps each takes, and
// how many runs are played to their ends with a reload after each action.
const PLAY_COUNT = 1500
const PLAY_STEP_COUNT = 260
const RELOADED_RUN_COUNT = 60
const RUN_STEP_COUNT_MAX = 700
// One step in so many is of the kind.
const RELOAD_ONE_IN = 70
const CLOSE_ONE_IN = 70
const REOPEN_ONE_IN = 12
const NEW_RUN_ONE_IN = 14
// How many times each kind of meeting of two windows is to come up at the least.
const MEETING_COUNT_MIN = 500

// A linear congruential generator, with the factors of Numerical Recipes, whose
// lowest bits repeat soonest.
const GENERATOR_FACTOR = 1_664_525
const GENERATOR_INCREMENT = 1_013_904_223
const LOW_BIT_COUNT = 8

const {hit, stand, double, split} = BlackjackMove
const NO_WAKE = Object.freeze({kind: WakeKind.none})
const NO_FINISH = Object.freeze({kind: FinishKind.none})
// Stands for the reply of a state whose table alone is compared.
const NO_REPLY = Object.freeze({kind: "none"})

const module = readFileSync(MODULE_URL)
binding.initSync({module})
const AssertionError = binding.assertionErrorClass()
const OutcomeKind = binding.blackjackOutcomeKindNames()
const takenBets = binding.blackjackBets()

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

function lastOf(list) {
  return list[list.length - 1]
}

function anyOfferedOf(bets, draw) {
  const offered = []

  for (const {bet, isOffered} of bets) {
    if (isOffered) {
      offered.push(bet)
    }
  }

  return anyOf(offered, draw)
}

function withoutLast(text) {
  return text.slice(0, text.length - 1)
}

function listed(values, name) {
  const remaining = Array.from(values)

  return function next() {
    ok(remaining.length > 0, `${name} is drawn no more often than the case says`)
    return remaining.shift()
  }
}

// Run ids that no other source gives, each named for its window.
function runIdsOf(name) {
  let count = 0

  return function next() {
    count += 1
    return `${name}-${count}`
  }
}

function found(record) {
  return {kind: StoredRunKind.found, record}
}

function accepted(number) {
  return {kind: BlackjackReplyKind.accepted, number}
}

function refused(number, reason) {
  return {kind: BlackjackReplyKind.refused, number, reason}
}

function playedElsewhere(number) {
  return {kind: BlackjackReplyKind.playedElsewhere, number}
}

function undealtRecord(runId) {
  return {version: RUN_RECORD_VERSION, runId, handNumber: 1, chipsBefore: CHIPS_FIRST, hand: null}
}

function runOf({handNumber, chipsBefore, hand}) {
  if (hand === null) {
    return {handNumber, chipsBefore, hand}
  }

  return {handNumber, chipsBefore, hand: {bet: hand.bet, shoe: cardsOf(hand.cards), actions: numbersOf(hand.actions)}}
}

function handStateOf({cards, total, bet, result}) {
  return {cards: Array.from(cards), total, bet, result}
}

// The state a page is to see of `record`, with no reply, worked out from the
// core's table and not by the session.
function stateOfRecord(record) {
  const run = runOf(record)
  const outcome = binding.blackjackReadStored(run)
  strictEqual(outcome.kind, OutcomeKind.accepted, "the rules read the record")
  const {phase, handNumber, chips, riderHands, handInPlay, dealer, bets, actions} = binding.blackjackTable(outcome.run)
  let handBet = null

  if (record.hand !== null) {
    handBet = record.hand.bet
  }

  const state = {
    kind: phase,
    handNumber,
    chips,
    handBet,
    riderHands: Array.from(riderHands, handStateOf),
    handInPlay,
    dealer: {...dealer, faceUpCards: Array.from(dealer.faceUpCards)},
    bets: Array.from(takenBets, (bet) => ({bet, isOffered: bets.includes(bet)})),
    moves: Array.from(actions),
    reply: NO_REPLY
  }

  if (phase === BlackjackStateKind.over) {
    return {...state, finishKey: {list: HighScoreList.blackjack, finishId: record.runId}}
  }

  return state
}

function withoutReply(state) {
  return {...state, reply: NO_REPLY}
}

function plain(value) {
  const text = JSON.stringify(value)
  return JSON.parse(text)
}

function started({stored = NO_STORED_RUN, seeds = [], runIds = ["here"]} = {}) {
  const drawSeed = listed(seeds, "a seed")
  const drawRunId = listed(runIds, "a run's id")
  const game = blackjackGame({binding, drawSeed, drawRunId})
  return {game, step: game.start({options: {number: START_NUMBER, stored}, nowMs: 0})}
}

function act({game, step, action}) {
  return game.act({session: step.session, action: {number: ACTION_NUMBER, stored: NO_STORED_RUN, ...action}, nowMs: 0})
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

function valueOf(step) {
  return step.answers.find(isStoreAnswer).value
}

// The finish that goes with `record`, whose table is `state`.
function finishOfRecord({record: {runId}, state: {kind, chips}}) {
  const isFinished = kind === BlackjackStateKind.over && chips > 0

  if (!isFinished) {
    return NO_FINISH
  }

  return {kind: FinishKind.finished, finishId: runId, list: HighScoreList.blackjack, score: chips}
}

// The record of the first hand of a run, dealt from `seed` with `moves` made.
function dealtRecord({runId = "here", seed = HIT_SEED, bet = BET, moves = []} = {}) {
  const {game, step: first} = started({seeds: [seed], runIds: [runId]})
  let step = act({game, step: first, action: {kind: BlackjackActionKind.deal, bet}})
  let {record} = valueOf(step)

  for (const move of moves) {
    step = act({game, step, action: {kind: BlackjackActionKind.play, move, stored: found(record)}})
    record = valueOf(step).record
  }

  return record
}

function offeredBet(bet) {
  return {bet, isOffered: true}
}

// The page's names and numbers are the core's.
deepStrictEqual({...binding.blackjackActionNames()}, {...BlackjackMove}, "the moves are the core's actions")
deepStrictEqual({...binding.blackjackPhaseNames()}, {...BlackjackStateKind}, "the kinds of a state are the core's phases")
deepStrictEqual({...binding.blackjackResultKindNames()}, {...BlackjackResultKind}, "the kinds of a result are the core's")
deepStrictEqual({...binding.blackjackPlayRefusalNames()}, {...BlackjackRefusal}, "the refusals are the core's")
strictEqual(binding.blackjackHandCountMax(), BLACKJACK_HAND_COUNT_MAX, "the count of hands is the core's")

// What has a record's shape, which of two records is earlier, and what a write
// goes over.
{
  const undealt = undealtRecord("here")
  const dealt = dealtRecord()
  const hitOnce = dealtRecord({moves: [hit]})
  const stood = dealtRecord({moves: [hit, stand]})

  for (const record of [undealt, dealt, hitOnce, stood]) {
    const read = plain(record)
    deepStrictEqual(storedRunOf(read), found(record), "a record reads as it was written")
    deepStrictEqual(storedRunOf({...record, score: 1}), found(record), "a field no record has is left out")
  }

  const unreadValues = [
    {name: "null", value: null},
    {name: "text", value: "run"},
    {name: "a list", value: []},
    {name: "a later version", value: {...dealt, version: RUN_RECORD_VERSION + 1}},
    {name: "no id", value: {...dealt, runId: undefined}},
    {name: "an id that is a number", value: {...dealt, runId: 7}},
    {name: "a hand number that is text", value: {...dealt, handNumber: "1"}},
    {name: "chips below none", value: {...dealt, chipsBefore: -1}},
    {name: "chips that are a fraction", value: {...dealt, chipsBefore: 0.5}},
    {name: "no hand at all", value: {...dealt, hand: undefined}},
    {name: "a hand that is text", value: {...dealt, hand: "AB"}},
    {name: "a hand with no bet", value: {...dealt, hand: {...dealt.hand, bet: null}}},
    {name: "cards that are a list", value: {...dealt, hand: {...dealt.hand, cards: [0, 1]}}},
    {name: "a hand with no actions", value: {...dealt, hand: {bet: BET, cards: dealt.hand.cards}}}
  ]

  for (const {name, value} of unreadValues) {
    deepStrictEqual(storedRunOf(value), NO_STORED_RUN, `reads as no run: ${name}`)
  }

  const laterHand = {...dealt, handNumber: 2}
  const inOrder = [undealt, dealt, hitOnce, stood, laterHand]

  for (const [index, record] of inOrder.entries()) {
    for (const [otherIndex, other] of inOrder.entries()) {
      strictEqual(isEarlierRecord({record, other}), index < otherIndex, `the points ${index} and ${otherIndex} of a run`)
      strictEqual(isSameRecord({record: plain(record), other}), index === otherIndex, `the records ${index} and ${otherIndex}`)
      strictEqual(isEarlierRecord({record, other: {...other, runId: "other"}}), false, "a record is earlier than none of another run")
    }
  }

  const otherCards = dealtRecord({seed: OTHER_HIT_SEED})
  const otherRun = dealtRecord({runId: "other"})
  const writeCases = [
    {name: "nothing", stored: NO_STORED_RUN, record: hitOnce, madeFrom: found(dealt), isBehind: false},
    {name: "the record it was made from", stored: found(dealt), record: hitOnce, madeFrom: found(dealt), isBehind: false},
    {name: "the record of another run it was made from", stored: found(otherRun), record: undealt, madeFrom: found(otherRun), isBehind: false},
    {name: "an earlier record of its run", stored: found(undealt), record: hitOnce, madeFrom: found(dealt), isBehind: false},
    {name: "an earlier record, made from none", stored: found(undealt), record: hitOnce, madeFrom: NO_STORED_RUN, isBehind: false},
    {name: "another record at its point", stored: found(otherCards), record: dealt, madeFrom: found(undealt), isBehind: true},
    {name: "a later record of its run", stored: found(stood), record: hitOnce, madeFrom: found(dealt), isBehind: true},
    {name: "a later record than the one a new run was made from", stored: found(hitOnce), record: undealtRecord("other"), madeFrom: found(dealt), isBehind: true},
    {name: "another run", stored: found(otherRun), record: hitOnce, madeFrom: found(dealt), isBehind: true},
    {name: "another run, made from none", stored: found(otherRun), record: dealt, madeFrom: NO_STORED_RUN, isBehind: true}
  ]

  for (const {name, stored, record, madeFrom, isBehind} of writeCases) {
    strictEqual(isWriteBehind({stored, value: {record, madeFrom}}), isBehind, `a write over ${name}`)
  }
}

// A run from its start: a table with no cards, a deal, a move, and what is refused.
{
  const {game, step: first} = started({seeds: [HIT_SEED, OTHER_HIT_SEED, NATURAL_SEED]})
  const undealt = undealtRecord("here")
  const undealtState = stateOfRecord(undealt)
  deepStrictEqual(first.answers, [{kind: AnswerKind.state, state: {...undealtState, reply: accepted(START_NUMBER)}}], "a start with no run draws a new one, and stores nothing")
  deepStrictEqual(first.wake, NO_WAKE, "and wakes for nothing")
  const {riderHands, dealer, bets, handBet, kind} = stateOf(first)
  const offeredBets = Array.from(takenBets, offeredBet)
  deepStrictEqual({riderHands, bets, handBet, kind}, {riderHands: [], bets: offeredBets, handBet: null, kind: BlackjackStateKind.betting}, "it waits for any of the bets")
  deepStrictEqual(dealer, {faceUpCards: [], total: 0, hasFaceDownCard: false}, "with no card")

  const dealt = act({game, step: first, action: {kind: BlackjackActionKind.deal, bet: BET}})
  const {record, madeFrom} = valueOf(dealt)
  const dealtState = stateOfRecord(record)
  deepStrictEqual(dealt.answers, [
    {kind: AnswerKind.store, value: {record, madeFrom: NO_STORED_RUN}, finish: NO_FINISH},
    {kind: AnswerKind.state, state: {...dealtState, reply: accepted(ACTION_NUMBER)}}
  ], "a deal is stored, and then drawn")
  deepStrictEqual(dealt.wake, NO_WAKE, "and wakes for nothing")
  strictEqual(madeFrom, NO_STORED_RUN, "a first deal is made from nothing")
  const newRun = binding.blackjackNewRun()
  const {run} = binding.blackjackDeal(newRun, {bet: BET, seed: HIT_SEED})
  deepStrictEqual(record, {...undealt, hand: {bet: BET, cards: textOfCards(run.hand.shoe), actions: ""}}, "the record holds the cards the seed deals")
  strictEqual(record.hand.cards.length, SHOE_CARD_COUNT, "all that a hand can take")
  deepStrictEqual(plain(dealt.answers), dealt.answers, "each answer goes through JSON as it is")

  const stored = found(record)
  const early = act({game, step: dealt, action: {kind: BlackjackActionKind.deal, bet: BET, number: OTHER_NUMBER, stored}})
  deepStrictEqual(early.answers, [{kind: AnswerKind.state, state: {...dealtState, reply: refused(OTHER_NUMBER, BlackjackRefusal.playing)}}], "a deal with a hand in play is refused, and stores nothing")
  const unsplit = act({game, step: dealt, action: {kind: BlackjackActionKind.play, move: split, stored}})
  deepStrictEqual(stateOf(unsplit).reply, refused(ACTION_NUMBER, BlackjackRefusal.notPair), "and so is a split of no pair")
  const reopened = act({game, step: dealt, action: {kind: BlackjackActionKind.reopen, number: OTHER_NUMBER, stored}})
  deepStrictEqual(reopened.answers, [{kind: AnswerKind.state, state: {...dealtState, reply: accepted(OTHER_NUMBER)}}], "a reopen draws the run and stores nothing")

  const doubled = act({game, step: dealt, action: {kind: BlackjackActionKind.play, move: double, stored}})
  deepStrictEqual(valueOf(doubled).madeFrom, stored, "a move is made from what storage held")
  strictEqual(valueOf(doubled).record.hand.cards, record.hand.cards, "and changes no card")
  strictEqual(stateOf(doubled).riderHands[0].bet, BET + BET, "a double doubles the hand's chips")
  strictEqual(stateOf(doubled).handBet, BET, "and the bet it was dealt at stays")
  const next = act({game, step: doubled, action: {kind: BlackjackActionKind.deal, bet: BET, stored: found(valueOf(doubled).record)}})
  strictEqual(valueOf(next).record.handNumber, SECOND_HAND_NUMBER, "the next hand has the next number")
  strictEqual(valueOf(next).record.chipsBefore, stateOf(doubled).chips, "and the chips of the one before")
}

// The cards face down are in no state: a run whose hidden card and whose cards to
// come are others looks the same.
{
  let comparedCount = 0

  for (const {seed, moves} of [{seed: HIT_SEED, moves: []}, {seed: HIT_SEED, moves: [hit]}, {seed: PAIR_SEED, moves: [split]}, {seed: PAIR_SEED, moves: [split, hit]}]) {
    const record = dealtRecord({seed, moves})
    const {step} = started({stored: found(record)})
    const state = stateOf(step)
    strictEqual(state.kind, BlackjackStateKind.playing, "the hand is in play")
    strictEqual(state.dealer.hasFaceDownCard, true, "and the dealer's second card is hidden")
    const cards = cardsOf(record.hand.cards)
    const text = JSON.stringify(state)
    strictEqual(text.includes(record.hand.cards), false, "no state holds the stored text")
    let drawnCount = DEALER_CARD_COUNT

    for (const riderHand of state.riderHands) {
      drawnCount += riderHand.cards.length
    }

    for (let hidden = 0; hidden < CARD_COUNT; hidden += 1) {
      const others = Array.from(cards)
      others[HIDDEN_CARD_INDEX] = hidden
      others[drawnCount] = hidden
      const {step: other} = started({stored: found({...record, hand: {...record.hand, cards: textOfCards(others)}})})
      const isInPlay = stateOf(other).handNumber === 1 && stateOf(other).kind === BlackjackStateKind.playing

      if (isInPlay) {
        comparedCount += 1
        deepStrictEqual(stateOf(other), state, `no state tells of the hidden card ${hidden}`)
      }
    }
  }

  ok(comparedCount > CARD_COUNT, "most hidden cards leave the hand in play")
}

// Whole runs at random, each action followed by a reload, which goes on with the
// same cards.
{
  let endedCount = 0

  for (let seed = 0; seed < RELOADED_RUN_COUNT; seed += 1) {
    const draw = numbersFrom(seed)
    const game = blackjackGame({binding, drawSeed: draw, drawRunId: runIdsOf("reloaded")})
    let step = game.start({options: {number: 0, stored: NO_STORED_RUN}})
    let stored = NO_STORED_RUN
    let stepCount = 0

    while (stateOf(step).kind !== BlackjackStateKind.over) {
      stepCount += 1
      ok(stepCount < RUN_STEP_COUNT_MAX, "a run ends")
      const {bets, moves, kind} = stateOf(step)
      let action = {kind: BlackjackActionKind.play, number: stepCount, stored}

      if (kind === BlackjackStateKind.betting) {
        action = {...action, kind: BlackjackActionKind.deal, bet: anyOfferedOf(bets, draw)}
      } else {
        action = {...action, move: anyOf(moves, draw)}
      }

      step = game.act({session: step.session, action})
      deepStrictEqual(stateOf(step).reply, accepted(stepCount), "what a table offers is accepted")
      const read = plain(valueOf(step).record)
      stored = storedRunOf(read)
      const before = withoutReply(stateOf(step))
      const {finish} = step.answers.find(isStoreAnswer)
      deepStrictEqual(finish, finishOfRecord({record: read, state: before}), "a run that ends with chips has its finish, and no other does")
      const reloaded = game.start({options: {number: 0, stored}})
      deepStrictEqual(reloaded.answers, [{kind: AnswerKind.state, state: {...before, reply: accepted(0)}}], "a reload shows the same table, and stores nothing")
      step = reloaded
    }

    endedCount += 1
    const late = act({game, step, action: {kind: BlackjackActionKind.deal, stored, bet: BET}})
    deepStrictEqual(stateOf(late).reply, refused(ACTION_NUMBER, BlackjackRefusal.over), "a run that is over takes no deal")
    const again = act({game, step, action: {kind: BlackjackActionKind.newRun, stored}})
    deepStrictEqual(valueOf(again).madeFrom, stored, "a new run is stored in place of the one that is over")
    strictEqual(valueOf(again).record.hand, null, "with no hand")
  }

  strictEqual(endedCount, RELOADED_RUN_COUNT, "every run is played to its end")
}

// What storage holds, against a run whose hand has had one hit.
{
  const undealt = undealtRecord("here")
  const dealt = dealtRecord()
  const held = dealtRecord({moves: [hit]})
  const stood = dealtRecord({moves: [hit, stand]})
  const {game: laterGame, step: later} = started({stored: found(stood), seeds: [OTHER_HIT_SEED]})
  const nextHand = valueOf(act({game: laterGame, step: later, action: {kind: BlackjackActionKind.deal, bet: BET, stored: found(stood)}})).record
  const otherCards = dealtRecord({seed: OTHER_HIT_SEED, moves: [hit]})
  const cases = [
    {name: "the same record", record: held, isTaken: false},
    {name: "the run before its first deal", record: undealt, isTaken: false},
    {name: "the hand before the hit", record: dealt, isTaken: false},
    {name: "the hand after a stand", record: stood, isTaken: true},
    {name: "the hand after it", record: nextHand, isTaken: true},
    {name: "other cards at the same point", record: otherCards, isTaken: true},
    {name: "another run at an earlier point", record: dealtRecord({runId: "other"}), isTaken: true},
    {name: "another run before its first deal", record: undealtRecord("other"), isTaken: true}
  ]
  const actions = [
    {kind: BlackjackActionKind.deal, bet: BET},
    {kind: BlackjackActionKind.play, move: hit},
    {kind: BlackjackActionKind.newRun},
    {kind: BlackjackActionKind.reopen},
    {kind: BlackjackActionKind.takeStored}
  ]

  for (const {name, record, isTaken} of cases) {
    for (const action of actions) {
      const {game, step} = started({stored: found(held), seeds: [NATURAL_SEED], runIds: ["next"]})
      const answer = act({game, step, action: {...action, stored: found(record)}})
      const isGivenUp = isTaken || action.kind === BlackjackActionKind.takeStored

      if (isGivenUp) {
        deepStrictEqual(answer.answers, [{kind: AnswerKind.state, state: {...stateOfRecord(record), reply: playedElsewhere(ACTION_NUMBER)}}], `a ${action.kind} over ${name} takes it, and does nothing else`)
      } else {
        ok(stateOf(answer).reply.kind !== BlackjackReplyKind.playedElsewhere, `a ${action.kind} over ${name} goes on with its own run`)
      }
    }
  }

  // After a hit made on the record of `dealt`, storage still holds that record
  // where the page has not written yet.
  const {game, step} = started({stored: found(dealt), runIds: ["next"]})
  const hitStep = act({game, step, action: {kind: BlackjackActionKind.play, move: hit, stored: found(dealt)}})
  const reopened = act({game, step: hitStep, action: {kind: BlackjackActionKind.reopen, stored: found(dealt)}})
  const heldState = stateOfRecord(held)
  deepStrictEqual(stateOf(reopened), {...heldState, reply: accepted(ACTION_NUMBER)}, "a reopen before a write goes on with the hit")
  const renewed = act({game, step, action: {kind: BlackjackActionKind.newRun, stored: found(dealt)}})
  const reopenedNew = act({game, step: renewed, action: {kind: BlackjackActionKind.reopen, stored: found(dealt)}})
  deepStrictEqual(stateOf(reopenedNew), {...stateOfRecord(undealt), reply: accepted(ACTION_NUMBER)}, "and one before the write of a new run goes on with that")
  const moved = act({game, step: renewed, action: {kind: BlackjackActionKind.reopen, stored: found(held)}})
  deepStrictEqual(stateOf(moved).reply, playedElsewhere(ACTION_NUMBER), "but a run played on since is taken")

  // Where the write was `behind` and storage holds no run by now.
  const unstored = act({game, step: hitStep, action: {kind: BlackjackActionKind.takeStored, stored: NO_STORED_RUN}})
  deepStrictEqual(unstored.answers, [
    {kind: AnswerKind.store, value: {record: held, madeFrom: NO_STORED_RUN}, finish: NO_FINISH},
    {kind: AnswerKind.state, state: {...heldState, reply: accepted(ACTION_NUMBER)}}
  ], "with no run to take, the session stores its own and then draws it")
}

// Records of the right shape that the rules refuse. Each is written over, and only
// it.
{
  const dealt = dealtRecord()
  const {cards} = dealt.hand
  const repeatedCards = `${"A".repeat(REPEATED_CARD_COUNT)}${cards.slice(REPEATED_CARD_COUNT)}`
  const undealtState = stateOfRecord(undealtRecord("here"))
  const refusedRecords = [
    {name: "a card too few", record: {...dealt, hand: {...dealt.hand, cards: cards.slice(1)}}},
    {name: "a character that is no digit", record: {...dealt, hand: {...dealt.hand, cards: `?${cards.slice(1)}`}}},
    {name: "a card seven times", record: {...dealt, hand: {...dealt.hand, cards: repeatedCards}}},
    {name: "an action the rules refuse", record: {...dealt, hand: {...dealt.hand, actions: "D"}}},
    {name: "an action there is not", record: {...dealt, hand: {...dealt.hand, actions: "!"}}},
    {name: "a bet there is not", record: {...dealt, hand: {...dealt.hand, bet: 30}}},
    {name: "a hand past the last", record: {...dealt, handNumber: BLACKJACK_HAND_COUNT_MAX + 1}},
    {name: "a hand far past the last", record: {...dealt, handNumber: HIGH_NUMBER}},
    {name: "chips no run holds", record: {...dealt, chipsBefore: HIGH_NUMBER}},
    {name: "a later hand with none dealt", record: {...undealtRecord("here"), handNumber: 3}}
  ]

  for (const {name, record} of refusedRecords) {
    const stored = found(record)
    const {game, step} = started({stored, seeds: [HIT_SEED]})
    deepStrictEqual(stateOf(step), {...undealtState, reply: accepted(START_NUMBER)}, `a refused record reads as no run: ${name}`)
    const first = act({game, step, action: {kind: BlackjackActionKind.deal, bet: BET, stored}})
    const value = valueOf(first)
    deepStrictEqual(value, {record: dealt, madeFrom: stored}, `the first deal is made from it: ${name}`)
    strictEqual(isWriteBehind({stored, value}), false, `and is written over it: ${name}`)
    const {game: other, step: held} = started({stored: found(dealt)})
    const played = act({game: other, step: held, action: {kind: BlackjackActionKind.play, move: hit, stored}})
    deepStrictEqual(valueOf(played), {record: dealtRecord({moves: [hit]}), madeFrom: stored}, `a hand in play goes on over it: ${name}`)
    const healed = act({game: other, step: held, action: {kind: BlackjackActionKind.takeStored, stored}})
    deepStrictEqual(valueOf(healed), {record: dealt, madeFrom: stored}, `and is stored where a write found it: ${name}`)
  }
}

function startOverUnknownKind() {
  started({stored: {kind: "damaged"}})
}

// Calls no page makes. No error's text names a card.
{
  const dealt = dealtRecord()
  const {game, step} = started({stored: found(dealt)})
  const sessionFailure = {name: "Error", message: /^blackjack session: [a-z ]+: \w+$/}
  throws(() => act({game, step, action: {kind: "shuffle"}}), /blackjack session/, "an unknown action")
  throws(() => act({game, step, action: {kind: BlackjackActionKind.reopen, number: "1"}}), sessionFailure, "an action whose number is none")
  throws(startOverUnknownKind, sessionFailure, "a stored value of unknown kind")
  throws(() => act({game, step, action: {kind: BlackjackActionKind.play, move: "cheat"}}), AssertionError, "an unknown move")
  const {game: other, step: waiting} = started({seeds: [HIT_SEED]})
  throws(() => act({game: other, step: waiting, action: {kind: BlackjackActionKind.deal, bet: BET + 1}}), AssertionError, "an unknown bet")
}

// Storage for two windows. A key with no value is held as null, which is what
// Storage answers for it. Every record written of the run is kept in `written`.
// https://html.spec.whatwg.org/multipage/webstorage.html#dom-storage-getitem — checked 2026-12-29
class SharedStorage {
  constructor() {
    this.isFull = false
    this.isForgetful = false
    this.writes = []
    this.removalCount = 0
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

    if (this.isForgetful) {
      return
    }

    if (key === StorageKey.blackjack) {
      this.writes.push({beforeText: this.getItem(key), afterText: text})
    }

    this.values.set(key, text)
  }

  removeItem(key) {
    if (key === StorageKey.blackjack) {
      this.removalCount += 1
    }

    this.values.set(key, null)
  }

  record() {
    return JSON.parse(this.getItem(StorageKey.blackjack))
  }

  put(record) {
    this.values.set(StorageKey.blackjack, JSON.stringify(record))
  }
}

// A window's page and worker over `storage`, as a view of the game wires them.
// What the page sends waits until `workerStep`, and what the worker answers until
// `pageStep`. After a write that was `behind`, the page draws nothing until the
// answer to its `takeStored`.
function openWindow({storage, drawSeed, drawRunId}) {
  const toWorker = []
  const toPage = []
  const warnings = []
  const writes = []
  const storedByNumber = new Map()
  const settings = openStoredSettings({
    storage: () => storage,
    warn(description, error) { warnings.push({description, message: error.message}) }
  })
  const sessions = createWorkerSessions({
    games: {[GameName.blackjack]: blackjackGame({binding, drawSeed, drawRunId})},
    post(answer) { toPage.push(answer) },
    now() { return 0 },
    setTimer() { fail("nothing of a run wakes by itself") },
    clearTimer() { fail("a run has no timer") }
  })
  // `shown` is what storage held of the table drawn last, and `question` of the one
  // the rider agreed to end.
  const view = {
    number: 0,
    drawnNumberMin: 0,
    undrawnCount: 0,
    isLeaving: false,
    drawn: null,
    written: NO_STORED_RUN,
    shown: NO_STORED_RUN,
    question: NO_STORED_RUN
  }

  function read() {
    view.number += 1
    const stored = settings.readBlackjackRun()
    storedByNumber.set(view.number, stored)
    return {number: view.number, stored}
  }

  function send(action) {
    const request = {kind: RequestKind.act, session: SESSION, action: {...action, ...read()}}
    toWorker.push(structuredClone(request))
  }

  function store(value) {
    const written = settings.writeBlackjackRun(value)
    writes.push(written)

    if (written === RunWriteKind.stored) {
      view.written = found(value.record)
    }

    const isSentBack = written === RunWriteKind.behind && !view.isLeaving

    if (isSentBack) {
      send({kind: BlackjackActionKind.takeStored})
      view.drawnNumberMin = view.number
    }
  }

  // Draws `state`, and returns whether the page does.
  function draw(state) {
    const isDrawn = !view.isLeaving && state.reply.number >= view.drawnNumberMin

    if (isDrawn) {
      view.drawn = state
    } else {
      view.undrawnCount += 1
    }

    return isDrawn
  }

  function pageStep() {
    const {kind, value, state} = structuredClone(toPage.shift())

    switch (kind) {
      case AnswerKind.store:
        store(value)
        return false
      case AnswerKind.state:
        return draw(state)
      default:
        return false
    }
  }

  function workerStep() {
    sessions.receive(toWorker.shift())
  }

  function run() {
    for (let count = 0; count < MESSAGE_COUNT_MAX; count += 1) {
      if (toWorker.length > 0) {
        workerStep()
      } else if (toPage.length > 0) {
        pageStep()
      } else {
        return
      }
    }

    fail("the window and its worker go on answering each other")
  }

  toWorker.push(structuredClone({kind: RequestKind.start, game: GameName.blackjack, session: SESSION, options: read()}))

  return {
    view,
    warnings,
    writes,
    toWorker,
    toPage,
    send,
    run,
    workerStep,
    pageStep,
    isAwaiting() { return view.drawn === null || view.drawn.reply.number !== view.number },
    storedFor(number) { return storedByNumber.get(number) },
    deal(bet = BET) { send({kind: BlackjackActionKind.deal, bet}) },
    play(move) { send({kind: BlackjackActionKind.play, move}) },
    newRun() { send({kind: BlackjackActionKind.newRun}) },
    reopen() { send({kind: BlackjackActionKind.reopen}) },
    state() { return withoutReply(view.drawn) },
    replyKind() { return view.drawn.reply.kind }
  }
}

function windowOver({storage, seeds = [], name}) {
  const opened = openWindow({storage, drawSeed: listed(seeds, "a seed"), drawRunId: runIdsOf(name)})
  opened.run()
  return opened
}

// Two windows on a run, its first hand dealt and in play.
function twoWindows({seeds = [], otherSeeds = []} = {}) {
  const storage = new SharedStorage()
  const first = windowOver({storage, seeds: [HIT_SEED, ...seeds], name: "first"})
  first.deal()
  first.run()
  const second = windowOver({storage, seeds: otherSeeds, name: "second"})
  deepStrictEqual(second.state(), first.state(), "the second window goes on with the first one's hand")
  return {storage, first, second}
}

// Two deals at once, of a run just begun and of one with a hand behind it.
for (const isBegun of [false, true]) {
  const storage = new SharedStorage()
  const first = windowOver({storage, seeds: [HIT_SEED, HIT_SEED], name: "first"})

  if (isBegun) {
    first.deal()
    first.run()
    first.play(stand)
  } else {
    first.newRun()
  }

  first.run()
  const second = windowOver({storage, seeds: [OTHER_HIT_SEED], name: "second"})
  first.deal()
  second.deal()
  first.workerStep()
  second.workerStep()
  second.run()
  const dealt = storage.record()
  first.run()
  strictEqual(lastOf(first.writes), RunWriteKind.behind, "of two deals at once, the second to be written is not stored")
  deepStrictEqual(storage.record(), dealt, "and the first one written stands")
  deepStrictEqual([first.replyKind(), first.state()], [BlackjackReplyKind.playedElsewhere, stateOfRecord(dealt)], "and is drawn in both windows")
  deepStrictEqual(second.state(), first.state(), "as the same hand")
}

// Two first deals at once of runs that neither window had stored.
{
  const storage = new SharedStorage()
  const first = windowOver({storage, seeds: [HIT_SEED], name: "first"})
  const second = windowOver({storage, seeds: [OTHER_HIT_SEED], name: "second"})
  first.deal()
  second.deal()
  first.run()
  second.run()
  strictEqual(storage.record().runId, "first-1", "the run dealt first stands")
  deepStrictEqual(second.state(), first.state(), "and the other window goes on with it")
}

// One move in both windows at once, and a move against another.
for (const move of [hit, stand]) {
  const {storage, first, second} = twoWindows()
  first.play(hit)
  second.play(move)
  first.run()
  const kept = storage.record()
  second.run()
  deepStrictEqual(storage.record(), kept, "the move stored first stands")
  deepStrictEqual(second.state(), first.state(), "and both windows show it")
}

// A window that is hands behind: its next press plays nothing.
{
  const {storage, first, second} = twoWindows({seeds: [OTHER_HIT_SEED]})
  first.play(stand)
  first.run()
  first.deal()
  first.run()
  const kept = storage.record()

  for (const press of [() => { second.play(hit) }, () => { second.play(hit) }]) {
    press()
    second.run()
  }

  strictEqual(kept.handNumber, SECOND_HAND_NUMBER, "the first window is a hand ahead")
  strictEqual(storage.record().hand.actions.length, 1, "the first press takes the hand, and the second one plays it")
  strictEqual(second.replyKind(), BlackjackReplyKind.accepted, "once it is drawn")
}

// A new run in one window against an action in the other, before and after its
// first deal, whichever is written first.
for (const isDealt of [false, true]) {
  const {storage, first, second} = twoWindows({seeds: [OTHER_HIT_SEED]})
  second.play(hit)
  second.workerStep()
  first.newRun()
  first.run()

  if (isDealt) {
    first.deal()
    first.run()
  }

  const begun = storage.record()
  strictEqual(begun.runId, "first-2", "a new run is stored at once")
  second.run()
  deepStrictEqual(storage.record(), begun, "a hit made before it is not stored over it")
  deepStrictEqual([second.replyKind(), second.state()], [BlackjackReplyKind.playedElsewhere, first.state()], "and its window goes on with the new run")
}

{
  const {storage, first, second} = twoWindows({seeds: [OTHER_HIT_SEED]})
  first.newRun()
  first.workerStep()
  second.play(hit)
  second.run()
  const played = storage.record()
  first.run()
  deepStrictEqual(storage.record(), played, "a new run is not stored over a hand played on since")
  deepStrictEqual([first.replyKind(), first.state()], [BlackjackReplyKind.playedElsewhere, second.state()], "which is drawn, to be asked about again")
  first.newRun()
  first.run()
  deepStrictEqual(storage.record(), undealtRecord("first-3"), "and the next question ends it")
  const reloaded = windowOver({storage, name: "reloaded"})
  deepStrictEqual(reloaded.state(), first.state(), "a reload does not bring the ended run back")
}

// A window opened again before the answer to its new run is written.
{
  const {storage, first} = twoWindows()
  first.newRun()
  first.reopen()
  first.run()
  deepStrictEqual([first.replyKind(), first.state()], [BlackjackReplyKind.accepted, stateOfRecord(undealtRecord("first-2"))], "the new run is drawn")
  strictEqual(storage.record().runId, "first-2", "and stored")
}

// A window opened again before the answer to its hit, which another window's
// stand comes before: the hit's state, and the reopen's, are never drawn.
{
  const {storage, first, second} = twoWindows()
  first.play(hit)
  first.reopen()
  second.play(stand)
  second.run()
  const stood = storage.record()
  const before = first.state()
  first.workerStep()
  first.workerStep()

  while (first.toPage.length > 0) {
    first.pageStep()
    deepStrictEqual(first.state(), before, "nothing is drawn until the stored record is taken")
  }

  first.run()
  deepStrictEqual(first.state(), stateOfRecord(stood), "the stand is")
  deepStrictEqual(storage.record(), stood, "and stands")
}

// A key removed while another window begins a run.
{
  const {storage, first} = twoWindows({seeds: [OTHER_HIT_SEED]})
  storage.removeItem(StorageKey.blackjack)
  const other = windowOver({storage, seeds: [NATURAL_SEED], name: "other"})
  strictEqual(storage.record(), null, "a run not dealt is not stored")
  first.play(hit)
  first.workerStep()
  other.deal()
  other.run()
  const begun = storage.record()
  strictEqual(begun.runId, "other-1", "the other window's run is stored at its first deal")
  first.run()
  deepStrictEqual(storage.record(), begun, "a hit made as the key was gone is not stored over it")
  deepStrictEqual([first.replyKind(), first.state()], [BlackjackReplyKind.playedElsewhere, other.state()], "and its window goes on with that run")
}

{
  const {storage, first} = twoWindows()
  storage.removeItem(StorageKey.blackjack)
  const other = windowOver({storage, seeds: [NATURAL_SEED], name: "other"})
  first.play(hit)
  first.run()
  strictEqual(storage.record().runId, "first-1", "a run in play is stored again where the key is gone")
  other.deal()
  other.run()
  deepStrictEqual([other.replyKind(), other.state()], [BlackjackReplyKind.playedElsewhere, first.state()], "and a run not dealt gives way to it")
}

// Damaged values: text that is no record, and one that the rules refuse, before a
// start, in the middle of a hand, and between an action and its write.
{
  const good = JSON.stringify(dealtRecord())
  const undealtState = stateOfRecord(undealtRecord("first-1"))
  const damagedTexts = [
    {name: "text cut short", text: good.slice(0, good.length - CUT_CHARACTER_COUNT), warningCount: 1},
    {name: "text with a stray character", text: good.replace("\"cards\":\"", "\"cards\":\"\n"), warningCount: 1},
    {name: "text with no quotes", text: good.replaceAll("\"", ""), warningCount: 1},
    {name: "a later release's record", text: JSON.stringify({...dealtRecord(), version: RUN_RECORD_VERSION + 1, handNumber: HIGH_NUMBER}), warningCount: 0},
    {name: "a record the rules refuse", text: JSON.stringify({...dealtRecord({runId: "other"}), handNumber: HIGH_NUMBER}), warningCount: 0},
    {name: "one of the same run", text: JSON.stringify({...dealtRecord({runId: "first-1"}), handNumber: HIGH_NUMBER}), warningCount: 0}
  ]

  for (const {name, text, warningCount} of damagedTexts) {
    const storage = new SharedStorage()
    storage.setItem(StorageKey.theme, "dark")
    storage.values.set(StorageKey.blackjack, text)
    const first = windowOver({storage, seeds: [HIT_SEED], name: "first"})
    strictEqual(first.warnings.length, warningCount, `a start over it warns where it is no JSON: ${name}`)

    for (const {message} of first.warnings) {
      strictEqual(message, NOT_JSON_TEXT, `and quotes nothing of it: ${name}`)
    }

    deepStrictEqual(first.state(), undealtState, `a new run begins: ${name}`)
    first.deal()
    first.run()
    deepStrictEqual([first.writes, storage.record()], [[RunWriteKind.stored], dealtRecord({runId: "first-1"})], `and is stored over it: ${name}`)

    storage.values.set(StorageKey.blackjack, text)
    first.play(hit)
    first.run()
    deepStrictEqual(storage.record(), dealtRecord({runId: "first-1", moves: [hit]}), `a hand in play goes on over it: ${name}`)
    first.play(stand)
    storage.values.set(StorageKey.blackjack, text)
    first.run()
    const stood = dealtRecord({runId: "first-1", moves: [hit, stand]})
    deepStrictEqual(storage.record(), stood, `and one damaged as an action is made is written over: ${name}`)
    deepStrictEqual(first.state(), stateOfRecord(stood), `and the action is drawn: ${name}`)
  }
}

// A storage that is full, and one that forgets what it is given: the run goes on
// in its window, and no reload goes back to an earlier hand.
for (const fault of ["isFull", "isForgetful"]) {
  const {storage, first} = twoWindows()
  storage[fault] = true
  first.play(hit)
  first.run()
  strictEqual(lastOf(first.writes), RunWriteKind.failed, `a write that is refused says so: ${fault}`)
  strictEqual(storage.record(), null, `and the key is removed: ${fault}`)
  const hitRecord = dealtRecord({runId: "first-1", moves: [hit]})
  deepStrictEqual(first.state(), stateOfRecord(hitRecord), `the hit is drawn: ${fault}`)
  const reloaded = windowOver({storage, seeds: [NATURAL_SEED], name: "reloaded"})
  deepStrictEqual(reloaded.state().riderHands, [], `a reload begins a new run: ${fault}`)
  first.reopen()
  first.run()
  strictEqual(first.state().riderHands.length, 1, `the window that played on keeps its hand: ${fault}`)
  storage[fault] = false
  first.play(stand)
  first.run()
  strictEqual(lastOf(first.writes), RunWriteKind.stored, `storage with room again takes the run: ${fault}`)
  deepStrictEqual(storage.record(), dealtRecord({runId: "first-1", moves: [hit, stand]}), `with every action made: ${fault}`)
  reloaded.deal()
  reloaded.run()
  deepStrictEqual(reloaded.state(), first.state(), `and the run not dealt gives way: ${fault}`)
}

// A run that could not be saved gives way to one stored since.
{
  const {storage, first} = twoWindows()
  storage.isFull = true
  first.play(hit)
  first.run()
  storage.isFull = false
  const other = windowOver({storage, seeds: [OTHER_HIT_SEED], name: "other"})
  other.deal()
  other.run()
  first.play(stand)
  first.run()
  deepStrictEqual([first.replyKind(), first.state()], [BlackjackReplyKind.playedElsewhere, other.state()], "the stored run is taken")
}

// The limit that stays with a full storage: a window left open plays on from its
// own older hand, and the one that is ahead goes on with its own.
{
  const {storage, first, second} = twoWindows()
  storage.isFull = true
  first.play(hit)
  first.run()
  first.play(stand)
  first.run()
  second.play(hit)
  second.run()
  strictEqual(second.replyKind(), BlackjackReplyKind.accepted, "the window left open plays its own hand")
  storage.isFull = false
  second.reopen()
  second.run()
  first.newRun()
  first.run()
  strictEqual(storage.record().runId, "first-2", "and saving goes on")
}

function blockedStorage() {
  throw new Error("storage blocked")
}

// Storage that is blocked altogether.
{
  const warnings = []
  const blocked = openStoredSettings({storage: blockedStorage, warn(description) { warnings.push(description) }})
  deepStrictEqual(blocked.readBlackjackRun(), NO_STORED_RUN, "blocked storage reads as no run")
  strictEqual(blocked.writeBlackjackRun({record: dealtRecord(), madeFrom: NO_STORED_RUN}), RunWriteKind.failed, "and a write to it fails")
  ok(warnings.includes("Blackjack run not stored"), "and is warned of")
}

// Two windows at random. `shownHands` holds the cards each hand of each run was
// first shown with, across both windows and every reload.
function createTable(seed) {
  const draw = numbersFrom(seed)
  const storage = new SharedStorage()
  const shownHands = new Map()
  const leaving = []
  const counts = {deal: 0, behind: 0, elsewhere: 0, newRun: 0, reload: 0, closed: 0, undrawn: 0}
  let windowCount = 0

  function open() {
    windowCount += 1
    return openWindow({storage, drawSeed: draw, drawRunId: runIdsOf(`window-${windowCount}`)})
  }

  const windows = [open(), open()]

  function isOneIn(count) {
    return draw() % count === 0
  }

  // What storage held of the table the window draws: the record it took, the one
  // it has just stored, or the one it drew before. A start takes what it reads.
  function shownRunOf({view: {drawn: {reply}, written, shown}, storedFor}) {
    const isRead = reply.kind === BlackjackReplyKind.playedElsewhere || reply.number === FIRST_NUMBER

    if (isRead) {
      return storedFor(reply.number)
    }

    if (written.kind === StoredRunKind.found) {
      return written
    }

    return shown
  }

  // Whether `record` is `before` with one more hand, or with one more action.
  function isNextOf({record, before}) {
    const {hand, handNumber} = record

    if (hand.actions === "") {
      const isFirst = before.hand === null && handNumber === 1
      return isFirst || handNumber === before.handNumber + 1
    }

    const actionsBefore = withoutLast(hand.actions)
    return isSameRecord({record: {...record, hand: {...hand, actions: actionsBefore}}, other: before})
  }

  function checkShown(target) {
    const {view} = target
    const isWritten = view.written.kind === StoredRunKind.found
    const before = view.shown
    const shown = shownRunOf(target)
    view.shown = shown
    view.written = NO_STORED_RUN

    if (shown.kind === StoredRunKind.none) {
      const undealt = undealtRecord("new")
      deepStrictEqual(target.state(), stateOfRecord(undealt), "a run that was never stored shows no card")
      return
    }

    const {record} = shown
    deepStrictEqual(target.state(), stateOfRecord(record), "what is drawn was stored first")
    const isSameRun = before.kind === StoredRunKind.found && record.runId === before.record.runId

    if (isSameRun) {
      strictEqual(isEarlierRecord({record, other: before.record}), false, "no window goes back within a run")
    }

    if (record.hand === null) {
      return
    }

    const isPlayed = isWritten && before.kind === StoredRunKind.found

    if (isPlayed) {
      ok(isNextOf({record, before: before.record}), "a press is played on the hand its rider was looking at")
    }

    const name = `${record.runId}/${record.handNumber}`
    const cards = `${record.chipsBefore}/${record.hand.bet}/${record.hand.cards}`

    if (shownHands.has(name)) {
      strictEqual(cards, shownHands.get(name), "no hand is shown with two sets of cards")
    } else {
      shownHands.set(name, cards)
      counts.deal += 1
    }
  }

  // The write a page step made, if any, by the window `writer`.
  function checkWrites({writer, writeCount}) {
    for (const {beforeText, afterText} of storage.writes.slice(writeCount)) {
      const before = JSON.parse(beforeText)
      const after = JSON.parse(afterText)

      if (before === null) {
        continue
      }

      if (before.runId === after.runId) {
        strictEqual(isEarlierRecord({record: before, other: after}), true, "storage never goes back")
      } else {
        strictEqual(after.hand, null, "another run is stored before its first deal")
        deepStrictEqual(found(before), writer.view.question, "and only over the run its rider was asked about")
        counts.newRun += 1
      }
    }

    strictEqual(storage.removalCount, 0, "and the key is never removed")
  }

  function pageStep(target) {
    const writeCount = storage.writes.length
    const answered = target.writes.length
    const {undrawnCount} = target.view
    const isDrawn = target.pageStep()
    checkWrites({writer: target, writeCount})
    const isBehind = target.writes.length > answered && lastOf(target.writes) === RunWriteKind.behind

    if (isBehind) {
      counts.behind += 1
    }

    counts.undrawn += target.view.undrawnCount - undrawnCount

    if (!isDrawn) {
      return
    }

    checkShown(target)

    if (target.replyKind() === BlackjackReplyKind.playedElsewhere) {
      counts.elsewhere += 1
    }
  }

  // The rider presses what the table offers, and nothing while an answer is awaited.
  function press(target) {
    const {view} = target
    const {kind, bets, moves} = view.drawn
    const isRenewed = kind === BlackjackStateKind.over || isOneIn(NEW_RUN_ONE_IN)

    if (isRenewed) {
      view.question = view.shown
      target.newRun()
    } else if (kind === BlackjackStateKind.betting) {
      const bet = anyOfferedOf(bets, draw)
      target.deal(bet)
    } else {
      target.play(anyOf(moves, draw))
    }
  }

  function leave(index) {
    const target = windows[index]
    const {view} = target
    view.isLeaving = true
    leaving.push(target)
    windows[index] = open()
    counts.closed += 1
  }

  function settle(target) {
    if (target.toPage.length > 0) {
      pageStep(target)
    } else if (target.toWorker.length > 0) {
      target.workerStep()
    }
  }

  function step() {
    const index = draw() % windows.length
    const target = windows[index]

    if (isOneIn(RELOAD_ONE_IN)) {
      // What the worker had not posted, or the page not heard, is lost.
      windows[index] = open()
      counts.reload += 1
      return
    }

    if (isOneIn(CLOSE_ONE_IN)) {
      leave(index)
      return
    }

    if (isOneIn(REOPEN_ONE_IN)) {
      target.reopen()
      return
    }

    // A window that has left hears what its session stored last.
    const [left] = leaving
    const isLeftDue = left !== undefined && isOneIn(windows.length + 1)

    if (isLeftDue) {
      settle(left)

      if (left.toPage.length + left.toWorker.length === 0) {
        leaving.shift()
      }

      return
    }

    const isWorkerFirst = target.toPage.length === 0 || isOneIn(windows.length)
    const isWorkerDue = target.toWorker.length > 0 && isWorkerFirst

    if (isWorkerDue) {
      target.workerStep()
    } else if (target.toPage.length > 0) {
      pageStep(target)
    } else if (!target.isAwaiting()) {
      press(target)
    }
  }

  // Hands on every message there is, first what the windows that left have.
  function drain() {
    for (const target of [...leaving, ...windows]) {
      while (target.toPage.length + target.toWorker.length > 0) {
        settle(target)
      }
    }
  }

  function finish() {
    drain()

    for (const target of windows) {
      target.reopen()
      drain()
      strictEqual(target.isAwaiting(), false, "every window has its answer")
    }

    const record = storage.record()

    if (record !== null) {
      for (const target of windows) {
        deepStrictEqual(target.state(), stateOfRecord(record), "and shows the run in storage")
      }
    }
  }

  return {step, finish, counts}
}

{
  const {counts: totals} = createTable(0)

  for (let seed = 0; seed < PLAY_COUNT; seed += 1) {
    try {
      const {step, finish, counts} = createTable(seed)

      for (let count = 0; count < PLAY_STEP_COUNT; count += 1) {
        step()
      }

      finish()

      for (const [name, count] of Object.entries(counts)) {
        totals[name] += count
      }
    } catch (error) {
      throw new Error(`the random play of seed ${seed} breaks a rule`, {cause: error})
    }
  }

  for (const [name, count] of Object.entries(totals)) {
    ok(count >= MEETING_COUNT_MIN, `the random plays meet often enough: ${name}, ${count}`)
  }

  console.log(`blackjack session: ${PLAY_COUNT} random plays`, totals)
}

console.log("blackjack session: all cases pass")
