// Checks that a Blackjack call refused 1,100 times leaves the games' binding
// working. A case stands for each way a call is refused: a read of a caller's
// value that throws in JavaScript, of a run, a column, a stored value, and a
// number, a run that is damaged, and a bet the core does not take. Each repeats
// past the 1,024 slots of wasm-bindgen's table of JavaScript values, and then a
// hand is dealt and played. No instance keeps a run, so one from before the
// failures plays on.

import {describe, expect, test} from "vitest"
import {accepted, stored} from "../blackjack_games.mjs"
import {REFUSED_CALL_COUNT, refusedCallTimeoutMs, refusedCount, revokedProxy, unwritableError} from "../repeated_failures.mjs"
import {AssertionError, blackjack} from "../webassembly_games.mjs"

const {Action} = blackjack
const wager = Object.freeze({bet: 10, seed: 1})
const newRun = blackjack.newRun()
const dealt = blackjack.deal(newRun, wager)
const run = accepted(dealt)
const hit = blackjack.play(run, Action.hit)

function withHand(change) {
  return {...run, hand: {...run.hand, ...change}}
}

// A stored run whose cards throw an error that cannot be written.
function throwingStored() {
  const {hand, ...fields} = stored(run)
  const throwing = {
    bet: hand.bet,
    actions: hand.actions,
    get shoe() {
      throw unwritableError()
    }
  }
  return {...fields, hand: throwing}
}

function detachedShoe() {
  const shoe = run.hand.shoe.slice()
  shoe.buffer.transfer()
  return shoe
}

const refusedCalls = [
  {name: "a run of a revoked proxy", call: () => blackjack.table(revokedProxy())},
  {name: "a run whose shoe was transferred away", call: () => blackjack.play(withHand({shoe: detachedShoe()}), Action.hit)},
  {name: "a run with a card seven times", call: () => blackjack.table(withHand({shoe: new Uint8Array(43)}))},
  {name: "a stored run whose cards throw an unwritable error", call: () => blackjack.readStored(throwingStored())},
  {name: "a seed that cannot be written", call: () => blackjack.deal(newRun, {bet: 10, seed: unwritableError()})},
  {name: "a bet that is not taken", call: () => blackjack.deal(newRun, {bet: 30, seed: 1})}
]

describe("blackjack refused calls", () => {
  test.for(refusedCalls)("$name, repeated, leaves the binding working", ({call}) => {
    const count = refusedCount({call, errorClass: AssertionError})
    const again = blackjack.deal(newRun, wager)

    expect(count).toBe(REFUSED_CALL_COUNT)
    expect(again).toStrictEqual(dealt)
    expect(blackjack.play(run, Action.hit)).toStrictEqual(hit)
  }, refusedCallTimeoutMs)
})
