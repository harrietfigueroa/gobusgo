// The words of Blackjack's view, from the tables the games' worker sent.
// Everything here is pure. Nothing here judges a hand: its total, its result, and
// whose turn it is are read from the table, and what one action did from the
// tables before and after it. Whether an ace counts 11 is the one thing told from
// the cards, since a table holds the total alone.

import {assertCondition, unreachable} from "#core/assert.js"
import {BLACKJACK_HAND_COUNT_MAX, BlackjackMove, BlackjackRefusal, BlackjackResultKind, BlackjackStateKind} from "./games_messages.js"
import {cardName, suitAndRankOf} from "./playing_card.js"

/** The text that says nothing. */
export const NO_TEXT = ""

/** The button that deals the next hand. */
export const DEAL_TEXT = "Deal"

/** The name of the dealer's card that is not turned up. */
export const FACE_DOWN_CARD_TEXT = "Face-down card"

/** What is announced as a new run is asked for in a run that is not over. */
export const QUESTION_TEXT = "End this run? Press again to start a new one."

/** The line that stands while storage refuses the run. */
export const UNSAVED_TEXT = "This run can't be saved. A reload ends it."

/** The line that stands on a table taken from another window. */
export const TAKEN_TEXT = "This table comes from another window."

const NEW_RUN_TEXT = "New run"
const TOTAL_MAX = 21
const TEN_VALUE = 10
const ACE_RANK = 0
const NATURAL_CARD_COUNT = 2
const ONE_CARD = 1
const ONE_CHIP = 1

const moveTexts = new Map([
  [BlackjackMove.hit, "Hit"],
  [BlackjackMove.stand, "Stand"],
  [BlackjackMove.double, "Double"],
  [BlackjackMove.split, "Split"]
])

const refusalTexts = new Map([
  [BlackjackRefusal.betting, "No hand is in play. Deal the next one."],
  [BlackjackRefusal.playing, "A hand is still in play."],
  [BlackjackRefusal.over, "The run is over."],
  [BlackjackRefusal.notCovered, "Your chips do not cover that."],
  [BlackjackRefusal.notFirstCards, "Only the first two cards of a hand can be doubled or split."],
  [BlackjackRefusal.notPair, "Only two cards of equal value can be split."],
  [BlackjackRefusal.alreadySplit, "A hand can be split only once."]
])

function isSaid(text) {
  return text !== NO_TEXT
}

/** `texts` said together, without those that say nothing. */
export function joinedText(texts) {
  const said = texts.filter(isSaid)
  return said.join(" ")
}

/** `count` chips, in words. */
export function chipsText(count) {
  if (count === ONE_CHIP) {
    return "1 chip"
  }

  return `${count} chips`
}

/** Which hand of its run `table` shows. */
export function handCountText({handNumber}) {
  return `Hand ${handNumber} of ${BLACKJACK_HAND_COUNT_MAX}`
}

/** The button of a bet, and what a hand has at stake. */
export function betText(bet) {
  return `Bet ${bet}`
}

/** The button of `move`, a `BlackjackMove`. */
export function moveText(move) {
  const text = moveTexts.get(move)
  assertCondition(text !== undefined, `blackjack view: a button for the move ${String(move)}`)
  return text
}

/** The button that begins a new run, which asks once more in a run that is not over. */
export function newRunText({isRunQuestioned}) {
  if (isRunQuestioned) {
    return "End this run?"
  }

  return NEW_RUN_TEXT
}

/** Why a deal or a move was refused, for a `reason` of `BlackjackRefusal`. */
export function refusalText(reason) {
  const text = refusalTexts.get(reason)
  assertCondition(text !== undefined, `blackjack view: a refusal for the reason ${String(reason)}`)
  return text
}

function isDealt({riderHands}) {
  return riderHands.length > 0
}

function isSplit({riderHands}) {
  return riderHands.length > 1
}

function handAt({table, index}) {
  const hand = table.riderHands[index]
  assertCondition(hand !== undefined, `blackjack view: the table has a hand at ${String(index)}`)
  return hand
}

// Whether an ace of `cards` counts 11, which makes their total more than it is
// with each ace as 1. A hand at 21 takes no more cards, so it is not told as soft.
function isSoft({cards, total}) {
  let hardTotal = 0

  for (const card of cards) {
    const {rank} = suitAndRankOf(card)
    hardTotal += Math.min(rank + 1, TEN_VALUE)
  }

  return total > hardTotal && total < TOTAL_MAX
}

function totalText({cards, total}) {
  if (isSoft({cards, total})) {
    return `soft ${total}`
  }

  if (total > TOTAL_MAX) {
    return `${total}, bust`
  }

  return String(total)
}

function isTwentyOneInTwo({cards, total}) {
  return cards.length === NATURAL_CARD_COUNT && total === TOTAL_MAX
}

function isDealerNatural({dealer}) {
  return isTwentyOneInTwo({cards: dealer.faceUpCards, total: dealer.total})
}

// 21 in the first two cards of a split hand is no natural.
function isRiderNatural(table) {
  return !isSplit(table) && isTwentyOneInTwo(table.riderHands[0])
}

function titledTotal({cards, total, isNatural}) {
  if (isNatural) {
    return `${total}, blackjack`
  }

  return totalText({cards, total})
}

function spokenTotal({cards, total, isNatural}) {
  if (isNatural) {
    return "blackjack"
  }

  if (isSoft({cards, total})) {
    return totalText({cards, total})
  }

  return `total ${totalText({cards, total})}`
}

function handNumberText(index) {
  return `Hand ${index + 1}`
}

function riderTotal({table, index}) {
  const {cards, total} = handAt({table, index})
  return {cards, total, isNatural: isRiderNatural(table)}
}

function dealerTotal(table) {
  const {faceUpCards: cards, total} = table.dealer
  return {cards, total, isNatural: isDealerNatural(table)}
}

/** The dealer's hand of `table`, as it is titled and named. */
export function dealerTitle(table) {
  const {faceUpCards, total, hasFaceDownCard} = table.dealer

  if (faceUpCards.length === 0) {
    return "Dealer"
  }

  if (!hasFaceDownCard) {
    return `Dealer ${titledTotal(dealerTotal(table))}`
  }

  const {rank} = suitAndRankOf(faceUpCards[0])

  if (rank === ACE_RANK) {
    return "Dealer shows an ace"
  }

  return `Dealer shows ${total}`
}

/** The rider's hand at `index`, as it is titled. */
export function handTitle({table, index}) {
  const total = titledTotal(riderTotal({table, index}))

  if (isSplit(table)) {
    return `${handNumberText(index)}: ${total}`
  }

  return `You ${total}`
}

// What came of a hand, as a list of one, or of none while it is open.
function resultNotes({result}) {
  if (result === null) {
    return []
  }

  const {netChips} = result

  if (netChips > 0) {
    return [`won ${netChips}`]
  }

  if (netChips < 0) {
    return [`lost ${-netChips}`]
  }

  return ["push"]
}

/** What the rider's hand at `index` has at stake, and what came of it. */
export function handNote({table, index}) {
  const hand = handAt({table, index})
  return [betText(hand.bet), ...resultNotes(hand)].join(", ")
}

// Whose turn it is, of a hand with no result, as a list of one, or of none. A hand
// before the one in play stands, and so does one at 21.
function turnNotes({table, index}) {
  const {result, total} = handAt({table, index})

  if (result !== null) {
    return []
  }

  if (index === table.handInPlay) {
    return ["playing"]
  }

  const isStanding = index < table.handInPlay || total === TOTAL_MAX

  if (isStanding) {
    return ["standing"]
  }

  return ["waiting"]
}

/** The name of the group of cards that is the rider's hand at `index`. */
export function handName({table, index}) {
  const hand = handAt({table, index})
  const total = titledTotal(riderTotal({table, index}))
  let name = "Your hand"

  if (isSplit(table)) {
    name = handNumberText(index)
  }

  return [name, ...turnNotes({table, index}), total, `bet ${hand.bet}`, ...resultNotes(hand)].join(", ")
}

function cardsText(cards) {
  const names = Array.from(cards, cardName)

  if (names.length <= NATURAL_CARD_COUNT) {
    return names.join(" and ")
  }

  const lastIndex = names.length - 1
  const last = names[lastIndex]
  const others = names.slice(0, lastIndex)
  return `${others.join(", ")}, and ${last}`
}

function handCardsText({table, index}) {
  const {cards} = handAt({table, index})
  const total = spokenTotal(riderTotal({table, index}))

  if (isSplit(table)) {
    return `${handNumberText(index)} has ${cardsText(cards)}, ${total}.`
  }

  return `You have ${cardsText(cards)}, ${total}.`
}

function riderCardsText(table) {
  const texts = []

  for (const index of table.riderHands.keys()) {
    texts.push(handCardsText({table, index}))
  }

  return joinedText(texts)
}

function dealerCardsText(table) {
  const {faceUpCards, hasFaceDownCard} = table.dealer

  if (hasFaceDownCard) {
    return `Dealer shows ${cardsText(faceUpCards)}.`
  }

  return `Dealer has ${cardsText(faceUpCards)}, ${spokenTotal(dealerTotal(table))}.`
}

function inPlayText(table) {
  if (!isSplit(table)) {
    return NO_TEXT
  }

  const total = spokenTotal(riderTotal({table, index: table.handInPlay}))
  return `Playing hand ${table.handInPlay + 1}, ${total}.`
}

function netChipsOf({riderHands}) {
  let netChips = 0

  for (const {result} of riderHands) {
    netChips += result.netChips
  }

  return netChips
}

function handResultText({index, netChips}) {
  const name = handNumberText(index)

  if (netChips > 0) {
    return `${name} wins ${chipsText(netChips)}.`
  }

  if (netChips < 0) {
    return `${name} loses ${chipsText(-netChips)}.`
  }

  return `${name} is a push.`
}

function handResultsText({riderHands}) {
  const texts = []

  for (const [index, {result}] of riderHands.entries()) {
    texts.push(handResultText({index, netChips: result.netChips}))
  }

  return joinedText(texts)
}

function splitResultText(table) {
  const netChips = netChipsOf(table)

  if (netChips > 0) {
    return `${handResultsText(table)} You win ${chipsText(netChips)} in all.`
  }

  if (netChips < 0) {
    return `${handResultsText(table)} You lose ${chipsText(-netChips)} in all.`
  }

  return `${handResultsText(table)} You come out even.`
}

function resultText(table) {
  if (isSplit(table)) {
    return splitResultText(table)
  }

  const netChips = netChipsOf(table)

  if (netChips > 0) {
    return `You win ${chipsText(netChips)}.`
  }

  if (netChips < 0) {
    return `You lose ${chipsText(-netChips)}.`
  }

  return "Push. Your bet comes back."
}

function runEndText({kind, handNumber, chips}) {
  if (kind === BlackjackStateKind.over) {
    return `The run is over after hand ${handNumber}, with ${chipsText(chips)}.`
  }

  return NO_TEXT
}

function chipsLeftText(table) {
  if (table.kind === BlackjackStateKind.over) {
    return runEndText(table)
  }

  return `You have ${chipsText(table.chips)}.`
}

// What a table says past the rider's cards: the dealer's, and then the hand in
// play or the result.
function dealerAndTurnText(table) {
  if (table.handInPlay === null) {
    return joinedText([dealerCardsText(table), resultText(table), chipsLeftText(table)])
  }

  return joinedText([dealerCardsText(table), inPlayText(table)])
}

function placeBetText({chips}) {
  return `You have ${chipsText(chips)}. Place your bet.`
}

/** The whole of `table`, for a rider who has heard none of it. */
export function tableText(table) {
  if (!isDealt(table)) {
    return `${handCountText(table)}. ${placeBetText(table)}`
  }

  return joinedText([`${handCountText(table)}.`, riderCardsText(table), dealerAndTurnText(table)])
}

/** The whole of a table that another window played. */
export function takenText(table) {
  return joinedText([TAKEN_TEXT, tableText(table)])
}

// Who acts, with the verbs that go with it: the rider, or a split hand by its
// number.
function doing({table, index}) {
  if (isSplit(table)) {
    return {name: handNumberText(index), draws: "draws", stands: "stands", doubles: "doubles"}
  }

  return {name: "You", draws: "draw", stands: "stand", doubles: "double"}
}

// What the hand that was in play at `index` did, told from its cards and its bet.
function actedText({before, after, index}) {
  const {cards: cardsBefore, bet: betBefore} = handAt({table: before, index})
  const {cards, total, bet} = handAt({table: after, index})
  const {name, draws, stands, doubles} = doing({table: after, index})
  const drawn = cards.slice(cardsBefore.length)

  if (drawn.length === 0) {
    return `${name} ${stands} at ${totalText({cards, total})}.`
  }

  assertCondition(drawn.length === ONE_CARD, `blackjack view: an action draws ${drawn.length} cards for one hand`)
  const drawnText = `${draws} ${cardsText(drawn)}, ${spokenTotal({cards, total, isNatural: false})}.`

  if (bet > betBefore) {
    return `${name} ${doubles} to ${chipsText(bet)} and ${drawnText}`
  }

  return `${name} ${drawnText}`
}

function playedText({before, after}) {
  const index = before.handInPlay
  const isSplitNow = isSplit(after) && !isSplit(before)
  let text = joinedText(["You split.", riderCardsText(after)])

  if (!isSplitNow) {
    text = actedText({before, after, index})
  }

  if (after.handInPlay === null) {
    return joinedText([text, dealerAndTurnText(after)])
  }

  const isTurnNews = isSplitNow || after.handInPlay !== index

  if (isTurnNews) {
    return joinedText([text, inPlayText(after)])
  }

  return text
}

/**
 * What is said of the table `after`, which one action of the rider's made of the
 * table `before`: a new run, a deal, or the card drawn, and at the end of a hand
 * the dealer's cards and the result.
 */
export function changeText({before, after}) {
  if (!isDealt(after)) {
    return `${NEW_RUN_TEXT}. ${placeBetText(after)}`
  }

  const isPlayed = before.handInPlay !== null && before.handNumber === after.handNumber

  if (isPlayed) {
    return playedText({before, after})
  }

  return tableText(after)
}

// Why a hand that is not split ended as it did, where the totals leave it open.
function endingText(table) {
  const [{result}] = table.riderHands

  switch (result.kind) {
    case BlackjackResultKind.blackjack:
      return "Blackjack pays 3 to 2."
    case BlackjackResultKind.pushed:
      return "Your bet comes back."
    case BlackjackResultKind.bust:
      return "Your hand is bust."
    case BlackjackResultKind.won:
      if (table.dealer.total > TOTAL_MAX) {
        return "The dealer is bust."
      }

      return NO_TEXT
    case BlackjackResultKind.lost:
      if (isDealerNatural(table)) {
        return "The dealer has blackjack."
      }

      return NO_TEXT
    default:
      return unreachable(result.kind, "blackjack view: a result of unknown kind")
  }
}

function isPush({result}) {
  return result.kind === BlackjackResultKind.pushed
}

function resultHeadline(table) {
  const netChips = netChipsOf(table)

  if (netChips > 0) {
    return `You win ${netChips}`
  }

  if (netChips < 0) {
    return `You lose ${-netChips}`
  }

  if (table.riderHands.every(isPush)) {
    return "Push"
  }

  return "You come out even"
}

function turnMessage(table) {
  const {bet} = handAt({table, index: table.handInPlay})

  if (isSplit(table)) {
    return {headline: `Playing hand ${table.handInPlay + 1}`, detail: betText(bet)}
  }

  return {headline: "Your turn", detail: betText(bet)}
}

/** The message of `table` between the dealer's cards and the rider's: its `headline`, and its `detail`, which can be `NO_TEXT`. */
export function messageOf(table) {
  if (!isDealt(table)) {
    return {headline: "Place your bet", detail: "Dealer stands on 17. Blackjack pays 3 to 2."}
  }

  if (table.handInPlay !== null) {
    return turnMessage(table)
  }

  const headline = resultHeadline(table)

  if (isSplit(table)) {
    return {headline, detail: joinedText([handResultsText(table), runEndText(table)])}
  }

  return {headline, detail: joinedText([endingText(table), runEndText(table)])}
}
