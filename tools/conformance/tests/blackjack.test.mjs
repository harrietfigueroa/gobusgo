// Checks the rules of Blackjack through the games' WebAssembly binding against
// the shared cases: each hand is read back from its cards and actions, and its
// whole table compared with the one the case gives. The shoes of fixed seeds, the
// actions and the stored runs refused, and the values JavaScript alone can hand
// over are checked the same way, and runs played at random check that no table
// tells of a card the rider has not seen.

import {describe, expect, test} from "vitest"
import {accepted, expectedTable, numbersFrom, refusalOf, runOf, stepsInPlay, stored, writtenValue} from "../blackjack_games.mjs"
import {fixtureJson, fixtureNumber} from "../fixtures.mjs"
import {cardsOf} from "../solitaire_games.mjs"
import {AssertionError, blackjack} from "../webassembly_games.mjs"

const cases = await fixtureJson("games/blackjack.json")
const {Action, OutcomeKind, Phase, PlayRefusal, ResultKind, StoredRefusal} = blackjack
const SEED_COUNT = 2 ** 32
const RANDOM_RUN_COUNT = 120
const RANDOM_RUNS_TIMEOUT_MS = 60_000
const CARD_COUNT = 52
const HIDDEN_CARD_INDEX = 3
// How many other hidden cards each table in play is compared with.
const OTHER_CARD_COUNT = 4

const newRun = blackjack.newRun()
const newTable = blackjack.table(newRun)
const open = runOf({written: cases.stored, cases})
const openStored = stored(open)
const openTable = blackjack.table(open)
const overWritten = handNamed("hand 20 ends the run")
const over = runOf({written: overWritten, cases})

function handNamed(name) {
  return cases.hands.find((hand) => hand.name === name)
}

function readRefusal(value) {
  const outcome = blackjack.readStored(value)
  return refusalOf(outcome)
}

// The names a fixture gives the fields of a stored run.
function edit(fields, {field, value, index, length}) {
  switch (field) {
    case "hand":
      return {...fields, handNumber: fixtureNumber(value)}
    case "chips":
      return {...fields, chipsBefore: fixtureNumber(value)}
    case "dealt":
      return {...fields, hand: null}
    case "bet":
      return withHand(fields, {bet: fixtureNumber(value)})
    default:
      return withHand(fields, {[field]: editedColumn(fields.hand[field], {value, index, length})})
  }
}

function withHand(fields, change) {
  return {...fields, hand: {...fields.hand, ...change}}
}

function editedColumn(column, {value, index, length}) {
  if (length === undefined) {
    return column.with(index, fixtureNumber(value))
  }

  const padded = [...column, ...new Array(length).fill(0)]
  return padded.slice(0, length)
}

function made(run, act) {
  if (typeof act === "string") {
    return blackjack.play(run, Action[act])
  }

  return blackjack.deal(run, {bet: act, seed: 0})
}

// How many cards of the shoe are dealt where `table` is in play, the hidden one
// included.
function drawnCount({riderHands, dealer}) {
  let count = dealer.faceUpCards.length + 1

  for (const {cards} of riderHands) {
    count += cards.length
  }

  return count
}

// Runs like `run` with a hidden card that `draw` picks and the cards not drawn in
// another order. A card that gives the dealer a natural, which ends the hand, is
// left out, and so is one the shoe holds too often.
function* withOtherUnseenCards({run, table, draw}) {
  const drawn = drawnCount(table)
  const undrawn = run.hand.shoe.slice(drawn)
  undrawn.reverse()

  for (let index = 0; index < OTHER_CARD_COUNT; index += 1) {
    const card = draw() % CARD_COUNT
    const shoe = run.hand.shoe.with(HIDDEN_CARD_INDEX, card)
    shoe.set(undrawn, drawn)
    const fields = stored(withHand(run, {shoe}))
    const read = blackjack.readStored(fields)

    if (read.kind === OutcomeKind.accepted) {
      const {phase} = blackjack.table(read.run)

      if (phase === Phase.playing) {
        yield read.run
      }
    }
  }
}

// All that the table and the refusals tell of `run`, as text.
function told(run) {
  const outcomes = [blackjack.table(run), blackjack.deal(run, {bet: 10, seed: 0})]

  for (const action of Object.keys(Action)) {
    const {kind, reason = null} = blackjack.play(run, action)
    outcomes.push({kind, reason})
  }

  return writtenValue(outcomes)
}

// The cards the table of a hand in play must show, from the shoe: the rider's,
// sorted, since a split deals them over two hands, and the dealer's one face up.
function cardsToShow({run, table}) {
  const {shoe} = run.hand
  const count = drawnCount(table)
  const [riderFirst, faceUp, riderSecond, , ...drawn] = shoe.slice(0, count)
  const rider = [riderFirst, riderSecond, ...drawn]
  return {rider: rider.toSorted(byNumber), faceUp: [faceUp], hasFaceDownCard: true}
}

function cardsShown({riderHands, dealer}) {
  const rider = []

  for (const {cards} of riderHands) {
    for (const card of cards) {
      rider.push(card)
    }
  }

  return {rider: rider.toSorted(byNumber), faceUp: Array.from(dealer.faceUpCards), hasFaceDownCard: dealer.hasFaceDownCard}
}

function byNumber(first, second) {
  return first - second
}

const namedLists = [
  {name: "actions", names: Action, expected: ["hit", "stand", "double", "split"]},
  {name: "outcomes", names: OutcomeKind, expected: ["accepted", "refused"]},
  {name: "phases", names: Phase, expected: ["betting", "playing", "over"]},
  {name: "results", names: ResultKind, expected: ["blackjack", "won", "pushed", "lost", "bust"]},
  {name: "refusals", names: PlayRefusal, expected: ["betting", "playing", "over", "notCovered", "notFirstCards", "notPair", "alreadySplit"]},
  {
    name: "stored refusals",
    names: StoredRefusal,
    expected: ["invalidShape", "outOfBounds", "handMissing", "impossibleChips", "notCovered", "repeatedCard", "tooManyActions", "illegalAction"]
  }
]

const endedTable = blackjack.table(over)
const frozenParts = [
  {name: "a new run", part: newRun},
  {name: "a run", part: accepted(blackjack.readStored(openStored))},
  {name: "a run's hand", part: accepted(blackjack.readStored(openStored)).hand},
  {name: "a table", part: openTable},
  {name: "a table's list of hands", part: openTable.riderHands},
  {name: "a table's hand", part: openTable.riderHands[0]},
  {name: "a hand's result", part: endedTable.riderHands[0].result},
  {name: "a table's dealer", part: openTable.dealer},
  {name: "a table's list of actions", part: openTable.actions}
]

// Values storage can hold that no run is stored as.
const storedValues = [
  {name: "null", value: null, reason: StoredRefusal.outOfBounds},
  {name: "nothing", value: undefined, reason: StoredRefusal.outOfBounds},
  {name: "text", value: "a run", reason: StoredRefusal.outOfBounds},
  {name: "a number", value: 1, reason: StoredRefusal.outOfBounds},
  {name: "a list", value: [], reason: StoredRefusal.outOfBounds},
  {name: "no field", value: {}, reason: StoredRefusal.outOfBounds},
  {name: "a hand number that is text", value: {...openStored, handNumber: "2"}, reason: StoredRefusal.outOfBounds},
  {name: "chips that are text", value: {...openStored, chipsBefore: "100"}, reason: StoredRefusal.outOfBounds},
  {name: "a first hand with no word of a hand", value: {handNumber: 1, chipsBefore: 100}, reason: StoredRefusal.outOfBounds},
  {name: "a hand that is text", value: {...openStored, hand: "a hand"}, reason: StoredRefusal.outOfBounds},
  {name: "a hand that is false", value: {handNumber: 1, chipsBefore: 100, hand: false}, reason: StoredRefusal.outOfBounds},
  {name: "a bet that is text", value: withHand(openStored, {bet: "10"}), reason: StoredRefusal.outOfBounds},
  {name: "no cards", value: withHand(openStored, {shoe: undefined}), reason: StoredRefusal.invalidShape},
  {name: "cards that are text", value: withHand(openStored, {shoe: "0".repeat(cases.shoeCardCount)}), reason: StoredRefusal.invalidShape},
  {name: "a card that is null", value: withHand(openStored, {shoe: openStored.hand.shoe.with(0, null)}), reason: StoredRefusal.outOfBounds},
  {name: "no actions", value: withHand(openStored, {actions: undefined}), reason: StoredRefusal.outOfBounds},
  {name: "actions that are text", value: withHand(openStored, {actions: "0"}), reason: StoredRefusal.outOfBounds},
  {name: "an action by its name", value: withHand(openStored, {actions: [Action.hit]}), reason: StoredRefusal.outOfBounds},
  {name: "a table", value: openTable, reason: StoredRefusal.outOfBounds}
]

function dealTo(run) {
  return blackjack.deal(run, {bet: 10, seed: 0})
}

function standOf(run) {
  return blackjack.play(run, Action.stand)
}

const runCalls = [
  {name: "table", call: blackjack.table},
  {name: "deal", call: dealTo},
  {name: "play", call: standOf}
]

// Runs no call returns.
const refusedRuns = [
  {name: "text", run: "a run", failure: "handNumber undefined is not a number"},
  {name: "a hand number that is text", run: {...open, handNumber: "2"}, failure: "handNumber 2 is not a number"},
  {name: "a hand number with a fraction", run: {...open, handNumber: 1.5}, failure: "binding: handNumber 1.5 is not a count"},
  {name: "chips that are no number", run: {...open, chipsBefore: Number.NaN}, failure: "binding: chipsBefore NaN is not a count"},
  {name: "chips no run holds", run: {...open, chipsBefore: 105}, failure: "blackjack: the record is no run's: impossibleChips"},
  {name: "a hand that is text", run: {...open, hand: "a hand"}, failure: "bet undefined is not a number"},
  {name: "no hand after the first", run: {...open, hand: null}, failure: "blackjack: the record is no run's: handMissing"},
  {name: "a bet that is not taken", run: withHand(open, {bet: 30}), failure: "blackjack: the record is no run's: outOfBounds"},
  {name: "a bet past every count", run: withHand(open, {bet: 65_546}), failure: "binding: bet 65546 is not a count"},
  {name: "a shoe as a plain list", run: withHand(open, {shoe: openStored.hand.shoe}), failure: "binding: the shoe's cards are an [object Array], not an [object Uint8Array]"},
  {name: "a shoe a card short", run: withHand(open, {shoe: open.hand.shoe.slice(1)}), failure: "blackjack: the record is no run's: invalidShape"},
  {name: "a shoe of one card over and over", run: withHand(open, {shoe: new Uint8Array(cases.shoeCardCount)}), failure: "blackjack: the record is no run's: repeatedCard"},
  {name: "actions as a plain list", run: withHand(open, {actions: [0]}), failure: "binding: the actions are an [object Array], not an [object Uint8Array]"},
  {name: "an action the rules refuse", run: withHand(open, {actions: Uint8Array.of(3)}), failure: "blackjack: the record is no run's: illegalAction"},
  {name: "more actions than a hand takes", run: withHand(open, {actions: new Uint8Array(cases.actionCountMax + 1)}), failure: "blackjack: the record is no run's: tooManyActions"}
]

const tables = [
  {name: "before the first deal", table: newTable},
  {name: "in play", table: openTable},
  {name: "at the end", table: endedTable}
]

// Every call that takes a run, given each table in its place.
function* callsOfTables() {
  for (const {name, call} of runCalls) {
    for (const {name: tableName, table} of tables) {
      yield {name: `a ${name} of the table ${tableName}`, call, table}
    }
  }
}

const tablesAsRuns = Array.from(callsOfTables())

const refusedWagers = [
  {name: "a bet that is text", wager: {bet: "10", seed: 0}, failure: "bet 10 is not a number"},
  {name: "no bet", wager: {seed: 0}, failure: "bet undefined is not a number"},
  {name: "a bet below 0", wager: {bet: -10, seed: 0}, failure: "binding: bet -10 is not a count"},
  {name: "a bet that wraps to 10", wager: {bet: 65_546, seed: 0}, failure: "binding: bet 65546 is not a count"},
  {name: "a seed that is text", wager: {bet: 10, seed: "1"}, failure: "seed 1 is not a number"},
  {name: "no seed", wager: {bet: 10}, failure: "seed undefined is not a number"},
  {name: "a seed that is no number", wager: {bet: 10, seed: Number.NaN}, failure: "binding: seed NaN is not a count"},
  {name: "a negative seed", wager: {bet: 10, seed: -1}, failure: "binding: seed -1 is not a count"},
  {name: "a seed with a fraction", wager: {bet: 10, seed: 0.5}, failure: "binding: seed 0.5 is not a count"},
  {name: "a seed past 32 bits", wager: {bet: 10, seed: SEED_COUNT}, failure: `binding: seed ${SEED_COUNT} is not a count`}
]

function tableOfNoHand() {
  return blackjack.table({handNumber: 1, chipsBefore: 100})
}

function dealOfNoWager() {
  return blackjack.deal(newRun)
}

const refusedActions = [
  {name: "an unknown action", action: "surrender", failure: "blackjack: an unknown action: surrender"},
  {name: "an action by its code", action: 0, failure: "blackjack: an unknown action: 0"},
  {name: "no action", action: undefined, failure: "blackjack: an unknown action: undefined"}
]

describe("blackjack", () => {
  test("the bets a hand takes, the lowest first", () => {
    expect(blackjack.BETS).toStrictEqual(Uint16Array.from(cases.bets))
  })

  test("how many hands a run has", () => {
    expect(blackjack.HAND_COUNT_MAX).toBe(cases.handCountMax)
  })

  test.for(namedLists)("the names of the $name", ({names, expected}) => {
    const entries = Object.entries(names)
    const selfEntries = Array.from(expected, (name) => [name, name])
    expect(entries).toStrictEqual(selfEntries)
  })

  test("a new run holds its chips and no hand", () => {
    expect(newRun).toStrictEqual({handNumber: 1, chipsBefore: cases.chipsFirst, hand: null})
  })

  test("the table of a new run", () => {
    expect(newTable).toStrictEqual(expectedTable(cases.newRun))
  })

  test.for(cases.hands)("$name", ({expected, ...written}) => {
    const run = runOf({written, cases})
    const table = blackjack.table(run)
    expect(table).toStrictEqual(expectedTable(expected))
  })

  test.for(cases.hands)("played action by action: $name", (written) => {
    const whole = runOf({written, cases})
    let run = withHand(whole, {actions: new Uint8Array(0)})

    for (const code of whole.hand.actions) {
      const action = Object.keys(Action)[code]
      run = accepted(blackjack.play(run, action))
    }

    expect(run).toStrictEqual(whole)
  })

  test.for(cases.hands)("stored and read back: $name", (written) => {
    const run = runOf({written, cases})
    const fields = stored(run)
    const read = blackjack.readStored(fields)
    expect(read).toStrictEqual({kind: OutcomeKind.accepted, run})
  })

  test("a new run is stored and read back", () => {
    const fields = stored(newRun)
    const read = blackjack.readStored(fields)
    expect(read).toStrictEqual({kind: OutcomeKind.accepted, run: newRun})
  })

  test.for(cases.shoes)("the hand dealt from the seed $seed", ({seed, cards}) => {
    const dealt = blackjack.deal(newRun, {bet: 50, seed})
    const hand = {bet: 50, shoe: cardsOf(cards), actions: new Uint8Array(0)}
    expect(dealt).toStrictEqual({kind: OutcomeKind.accepted, run: {handNumber: 1, chipsBefore: 100, hand}})
  })

  test("a deal after a hand takes its chips to the next", () => {
    const won = runOf({written: handNamed("a win at a bet of 10"), cases})
    const {handNumber, chipsBefore, hand} = accepted(blackjack.deal(won, {bet: 100, seed: 1}))
    expect({handNumber, chipsBefore, bet: hand.bet}).toStrictEqual({handNumber: 2, chipsBefore: 110, bet: 100})
  })

  test.for(cases.refusals)("refused: $name", ({act, refusal, ...written}) => {
    const run = runOf({written, cases})
    const reason = refusalOf(made(run, act))
    expect(reason).toBe(PlayRefusal[refusal])
  })

  test.for(cases.storedRefusals)("refused stored run: $name", ({edits, refusal}) => {
    const fields = edits.reduce(edit, openStored)
    expect(readRefusal(fields)).toBe(StoredRefusal[refusal])
  })

  test.for(storedValues)("refused stored value: $name", ({value, reason}) => {
    const refusal = readRefusal(value)
    expect(refusal).toBe(reason)
  })

  test.for(frozenParts)("$name is frozen", ({part}) => {
    expect(part).toBeTypeOf("object")
    expect(Object.isFrozen(part)).toBe(true)
  })

  test("a call leaves the run it is given as it was", () => {
    const run = accepted(blackjack.readStored(openStored))
    const before = structuredClone(run)
    accepted(blackjack.play(run, Action.hit))
    expect(run).toStrictEqual(before)
  })

  test("a run copied between threads plays on", () => {
    const run = accepted(blackjack.readStored(openStored))
    const copy = structuredClone(run)
    const outcome = blackjack.play(run, Action.hit)
    expect(outcome.kind).toBe(OutcomeKind.accepted)
    expect(blackjack.play(copy, Action.hit)).toStrictEqual(outcome)
  })

  test("nothing told of a hand in play changes with the cards the rider has not seen", {timeout: RANDOM_RUNS_TIMEOUT_MS}, () => {
    const draw = numbersFrom(0)
    const differences = []
    let comparedCount = 0

    for (const {run, table} of stepsInPlay(RANDOM_RUN_COUNT)) {
      const expected = told(run)

      for (const other of withOtherUnseenCards({run, table, draw})) {
        const actual = told(other)
        comparedCount += 1

        if (actual !== expected) {
          differences.push({actual, expected})
        }
      }
    }

    const [difference] = differences
    expect(difference).toBeUndefined()
    expect(comparedCount).toBeGreaterThan(1000)
  })

  test("a table in play shows every card drawn but the hidden one", () => {
    const actual = []
    const expected = []

    for (const step of stepsInPlay(RANDOM_RUN_COUNT)) {
      actual.push(cardsShown(step.table))
      expected.push(cardsToShow(step))
    }

    expect(actual).toStrictEqual(expected)
    expect(actual.length).toBeGreaterThan(300)
  })

  test("a run shares no field with its table but the number of the hand", () => {
    const runFields = new Set(Object.keys(open))
    const tableFields = new Set(Object.keys(openTable))
    const shared = runFields.intersection(tableFields)
    expect(shared).toStrictEqual(new Set(["handNumber"]))
  })

  test.for(tablesAsRuns)("refused: $name, as if it were a run", ({call, table}) => {
    const called = () => call(table)
    expect(called).toThrow(AssertionError)
    expect(called).toThrow(new AssertionError("chipsBefore undefined is not a number"))
  })

  test.for(refusedRuns)("refused run: $name", ({run, failure}) => {
    const call = () => blackjack.table(run)
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  test.for(runCalls)("refused: a $name of a run its rules do not allow", ({call}) => {
    const broken = withHand(open, {actions: Uint8Array.of(3)})
    const called = () => call(broken)
    expect(called).toThrow(AssertionError)
    expect(called).toThrow(new AssertionError("blackjack: the record is no run's: illegalAction"))
  })

  // Each browser words the error of a property read from `undefined` its own way.
  test("refused run: one that does not say whether it has a hand", () => {
    expect(tableOfNoHand).toThrow(AssertionError)
    expect(tableOfNoHand).toThrow("binding: reading bet threw TypeError")
  })

  test("refused: no wager", () => {
    expect(dealOfNoWager).toThrow(AssertionError)
    expect(dealOfNoWager).toThrow("binding: reading bet threw TypeError")
  })

  test.for(cases.failures)("refused: $name", ({bet, failure}) => {
    const call = () => blackjack.deal(newRun, {bet, seed: 0})
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  test.for(refusedWagers)("refused: $name", ({wager, failure}) => {
    const call = () => blackjack.deal(newRun, wager)
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })

  test.for(refusedActions)("refused: $name", ({action, failure}) => {
    const call = () => blackjack.play(open, action)
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })
})
