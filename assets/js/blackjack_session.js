// A session of Blackjack as the games' worker holds it: a run, and what tells it
// from every other run. The rules are the core's, handed in as the games'
// binding, and the seed of each hand and the id of each run come from what is
// handed in beside it. Nothing else here reads anything but its arguments: a
// call takes the session and what the rider did, and returns a step, `{session,
// answers, wake}`: the next session and what to send the page, in order. No step
// asks for a wake, since nothing of the game runs by itself.
//
// Each action brings what storage holds, and is played only where that is the
// run held here. Where another window has played on, its run is taken instead.
//
// A run holds the dealer's hidden card and every card to come. It leaves here
// only in a value to store, and no error's text names a part of it.

import {assertCondition, unreachable} from "#core/assert.js"
import {
  NO_STORED_RUN,
  RUN_RECORD_VERSION,
  StoredRunKind,
  isEarlierRecord,
  isSameRecord
} from "./blackjack_progress.js"
import {NO_FINISH, finishOf} from "./game_finish.js"
import {AnswerKind, BlackjackActionKind, BlackjackReplyKind, HighScoreList} from "./games_messages.js"
import {WakeKind} from "./games_worker_sessions.js"
import {cardsOf, textOfCards} from "./playing_card_record_text.js"
import {numbersOf, textOfNumbers} from "./record_digits.js"

const ReadKind = Object.freeze({none: "none", found: "found"})
const NO_WAKE = Object.freeze({kind: WakeKind.none})

function acceptedReply(number) {
  return {kind: BlackjackReplyKind.accepted, number}
}

// The cards and the actions of a run leave the binding as typed arrays, and are
// stored as text.
function recordOf({runId, run}) {
  const {handNumber, chipsBefore, hand} = run
  const undealt = {version: RUN_RECORD_VERSION, runId, handNumber, chipsBefore, hand: null}

  if (hand === null) {
    return undealt
  }

  const {bet, shoe, actions} = hand
  return {...undealt, hand: {bet, cards: textOfCards(shoe), actions: textOfNumbers(actions)}}
}

// The fields of `record` as the binding judges them.
function storedFieldsOf({handNumber, chipsBefore, hand}) {
  if (hand === null) {
    return {handNumber, chipsBefore, hand}
  }

  const {bet, cards, actions} = hand
  return {handNumber, chipsBefore, hand: {bet, shoe: cardsOf(cards), actions: numbersOf(actions)}}
}

function riderHandOf({cards, total, bet, result}) {
  return {cards: Array.from(cards), total, bet, result}
}

function finishKeyOf({runId}) {
  return {list: HighScoreList.blackjack, finishId: runId}
}

/**
 * Blackjack for the games' worker, over the rules of `binding`, the games'
 * loaded WebAssembly binding. `drawSeed` gives the seed of each hand, a whole
 * number under 2^32, and `drawRunId` a text that no other run has.
 */
export function blackjackGame({binding, drawSeed, drawRunId}) {
  const OutcomeKind = binding.blackjackOutcomeKindNames()
  const Phase = binding.blackjackPhaseNames()
  const takenBets = binding.blackjackBets()

  function stateOf({session, reply}) {
    const {run} = session
    const {phase, handNumber, chips, riderHands, handInPlay, dealer, bets, actions} = binding.blackjackTable(run)
    const {faceUpCards, total, hasFaceDownCard} = dealer
    let handBet = null

    if (run.hand !== null) {
      handBet = run.hand.bet
    }

    const table = {
      kind: phase,
      handNumber,
      chips,
      handBet,
      riderHands: Array.from(riderHands, riderHandOf),
      handInPlay,
      dealer: {faceUpCards: Array.from(faceUpCards), total, hasFaceDownCard},
      bets: Array.from(takenBets, (bet) => ({bet, isOffered: bets.includes(bet)})),
      moves: Array.from(actions),
      reply
    }

    if (phase === Phase.over) {
      return {...table, finishKey: finishKeyOf(session)}
    }

    return table
  }

  function drawn({session, reply}) {
    const state = stateOf({session, reply})
    return {session, answers: [{kind: AnswerKind.state, state}], wake: NO_WAKE}
  }

  // The value to store goes first, so a card is in storage before it is shown.
  function storedAndDrawn({session, reply}) {
    const value = {record: recordOf(session), madeFrom: session.madeFrom}
    const step = drawn({session, reply})
    return {...step, answers: [{kind: AnswerKind.store, value, finish: session.finish}, ...step.answers]}
  }

  function newRunFrom(madeFrom) {
    return {runId: drawRunId(), run: binding.blackjackNewRun(), madeFrom, finish: NO_FINISH}
  }

  // The session of the run that `stored` holds. A record the rules refuse is none.
  function readRun(stored) {
    if (stored.kind === StoredRunKind.none) {
      return {kind: ReadKind.none}
    }

    assertCondition(stored.kind === StoredRunKind.found, `blackjack session: a stored value of unknown kind: ${String(stored.kind)}`)
    const {record} = stored
    const fields = storedFieldsOf(record)
    const outcome = binding.blackjackReadStored(fields)

    if (outcome.kind === OutcomeKind.refused) {
      return {kind: ReadKind.none}
    }

    return {kind: ReadKind.found, session: {runId: record.runId, run: outcome.run, madeFrom: NO_STORED_RUN, finish: NO_FINISH}}
  }

  // Whether the run of `record` is one the session already holds or has moved on
  // from. The record that the session's last value to store was made from stays in
  // storage until the page has written that value, a new run's among them.
  function isMovedOnFrom({session, record}) {
    const held = recordOf(session)
    const {madeFrom} = session
    const isHeld = isSameRecord({record, other: held})
    const isReplaced = madeFrom.kind === StoredRunKind.found && isSameRecord({record, other: madeFrom.record})
    const isPassed = isReplaced || isEarlierRecord({record, other: held})
    return isHeld || isPassed
  }

  function isTaken({session, action, read}) {
    if (read.kind !== ReadKind.found) {
      return false
    }

    // The session's own run was `behind` in this write, and is given up whatever
    // it has come to.
    if (action.kind === BlackjackActionKind.takeStored) {
      return true
    }

    return !isMovedOnFrom({session, record: action.stored.record})
  }

  function start({options: {number, stored}}) {
    const read = readRun(stored)
    const reply = acceptedReply(number)

    if (read.kind === ReadKind.found) {
      return drawn({session: read.session, reply})
    }

    return drawn({session: newRunFrom(NO_STORED_RUN), reply})
  }

  // A deal or a move is what ends a run, and one that is over takes neither.
  function finishAfterChange({runId, run}) {
    const {phase, chips} = binding.blackjackTable(run)

    if (phase !== Phase.over) {
      return NO_FINISH
    }

    return finishOf({...finishKeyOf({runId}), score: chips})
  }

  // The step of a deal or a move, by the `outcome` the rules gave it.
  function changed({session, action, outcome}) {
    const {number, stored} = action

    if (outcome.kind === OutcomeKind.refused) {
      const reply = {kind: BlackjackReplyKind.refused, number, reason: outcome.reason}
      return drawn({session, reply})
    }

    const {runId} = session
    const {run} = outcome
    const next = {runId, run, madeFrom: stored, finish: finishAfterChange({runId, run})}
    return storedAndDrawn({session: next, reply: acceptedReply(number)})
  }

  function deal({session, action}) {
    const wager = {bet: action.bet, seed: drawSeed()}
    const outcome = binding.blackjackDeal(session.run, wager)
    return changed({session, action, outcome})
  }

  function play({session, action}) {
    const outcome = binding.blackjackPlay(session.run, action.move)
    return changed({session, action, outcome})
  }

  function act({session, action}) {
    const {number, stored} = action
    assertCondition(Number.isSafeInteger(number), `blackjack session: an action has a whole number: ${String(number)}`)
    const read = readRun(stored)

    if (isTaken({session, action, read})) {
      return drawn({session: read.session, reply: {kind: BlackjackReplyKind.playedElsewhere, number}})
    }

    const reply = acceptedReply(number)

    switch (action.kind) {
      case BlackjackActionKind.deal:
        return deal({session, action})
      case BlackjackActionKind.play:
        return play({session, action})
      case BlackjackActionKind.newRun:
        return storedAndDrawn({session: newRunFrom(stored), reply})
      case BlackjackActionKind.reopen:
        return drawn({session, reply})
      case BlackjackActionKind.takeStored:
        return storedAndDrawn({session: {...session, madeFrom: stored}, reply})
      default:
        return unreachable(action.kind, "blackjack session: an action of unknown kind")
    }
  }

  return Object.freeze({
    /** The first step of a session of `options`, `{number, stored}`: the run storage holds, or a new one, which is stored at its first deal. */
    start,
    /** The step of what the rider did, an `action` of a `BlackjackActionKind`. */
    act
  })
}
