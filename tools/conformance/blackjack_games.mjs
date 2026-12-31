// The runs the Blackjack cases share: a fixture's hand as the binding takes it,
// the table a case expects, and runs played at random. A fixture writes a card as
// its rank and suit, and the cards of a hand in the order they are dealt, which
// `undrawn` continues to a whole shoe.

import {expect} from "vitest"
import {cardsOf, wordsOf} from "./solitaire_games.mjs"
import {blackjack} from "./webassembly_games.mjs"

const {Action, OutcomeKind, Phase, ResultKind} = blackjack

// A hand is a deal and at most 33 actions.
const HAND_STEP_COUNT_MAX = 34
const STEP_COUNT_MAX = blackjack.HAND_COUNT_MAX * HAND_STEP_COUNT_MAX

// A linear congruential generator, with the factors of Numerical Recipes, whose
// lowest bits repeat soonest.
const GENERATOR_FACTOR = 1_664_525
const GENERATOR_INCREMENT = 1_013_904_223
const LOW_BIT_COUNT = 8

/** The run of an accepted `outcome`. */
export function accepted(outcome) {
  expect(outcome.kind).toBe(OutcomeKind.accepted)
  return outcome.run
}

/** The reason of a refused `outcome`. */
export function refusalOf(outcome) {
  expect(outcome).toStrictEqual({kind: OutcomeKind.refused, reason: outcome.reason})
  return outcome.reason
}

/** `run` as text storage gives it back. */
export function stored(run) {
  const fields = plainRun(run)
  const text = JSON.stringify(fields)
  return JSON.parse(text)
}

function plainRun(run) {
  const {hand} = run

  if (hand === null) {
    return run
  }

  return {...run, hand: {bet: hand.bet, shoe: Array.from(hand.shoe), actions: Array.from(hand.actions)}}
}

/** The run a fixture's `written` hand comes to, or a new run where it names no cards. */
export function runOf({written, cases}) {
  if (written.cards === undefined) {
    return blackjack.newRun()
  }

  const {shoeCardCount, undrawn, actionCodes} = cases
  const cards = cardsOf(`${written.cards} ${undrawn}`)
  const actions = Uint8Array.from(wordsOf(written.actions), (name) => actionCodes[name])
  const hand = {bet: written.bet, shoe: cards.slice(0, shoeCardCount), actions}
  return {handNumber: written.hand, chipsBefore: written.chips, hand}
}

function actionOf(name) {
  return Action[name]
}

function expectedHand({cards, total, bet, result, net}) {
  const open = {cards: cardsOf(cards), total, bet, result: null}

  if (result === undefined) {
    return open
  }

  return {...open, result: {kind: ResultKind[result], netChips: net}}
}

/** The table a fixture's `written` one stands for. */
export function expectedTable(written) {
  const {phase, hand, chips, rider, inPlay = null, dealer, bets, actions} = written
  return {
    phase: Phase[phase],
    handNumber: hand,
    chips,
    riderHands: Array.from(rider, expectedHand),
    handInPlay: inPlay,
    dealer: {faceUpCards: cardsOf(dealer.cards), total: dealer.total, hasFaceDownCard: dealer.hidden},
    bets: Uint16Array.from(bets),
    actions: Array.from(wordsOf(actions), actionOf)
  }
}

/** A function that draws the next of the whole numbers that follow from `seed`. */
export function numbersFrom(seed) {
  let state = seed

  return function draw() {
    state = (Math.imul(state, GENERATOR_FACTOR) + GENERATOR_INCREMENT) >>> 0
    return state >>> LOW_BIT_COUNT
  }
}

function anyOf(items, draw) {
  const index = draw() % items.length
  return items[index]
}

/** Every step with a hand in play, each `{run, table}`, of `runCount` runs played at random to their ends. */
export function* stepsInPlay(runCount) {
  for (let seed = 0; seed < runCount; seed += 1) {
    for (const step of randomSteps(seed)) {
      if (step.table.phase === Phase.playing) {
        yield step
      }
    }
  }
}

function* randomSteps(seed) {
  const draw = numbersFrom(seed)
  let run = blackjack.newRun()
  let table = blackjack.table(run)

  for (let step = 0; step < STEP_COUNT_MAX; step += 1) {
    if (table.phase === Phase.over) {
      return
    }

    const outcome = randomStep({run, table, draw})
    run = accepted(outcome)
    table = blackjack.table(run)
    yield {run, table}
  }

  expect(table.phase, "a run ends").toBe(Phase.over)
}

function randomStep({run, table, draw}) {
  if (table.phase === Phase.betting) {
    const bet = anyOf(table.bets, draw)
    return blackjack.deal(run, {bet, seed: draw()})
  }

  const action = anyOf(table.actions, draw)
  return blackjack.play(run, action)
}

/** Every value in `value`, one line each with the names that lead to it, a frozen or hidden field included. */
export function writtenValue(value, path = "") {
  const isPart = value !== null && typeof value === "object"

  if (!isPart) {
    return `${path} ${typeof value} ${value}\n`
  }

  const names = Object.getOwnPropertyNames(value)
  const lines = Array.from(names, (name) => writtenValue(value[name], `${path}.${name}`))
  return lines.join("")
}
