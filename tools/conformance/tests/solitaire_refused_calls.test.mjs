// Checks that a Solitaire call refused 1,100 times leaves the games' binding
// working: each case makes one of its reads of a caller's value throw in
// JavaScript, or fails an assertion of the core, repeats it past the 1,024
// slots of wasm-bindgen's table of JavaScript values, and then makes a game and
// plays a move. No instance keeps a game, so one from before the failures plays
// on.

import {describe, expect, test} from "vitest"
import {fixtureJson} from "../fixtures.mjs"
import {REFUSED_CALL_COUNT, refusedCallTimeoutMs, refusedCount, revokedProxy, unwritableError} from "../repeated_failures.mjs"
import {accepted, dealOf, moveOf} from "../solitaire_games.mjs"
import {AssertionError, solitaire} from "../webassembly_games.mjs"

const cases = await fixtureJson("games/solitaire.json")
const deal = dealOf(cases.starts.first)
const ready = solitaire.newGame(deal)
const turn = Object.freeze({move: moveOf("stock"), nowMs: 0})
const turned = solitaire.play(ready, turn)
const running = accepted(turned)

function played(move) {
  return solitaire.play(running, {move, nowMs: 0})
}

// A stored game whose moves throw an error that cannot be written.
function throwingStored() {
  return {
    deal: Array.from(deal),
    elapsedMs: 0,
    get moves() {
      throw unwritableError()
    }
  }
}

function detachedDeal() {
  const cards = deal.slice()
  cards.buffer.transfer()
  return cards
}

const refusedCalls = [
  {name: "a deal of a seed that cannot be written", call: () => solitaire.attemptDeal(unwritableError())},
  {name: "a game of a deal that was transferred away", call: () => solitaire.newGame(detachedDeal())},
  {name: "a game that is null", call: () => solitaire.piles(null)},
  {name: "a game of a revoked proxy", call: () => solitaire.liftableCards(revokedProxy())},
  {name: "a game whose moves are a revoked proxy", call: () => solitaire.phase({...running, moves: revokedProxy()})},
  {name: "a stored game of a revoked proxy", call: () => solitaire.readStored(revokedProxy())},
  {name: "a stored game whose moves throw an unwritable error", call: () => solitaire.readStored(throwingStored())},
  {name: "a move of a revoked proxy", call: () => played(revokedProxy())},
  {name: "a move of a kind that cannot be written", call: () => played({kind: unwritableError()})},
  {name: "a move from a column past the last", call: () => played(moveOf("c7>S"))},
  {name: "a move to a column past the last", call: () => played(moveOf("c0>c7"))},
  {name: "a move of no card", call: () => played(moveOf("c0:0>S"))},
  {name: "a time before the last tick", call: () => solitaire.tick({...running, tickedAtMs: 1}, 0)}
]

describe("solitaire refused calls", () => {
  test.for(refusedCalls)("$name, repeated, leaves the binding working", ({call}) => {
    const count = refusedCount({call, errorClass: AssertionError})
    const again = solitaire.newGame(deal)

    expect(count).toBe(REFUSED_CALL_COUNT)
    expect(again).toStrictEqual(ready)
    expect(solitaire.play(again, turn)).toStrictEqual(turned)
  }, refusedCallTimeoutMs)
})
