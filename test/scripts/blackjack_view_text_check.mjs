// Checks the words of Blackjack's view: the name of each hand, total, bet, and
// result, the message between the hands, and what a screen reader is told of the
// difference between two tables. The tables are written out by hand. Run it with
// `node test/scripts/blackjack_view_text_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual, ok, strictEqual, throws} from "node:assert/strict"
import {
  NO_TEXT,
  betText,
  changeText,
  chipsText,
  dealerTitle,
  handCountText,
  handName,
  handNote,
  handTitle,
  joinedText,
  messageOf,
  moveText,
  newRunText,
  refusalText,
  tableText,
  takenText
} from "../../assets/js/blackjack_view_text.js"
import {AssertionError} from "../../assets/js/core/assert.js"
import {BlackjackMove, BlackjackRefusal, BlackjackResultKind, BlackjackStateKind} from "../../assets/js/games_messages.js"

const {betting, playing, over} = BlackjackStateKind
const {blackjack, won, pushed, lost, bust} = BlackjackResultKind
// Some cards by their numbers.
const Card = Object.freeze({
  aceOfSpades: 0,
  fiveOfSpades: 4,
  eightOfSpades: 7,
  kingOfSpades: 12,
  aceOfHearts: 13,
  threeOfHearts: 15,
  fourOfHearts: 16,
  sixOfHearts: 18,
  kingOfHearts: 25,
  sevenOfClubs: 32,
  eightOfClubs: 33,
  tenOfClubs: 35,
  kingOfClubs: 38,
  sixOfDiamonds: 44,
  nineOfDiamonds: 47
})
const {
  aceOfSpades,
  fiveOfSpades,
  eightOfSpades,
  kingOfSpades,
  aceOfHearts,
  threeOfHearts,
  fourOfHearts,
  sixOfHearts,
  kingOfHearts,
  sevenOfClubs,
  eightOfClubs,
  tenOfClubs,
  kingOfClubs,
  sixOfDiamonds,
  nineOfDiamonds
} = Card
const SHOWN_SEVEN = Object.freeze({faceUpCards: [sevenOfClubs], total: 7, hasFaceDownCard: true})
const NINETEEN = Object.freeze({faceUpCards: [kingOfClubs, nineOfDiamonds], total: 19, hasFaceDownCard: false})
const SIXTEEN = Object.freeze({faceUpCards: [sevenOfClubs, nineOfDiamonds], total: 16, hasFaceDownCard: false})
const NO_DEALER = Object.freeze({faceUpCards: [], total: 0, hasFaceDownCard: false})

const BET = 20
const HAND_NUMBER = 7
const CHIPS_LEFT = 80
const CHIPS_WON = 120
const MANY_CHIPS = 95

function handOf({cards, total, bet = BET, result = null}) {
  return {cards, total, bet, result}
}

const LOST_BET = Object.freeze({kind: lost, netChips: -BET})
const WON_BET = Object.freeze({kind: won, netChips: BET})
const PUSHED_BET = Object.freeze({kind: pushed, netChips: 0})

function tableOf({kind = playing, handNumber = HAND_NUMBER, chips = CHIPS_LEFT, handInPlay = 0, dealer = SHOWN_SEVEN, hands}) {
  return {kind, handNumber, chips, handBet: BET, riderHands: hands, handInPlay, dealer, bets: [], moves: []}
}

const UNDEALT = Object.freeze({...tableOf({kind: betting, handNumber: 1, chips: 100, handInPlay: null, dealer: NO_DEALER, hands: []}), handBet: null})
const FOURTEEN = Object.freeze(handOf({cards: [kingOfSpades, fourOfHearts], total: 14}))
const SOFT_SEVENTEEN = Object.freeze(handOf({cards: [aceOfSpades, sixOfHearts], total: 17}))
const DEALT = tableOf({hands: [FOURTEEN]})
const SPLIT_FIRST = Object.freeze(handOf({cards: [eightOfSpades, threeOfHearts], total: 11}))
const SPLIT_SECOND = Object.freeze(handOf({cards: [eightOfClubs, sixOfDiamonds], total: 14}))
const PAIR = tableOf({hands: [handOf({cards: [eightOfSpades, eightOfClubs], total: 16})]})
const SPLIT = tableOf({chips: 60, hands: [SPLIT_FIRST, SPLIT_SECOND]})
const SPLIT_SECOND_IN_PLAY = tableOf({chips: 60, handInPlay: 1, hands: [handOf({cards: [eightOfSpades, threeOfHearts, kingOfHearts], total: 21}), SPLIT_SECOND]})

function endedOf({kind = betting, handNumber, chips = CHIPS_WON, dealer = NINETEEN, hands}) {
  return tableOf({kind, handNumber, chips, handInPlay: null, dealer, hands})
}

const LOST = endedOf({chips: 80, hands: [{...FOURTEEN, result: LOST_BET}]})
const BUST = endedOf({
  chips: 80,
  dealer: SIXTEEN,
  hands: [handOf({cards: [kingOfSpades, fourOfHearts, kingOfClubs], total: 24, result: {kind: bust, netChips: -BET}})]
})
const PUSHED = endedOf({chips: 100, hands: [handOf({cards: [kingOfSpades, fourOfHearts, fiveOfSpades], total: 19, result: PUSHED_BET})]})
const WON_DOUBLED = endedOf({chips: 140, dealer: {...NINETEEN, faceUpCards: [sevenOfClubs, nineOfDiamonds, tenOfClubs], total: 26}, hands: [handOf({cards: [kingOfSpades, fourOfHearts, fiveOfSpades], total: 19, bet: 40, result: {kind: won, netChips: 40}})]})
const NATURAL = endedOf({chips: 130, dealer: SIXTEEN, hands: [handOf({cards: [aceOfSpades, kingOfHearts], total: 21, result: {kind: blackjack, netChips: 30}})]})
const TWO_NATURALS = endedOf({chips: 100, dealer: {...NINETEEN, faceUpCards: [aceOfHearts, kingOfClubs], total: 21}, hands: [handOf({cards: [aceOfSpades, kingOfHearts], total: 21, result: PUSHED_BET})]})
const DEALER_NATURAL = endedOf({chips: 80, dealer: {...NINETEEN, faceUpCards: [aceOfHearts, kingOfClubs], total: 21}, hands: [{...FOURTEEN, result: LOST_BET}]})

function splitEndedOf({first, second, ...rest}) {
  return endedOf({hands: [{...SPLIT_FIRST, result: first}, {...SPLIT_SECOND, result: second}], ...rest})
}

const SPLIT_EVEN = splitEndedOf({chips: 100, first: WON_BET, second: LOST_BET})
const SPLIT_WON = splitEndedOf({chips: 140, first: WON_BET, second: WON_BET})
const SPLIT_LOST = splitEndedOf({chips: 80, first: PUSHED_BET, second: LOST_BET})
const SPLIT_PUSHED = splitEndedOf({chips: 100, first: PUSHED_BET, second: PUSHED_BET})

// The short words of the header and the controls.
strictEqual(handCountText(DEALT), "Hand 7 of 20", "the header counts the hands")
strictEqual(chipsText(0), "0 chips", "no chips")
strictEqual(chipsText(1), "1 chip", "one chip is singular")
strictEqual(chipsText(MANY_CHIPS), "95 chips", "and more are not")
strictEqual(betText(BET), "Bet 20", "a bet's button")
const moveNames = [moveText(BlackjackMove.hit), moveText(BlackjackMove.stand), moveText(BlackjackMove.double), moveText(BlackjackMove.split)]
deepStrictEqual(moveNames, ["Hit", "Stand", "Double", "Split"], "each move's button")

function nameNoMove() {
  moveText("surrender")
}

function nameNoHand() {
  handName({table: DEALT, index: 1})
}

function giveNoReason() {
  refusalText("tired")
}

throws(nameNoMove, AssertionError, "a move there is not has no name")
strictEqual(newRunText({isRunQuestioned: false}), "New run", "the button that begins a run")
strictEqual(newRunText({isRunQuestioned: true}), "End this run?", "asks once more")
strictEqual(joinedText(["You draw.", NO_TEXT, "Push."]), "You draw. Push.", "texts said together leave out those that say nothing")
strictEqual(joinedText([NO_TEXT, NO_TEXT]), NO_TEXT, "and nothing joined to nothing is nothing")

// Each hand, as it is titled, as its bet is noted, and as a screen reader names it.
{
  const cases = [
    {name: "one hand in play", table: DEALT, index: 0, title: "You 14", note: "Bet 20", spoken: "Your hand, playing, 14, bet 20"},
    {name: "a soft total", table: tableOf({hands: [SOFT_SEVENTEEN]}), index: 0, title: "You soft 17", note: "Bet 20", spoken: "Your hand, playing, soft 17, bet 20"},
    {name: "a hand lost", table: LOST, index: 0, title: "You 14", note: "Bet 20, lost 20", spoken: "Your hand, 14, bet 20, lost 20"},
    {name: "a hand bust", table: BUST, index: 0, title: "You 24, bust", note: "Bet 20, lost 20", spoken: "Your hand, 24, bust, bet 20, lost 20"},
    {name: "a push", table: PUSHED, index: 0, title: "You 19", note: "Bet 20, push", spoken: "Your hand, 19, bet 20, push"},
    {name: "a double won", table: WON_DOUBLED, index: 0, title: "You 19", note: "Bet 40, won 40", spoken: "Your hand, 19, bet 40, won 40"},
    {name: "a natural", table: NATURAL, index: 0, title: "You 21, blackjack", note: "Bet 20, won 30", spoken: "Your hand, 21, blackjack, bet 20, won 30"},
    {name: "a split hand in play", table: SPLIT, index: 0, title: "Hand 1: 11", note: "Bet 20", spoken: "Hand 1, playing, 11, bet 20"},
    {name: "one that waits", table: SPLIT, index: 1, title: "Hand 2: 14", note: "Bet 20", spoken: "Hand 2, waiting, 14, bet 20"},
    {name: "one that stands", table: SPLIT_SECOND_IN_PLAY, index: 0, title: "Hand 1: 21", note: "Bet 20", spoken: "Hand 1, standing, 21, bet 20"},
    {name: "the second in play", table: SPLIT_SECOND_IN_PLAY, index: 1, title: "Hand 2: 14", note: "Bet 20", spoken: "Hand 2, playing, 14, bet 20"},
    {name: "a split hand's result", table: SPLIT_EVEN, index: 1, title: "Hand 2: 14", note: "Bet 20, lost 20", spoken: "Hand 2, 14, bet 20, lost 20"}
  ]

  for (const {name, table, index, title, note, spoken} of cases) {
    strictEqual(handTitle({table, index}), title, `the title of ${name}`)
    strictEqual(handNote({table, index}), note, `the note of ${name}`)
    strictEqual(handName({table, index}), spoken, `the name of ${name}`)
  }

  const waiting21 = tableOf({chips: 60, hands: [SPLIT_FIRST, handOf({cards: [aceOfSpades, kingOfHearts], total: 21})]})
  strictEqual(handName({table: waiting21, index: 1}), "Hand 2, standing, 21, bet 20", "21 on a split hand stands by itself, and is no blackjack")
  const first21 = tableOf({chips: 60, handInPlay: 1, hands: [handOf({cards: [aceOfSpades, kingOfHearts], total: 21}), SPLIT_SECOND]})
  strictEqual(handTitle({table: first21, index: 0}), "Hand 1: 21", "on the first one too")
  const firstBust = tableOf({chips: 60, handInPlay: 1, hands: [{...BUST.riderHands[0]}, SPLIT_SECOND]})
  strictEqual(handName({table: firstBust, index: 0}), "Hand 1, 24, bust, bet 20, lost 20", "a split hand that is bust as the other is played")
  throws(nameNoHand, AssertionError, "a hand there is not has no name")
}

// The dealer.
{
  const aceShown = tableOf({dealer: {faceUpCards: [aceOfHearts], total: 11, hasFaceDownCard: true}, hands: [FOURTEEN]})
  const softDealer = endedOf({dealer: {...NINETEEN, faceUpCards: [aceOfHearts, sixOfDiamonds], total: 17}, hands: LOST.riderHands})
  strictEqual(dealerTitle(UNDEALT), "Dealer", "before a deal")
  strictEqual(dealerTitle(DEALT), "Dealer shows 7", "with a card face down")
  strictEqual(dealerTitle(aceShown), "Dealer shows an ace", "an ace alone is no total")
  strictEqual(dealerTitle(LOST), "Dealer 19", "with every card turned up")
  strictEqual(dealerTitle(softDealer), "Dealer soft 17", "a soft total")
  strictEqual(dealerTitle(WON_DOUBLED), "Dealer 26, bust", "bust")
  strictEqual(dealerTitle(DEALER_NATURAL), "Dealer 21, blackjack", "and a natural")
}

// The message between the hands.
{
  const runEnd = endedOf({kind: over, handNumber: 20, chips: 385, hands: LOST.riderHands})
  const cases = [
    {name: "before the first deal", table: UNDEALT, headline: "Place your bet", detail: "Dealer stands on 17. Blackjack pays 3 to 2."},
    {name: "a hand in play", table: DEALT, headline: "Your turn", detail: "Bet 20"},
    {name: "a split hand in play", table: SPLIT_SECOND_IN_PLAY, headline: "Playing hand 2", detail: "Bet 20"},
    {name: "a loss", table: LOST, headline: "You lose 20", detail: NO_TEXT},
    {name: "a hand bust", table: BUST, headline: "You lose 20", detail: "Your hand is bust."},
    {name: "a push", table: PUSHED, headline: "Push", detail: "Your bet comes back."},
    {name: "a win over a bust dealer", table: WON_DOUBLED, headline: "You win 40", detail: "The dealer is bust."},
    {name: "a natural", table: NATURAL, headline: "You win 30", detail: "Blackjack pays 3 to 2."},
    {name: "two naturals", table: TWO_NATURALS, headline: "Push", detail: "Your bet comes back."},
    {name: "a dealer's natural", table: DEALER_NATURAL, headline: "You lose 20", detail: "The dealer has blackjack."},
    {name: "a split won", table: SPLIT_WON, headline: "You win 40", detail: "Hand 1 wins 20 chips. Hand 2 wins 20 chips."},
    {name: "a split that comes out even", table: SPLIT_EVEN, headline: "You come out even", detail: "Hand 1 wins 20 chips. Hand 2 loses 20 chips."},
    {name: "a split lost", table: SPLIT_LOST, headline: "You lose 20", detail: "Hand 1 is a push. Hand 2 loses 20 chips."},
    {name: "the end of a run", table: runEnd, headline: "You lose 20", detail: "The run is over after hand 20, with 385 chips."},
    {name: "an early end", table: {...BUST, kind: over, chips: 5}, headline: "You lose 20", detail: "Your hand is bust. The run is over after hand 7, with 5 chips."}
  ]

  for (const {name, table, headline, detail} of cases) {
    deepStrictEqual(messageOf(table), {headline, detail}, `the message of ${name}`)
  }
}

// What is said of each change, from the table before it.
{
  const cases = [
    {
      name: "a deal",
      before: UNDEALT,
      after: DEALT,
      text: "Hand 7 of 20. You have King of spades and 4 of hearts, total 14. Dealer shows 7 of clubs."
    },
    {
      name: "the deal after a hand",
      before: LOST,
      after: {...DEALT, handNumber: 8, riderHands: [SOFT_SEVENTEEN]},
      text: "Hand 8 of 20. You have Ace of spades and 6 of hearts, soft 17. Dealer shows 7 of clubs."
    },
    {
      name: "a natural",
      before: UNDEALT,
      after: NATURAL,
      text: "Hand 7 of 20. You have Ace of spades and King of hearts, blackjack. Dealer has 7 of clubs and 9 of diamonds, total 16. You win 30 chips. You have 130 chips."
    },
    {
      name: "two naturals",
      before: UNDEALT,
      after: TWO_NATURALS,
      text: "Hand 7 of 20. You have Ace of spades and King of hearts, blackjack. Dealer has Ace of hearts and King of clubs, blackjack. Push. Your bet comes back. You have 100 chips."
    },
    {
      name: "a hit",
      before: DEALT,
      after: tableOf({hands: [handOf({cards: [kingOfSpades, fourOfHearts, fiveOfSpades], total: 19})]}),
      text: "You draw 5 of spades, total 19."
    },
    {
      name: "a hit on a soft total",
      before: tableOf({hands: [SOFT_SEVENTEEN]}),
      after: tableOf({hands: [handOf({cards: [aceOfSpades, sixOfHearts, threeOfHearts], total: 20})]}),
      text: "You draw 3 of hearts, soft 20."
    },
    {
      name: "a hit that is bust",
      before: DEALT,
      after: BUST,
      text: "You draw King of clubs, total 24, bust. Dealer has 7 of clubs and 9 of diamonds, total 16. You lose 20 chips. You have 80 chips."
    },
    {
      name: "a stand",
      before: DEALT,
      after: LOST,
      text: "You stand at 14. Dealer has King of clubs and 9 of diamonds, total 19. You lose 20 chips. You have 80 chips."
    },
    {
      name: "a push after a hit",
      before: DEALT,
      after: PUSHED,
      text: "You draw 5 of spades, total 19. Dealer has King of clubs and 9 of diamonds, total 19. Push. Your bet comes back. You have 100 chips."
    },
    {
      name: "a double won",
      before: DEALT,
      after: WON_DOUBLED,
      text: "You double to 40 chips and draw 5 of spades, total 19. Dealer has 7 of clubs, 9 of diamonds, and 10 of clubs, total 26, bust. You win 40 chips. You have 140 chips."
    },
    {
      name: "a split",
      before: PAIR,
      after: SPLIT,
      text: "You split. Hand 1 has 8 of spades and 3 of hearts, total 11. Hand 2 has 8 of clubs and 6 of diamonds, total 14. Playing hand 1, total 11."
    },
    {
      name: "a split of aces, which ends the hand",
      before: PAIR,
      after: SPLIT_EVEN,
      text: "You split. Hand 1 has 8 of spades and 3 of hearts, total 11. Hand 2 has 8 of clubs and 6 of diamonds, total 14. Dealer has King of clubs and 9 of diamonds, total 19. Hand 1 wins 20 chips. Hand 2 loses 20 chips. You come out even. You have 100 chips."
    },
    {
      name: "a split hand that reaches 21 and gives way to the next",
      before: SPLIT,
      after: SPLIT_SECOND_IN_PLAY,
      text: "Hand 1 draws King of hearts, total 21. Playing hand 2, total 14."
    },
    {
      name: "a split hand that stands",
      before: SPLIT,
      after: {...SPLIT, handInPlay: 1},
      text: "Hand 1 stands at 11. Playing hand 2, total 14."
    },
    {
      name: "a split hand doubled",
      before: SPLIT,
      after: {...SPLIT_SECOND_IN_PLAY, riderHands: [{...SPLIT_SECOND_IN_PLAY.riderHands[0], bet: 40}, SPLIT_SECOND]},
      text: "Hand 1 doubles to 40 chips and draws King of hearts, total 21. Playing hand 2, total 14."
    },
    {
      name: "a split that ends",
      before: {...SPLIT, handInPlay: 1},
      after: SPLIT_WON,
      text: "Hand 2 stands at 14. Dealer has King of clubs and 9 of diamonds, total 19. Hand 1 wins 20 chips. Hand 2 wins 20 chips. You win 40 chips in all. You have 140 chips."
    },
    {
      name: "a split with a push and a loss",
      before: {...SPLIT, handInPlay: 1},
      after: SPLIT_LOST,
      text: "Hand 2 stands at 14. Dealer has King of clubs and 9 of diamonds, total 19. Hand 1 is a push. Hand 2 loses 20 chips. You lose 20 chips in all. You have 80 chips."
    },
    {
      name: "the last hand",
      before: {...DEALT, handNumber: 20},
      after: {...LOST, kind: over, handNumber: 20},
      text: "You stand at 14. Dealer has King of clubs and 9 of diamonds, total 19. You lose 20 chips. The run is over after hand 20, with 80 chips."
    },
    {name: "a new run", before: LOST, after: UNDEALT, text: "New run. You have 100 chips. Place your bet."}
  ]

  for (const {name, before, after, text} of cases) {
    strictEqual(changeText({before, after}), text, `what is said of ${name}`)
  }

  deepStrictEqual(messageOf(SPLIT_PUSHED).headline, "Push", "two pushes are a push")
}

// A whole table, as it is told where no table came before it or another window's
// is taken.
strictEqual(tableText(UNDEALT), "Hand 1 of 20. You have 100 chips. Place your bet.", "a run with no hand dealt")
strictEqual(tableText(SPLIT_SECOND_IN_PLAY), "Hand 7 of 20. Hand 1 has 8 of spades, 3 of hearts, and King of hearts, total 21. Hand 2 has 8 of clubs and 6 of diamonds, total 14. Dealer shows 7 of clubs. Playing hand 2, total 14.", "a split hand in play")
strictEqual(tableText(LOST), "Hand 7 of 20. You have King of spades and 4 of hearts, total 14. Dealer has King of clubs and 9 of diamonds, total 19. You lose 20 chips. You have 80 chips.", "a hand that is over")
strictEqual(takenText(DEALT), `This table comes from another window. ${tableText(DEALT)}`, "a table of another window says so")

// Every refusal has words of its own.
{
  const texts = new Set()

  for (const reason of Object.values(BlackjackRefusal)) {
    const text = refusalText(reason)
    ok(text.endsWith("."), `the refusal ${reason} is a sentence`)
    ok(!texts.has(text), `the refusal ${reason} has words of its own`)
    texts.add(text)
  }

  strictEqual(refusalText(BlackjackRefusal.notPair), "Only two cards of equal value can be split.", "a split of no pair")
  throws(giveNoReason, AssertionError, "an unknown reason has none")
}

console.log("blackjack view text: all cases pass")
