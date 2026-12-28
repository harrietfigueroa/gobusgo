// A session of Solitaire as the games' worker holds it: the game in play, and
// the search for a deal where one is wanted. The rules and the search are the
// core's, handed in as the games' binding, and the seed of each search comes
// from what is handed in beside it. Nothing else here reads anything but its
// arguments: a call takes the session, what happened, and the time in
// milliseconds of a clock that never goes back, and returns a step,
// `{session, answers, wake}`: the next session, what to send the page in
// order, and when to call `wake`, if at all.
//
// A deal is searched for one attempt per wake, and a deal that an attempt
// proved is played at the wake after it, so a pause that comes as an attempt
// runs is heard first and drops what the attempt found. The game before stays
// in the session until then. Besides a search, only a running clock wakes.
//
// Storage can hold a game that is ahead of the one held here, from another tab,
// so each action that brings what storage holds takes that game on first.

import {assertCondition, unreachable} from "#core/assert.js"
import {AnswerKind, SolitaireActionKind, SolitaireRefusal, SolitaireReplyKind, SolitaireStateKind} from "./games_messages.js"
import {WakeKind} from "./games_worker_sessions.js"
import {NO_STORED_GAME, RECORD_VERSION, StoredGameKind, isRecordAhead} from "./solitaire_progress.js"
import {cardsOf, movesOf, textOfCards, textOfMoves} from "./solitaire_record_text.js"

const HeldKind = Object.freeze({none: "none", playing: "playing"})
// A search makes its next attempt from a seed (`seeking`), has a deal to play
// (`proved`), was ended by a pause (`paused`), or has no attempt left
// (`exhausted`).
const SearchKind = Object.freeze({none: "none", seeking: "seeking", proved: "proved", paused: "paused", exhausted: "exhausted"})
const ReadKind = Object.freeze({none: "none", refused: "refused", found: "found"})
const SECOND_MS = 1000
const FIRST_DEAL_NUMBER = 1
const NO_WAKE = Object.freeze({kind: WakeKind.none})
const NO_REPLY = Object.freeze({kind: SolitaireReplyKind.none})
const NO_SEARCH = Object.freeze({kind: SearchKind.none})
const NEW_SESSION = Object.freeze({held: Object.freeze({kind: HeldKind.none}), search: NO_SEARCH, isDealAsked: false, refused: NO_STORED_GAME})

function isSearching({kind}) {
  return kind === SearchKind.seeking || kind === SearchKind.proved
}

/**
 * Solitaire for the games' worker, over the rules of `binding`, the games'
 * loaded WebAssembly binding. `drawSeed` gives the seed of each search, a whole
 * number under 2^32.
 */
export function solitaireGame(binding, drawSeed) {
  const AttemptKind = binding.solitaireAttemptKindNames()
  const OutcomeKind = binding.solitaireOutcomeKindNames()
  const Phase = binding.solitairePhaseNames()
  const attemptCountMax = binding.solitaireAttemptCountMax()
  const tickMsMax = binding.solitaireTickMsMax()
  assertCondition(SECOND_MS <= tickMsMax, `solitaire session: a wake a second is within the most a clock moves: ${tickMsMax}`)

  function isHeldIn({held, phase}) {
    return held.kind === HeldKind.playing && binding.solitairePhase(held.game) === phase
  }

  function columnOf({faceDownCount, faceUpCards}) {
    return {faceDownCount, faceUpCards: Array.from(faceUpCards)}
  }

  function boardOf({held, reply}) {
    const {game, dealNumber} = held
    const phase = binding.solitairePhase(game)
    const piles = binding.solitairePiles(game)
    const liftableCards = binding.solitaireLiftableCards(game)
    const isChanged = game.moves.length > 0
    return {
      kind: SolitaireStateKind.board,
      dealNumber,
      phase,
      elapsedMs: game.elapsedMs,
      canUndo: isChanged && phase !== Phase.won,
      columns: Array.from(piles.columns, columnOf),
      waste: Array.from(piles.waste),
      stockCount: piles.stockCount,
      foundationCounts: Array.from(piles.foundationCounts),
      liftableCards: Array.from(liftableCards),
      reply
    }
  }

  function stateOf({session, reply}) {
    const {held, search} = session

    switch (search.kind) {
      case SearchKind.none:
        return boardOf({held, reply})
      case SearchKind.seeking:
      case SearchKind.proved:
        return {kind: SolitaireStateKind.dealing, reply}
      case SearchKind.paused:
        return {kind: SolitaireStateKind.dealPaused, reply}
      case SearchKind.exhausted:
        return {kind: SolitaireStateKind.unavailable, reply}
      default:
        return unreachable(search.kind, "solitaire session: a search of unknown kind")
    }
  }

  // A game leaves the binding as typed arrays, and is stored as text.
  function recordOf({game, dealNumber, revision}) {
    return {
      version: RECORD_VERSION,
      dealNumber,
      deal: textOfCards(game.deal),
      moves: textOfMoves(game.moves),
      revision,
      elapsedMs: game.elapsedMs,
      isWon: binding.solitairePhase(game) === Phase.won
    }
  }

  function wakeOf({session, nowMs}) {
    const {held, search} = session

    if (isSearching(search)) {
      return {kind: WakeKind.due, atMs: nowMs}
    }

    if (!isHeldIn({held, phase: Phase.running})) {
      return NO_WAKE
    }

    // The next whole second of the time played, reckoned from the last time the
    // clock moved, so a call that moves no clock leaves the wake where it was.
    const {elapsedMs, tickedAtMs} = held.game
    return {kind: WakeKind.due, atMs: tickedAtMs + SECOND_MS - elapsedMs % SECOND_MS}
  }

  function silent({session, nowMs}) {
    return {session, answers: [], wake: wakeOf({session, nowMs})}
  }

  function drawn({session, reply = NO_REPLY, nowMs}) {
    const state = stateOf({session, reply})
    return {session, answers: [{kind: AnswerKind.state, state}], wake: wakeOf({session, nowMs})}
  }

  // What storage held and the rules refused goes with each value until it is
  // read again, since a value sent can still fail to be stored.
  function drawnAndStored({session, reply = NO_REPLY, nowMs}) {
    const {held, refused} = session
    const step = drawn({session, reply, nowMs})
    const value = {record: recordOf(held), refused}
    return {...step, answers: [...step.answers, {kind: AnswerKind.store, value}]}
  }

  // The game that `stored` holds, its clock stopped, where the rules read one
  // and bear out whether it is won.
  function readGame(stored) {
    if (stored.kind === StoredGameKind.none) {
      return {kind: ReadKind.none}
    }

    assertCondition(stored.kind === StoredGameKind.found, `solitaire session: a stored value of unknown kind: ${String(stored.kind)}`)
    const {deal, moves, dealNumber, revision, elapsedMs, isWon} = stored.record
    const outcome = binding.solitaireReadStored({deal: cardsOf(deal), moves: movesOf(moves), elapsedMs})

    if (outcome.kind === OutcomeKind.refused) {
      return {kind: ReadKind.refused}
    }

    const {game} = outcome
    const isWonByMoves = binding.solitairePhase(game) === Phase.won

    if (isWon !== isWonByMoves) {
      return {kind: ReadKind.refused}
    }

    return {kind: ReadKind.found, held: {kind: HeldKind.playing, game, dealNumber, revision}}
  }

  function isAheadOfHeld({record, held}) {
    if (held.kind === HeldKind.none) {
      return true
    }

    return isRecordAhead({record, other: recordOf(held)})
  }

  // The session with the game of `stored` in place of its own where that is
  // ahead. The clock goes on over a game taken as it did over the one held. A
  // search goes on where the rider asked for the deal, and ends where it was
  // only for want of a game.
  function caughtUp({session, stored, nowMs}) {
    const read = readGame(stored)

    if (read.kind === ReadKind.refused) {
      return {...session, refused: stored}
    }

    const cleared = {...session, refused: NO_STORED_GAME}
    const isTaken = read.kind === ReadKind.found && isAheadOfHeld({record: stored.record, held: session.held})

    if (!isTaken) {
      return cleared
    }

    const taken = withGame({session: cleared, held: read.held})

    if (!isHeldIn({held: session.held, phase: Phase.running})) {
      return taken
    }

    const {session: resumed} = ruled({session: taken, rule: resuming(nowMs)})
    return resumed
  }

  function withGame({session, held}) {
    if (session.isDealAsked) {
      return {...session, held}
    }

    return {...session, held, search: NO_SEARCH}
  }

  // The session with a search under way where a deal is still to be found.
  function withDealSought(session) {
    const isSought = session.isDealAsked || session.held.kind === HeldKind.none
    const isStarted = isSought && !isSearching(session.search)

    if (!isStarted) {
      return session
    }

    return {...session, search: {kind: SearchKind.seeking, seed: drawSeed(), attemptCount: 0}}
  }

  function pausing(nowMs) {
    return (game) => binding.solitairePause(game, nowMs)
  }

  function resuming(nowMs) {
    return (game) => binding.solitaireResume(game, nowMs)
  }

  // The session after `rule` on its game, and the rule's outcome. A session
  // that draws no board has no game to rule on.
  function ruled({session, rule}) {
    if (session.search.kind !== SearchKind.none) {
      return {session, outcome: {kind: OutcomeKind.refused, reason: SolitaireRefusal.noBoard}}
    }

    const outcome = rule(session.held.game)

    if (outcome.kind === OutcomeKind.refused) {
      return {session, outcome}
    }

    return {session: {...session, held: {...session.held, game: outcome.game}}, outcome}
  }

  // The answer to an action that brought what storage holds. A game held is
  // stored at once over a record that the rules refuse.
  function answered({session, nowMs}) {
    const isStoredOver = session.held.kind === HeldKind.playing && session.refused.kind === StoredGameKind.found

    if (isStoredOver) {
      return drawnAndStored({session, nowMs})
    }

    return drawn({session, nowMs})
  }

  function start({options, nowMs}) {
    return reopen({session: NEW_SESSION, action: options, nowMs})
  }

  function reopen({session, action, nowMs}) {
    const current = caughtUp({session, stored: action.stored, nowMs})
    return answered({session: withDealSought(current), nowMs})
  }

  function resume({session, action, nowMs}) {
    const current = caughtUp({session, stored: action.stored, nowMs})
    const {session: next} = ruled({session: withDealSought(current), rule: resuming(nowMs)})
    return answered({session: next, nowMs})
  }

  function catchUp({session, action, nowMs}) {
    const next = caughtUp({session, stored: action.stored, nowMs})
    return answered({session: next, nowMs})
  }

  function newDeal({session, action, nowMs}) {
    const current = caughtUp({session, stored: action.stored, nowMs})
    const {session: stopped, outcome} = ruled({session: current, rule: pausing(nowMs)})
    const next = withDealSought({...stopped, isDealAsked: true})

    if (outcome.kind === OutcomeKind.accepted) {
      return drawnAndStored({session: next, nowMs})
    }

    return answered({session: next, nowMs})
  }

  function pause({session, nowMs}) {
    if (isSearching(session.search)) {
      return drawn({session: {...session, search: {kind: SearchKind.paused}}, nowMs})
    }

    const {session: next, outcome} = ruled({session, rule: pausing(nowMs)})

    if (outcome.kind === OutcomeKind.accepted) {
      return drawnAndStored({session: next, nowMs})
    }

    return drawn({session: next, nowMs})
  }

  function change({session, number, rule, nowMs}) {
    assertCondition(Number.isSafeInteger(number), `solitaire session: a move has a whole number: ${String(number)}`)
    const {session: ruledSession, outcome} = ruled({session, rule})

    if (outcome.kind === OutcomeKind.refused) {
      const {reason} = outcome
      return drawn({session, reply: {kind: SolitaireReplyKind.refused, number, reason}, nowMs})
    }

    const {held} = ruledSession
    const next = {...ruledSession, held: {...held, revision: held.revision + 1}}
    return drawnAndStored({session: next, reply: {kind: SolitaireReplyKind.accepted, number}, nowMs})
  }

  function act({session, action, nowMs}) {
    const {move, number} = action

    switch (action.kind) {
      case SolitaireActionKind.play:
        return change({session, number, rule: (game) => binding.solitairePlay(game, {move, nowMs}), nowMs})
      case SolitaireActionKind.undo:
        return change({session, number, rule: (game) => binding.solitaireUndo(game, nowMs), nowMs})
      case SolitaireActionKind.newDeal:
        return newDeal({session, action, nowMs})
      case SolitaireActionKind.pause:
        return pause({session, nowMs})
      case SolitaireActionKind.resume:
        return resume({session, action, nowMs})
      case SolitaireActionKind.reopen:
        return reopen({session, action, nowMs})
      case SolitaireActionKind.catchUp:
        return catchUp({session, action, nowMs})
      default:
        return unreachable(action.kind, "solitaire session: an action of unknown kind")
    }
  }

  function attempted({session, nowMs}) {
    const {seed, attemptCount} = session.search
    const attempt = binding.solitaireAttemptDeal(seed)

    if (attempt.kind === AttemptKind.proved) {
      return silent({session: {...session, search: {kind: SearchKind.proved, deal: attempt.deal}}, nowMs})
    }

    const attemptCountNow = attemptCount + 1

    if (attemptCountNow < attemptCountMax) {
      return silent({session: {...session, search: {kind: SearchKind.seeking, seed: attempt.nextSeed, attemptCount: attemptCountNow}}, nowMs})
    }

    return drawn({session: {...session, search: {kind: SearchKind.exhausted}}, nowMs})
  }

  // A deal's number is one more than that of the game held, which is the
  // latest of the session's and of every one read from storage.
  function dealNumberAfter(held) {
    if (held.kind === HeldKind.none) {
      return FIRST_DEAL_NUMBER
    }

    return held.dealNumber + 1
  }

  function dealt({session, nowMs}) {
    const game = binding.solitaireNewGame(session.search.deal)
    const held = {kind: HeldKind.playing, game, dealNumber: dealNumberAfter(session.held), revision: 0}
    return drawnAndStored({session: {...session, held, search: NO_SEARCH, isDealAsked: false}, nowMs})
  }

  function ticked({session, nowMs}) {
    const {session: next, outcome} = ruled({session, rule: (game) => binding.solitaireTick(game, nowMs)})
    assertCondition(outcome.kind === OutcomeKind.accepted, "solitaire session: a wake finds a search or a running clock")
    return drawn({session: next, nowMs})
  }

  function wake({session, nowMs}) {
    switch (session.search.kind) {
      case SearchKind.seeking:
        return attempted({session, nowMs})
      case SearchKind.proved:
        return dealt({session, nowMs})
      case SearchKind.none:
      case SearchKind.paused:
      case SearchKind.exhausted:
        return ticked({session, nowMs})
      default:
        return unreachable(session.search.kind, "solitaire session: a search of unknown kind")
    }
  }

  return Object.freeze({
    /** The first step of a session of `options`, `{stored}`: the game storage holds, or the search for a deal. */
    start,
    /** The step of what the rider did, an `action` of a `SolitaireActionKind`. */
    act,
    /** The step of a wake that is due: one attempt at a deal, the deal found, or a move of the clock. */
    wake
  })
}
