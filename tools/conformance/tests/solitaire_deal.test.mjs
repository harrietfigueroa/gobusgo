// Checks the deals of Solitaire through the games' WebAssembly binding against
// the shared cases, so that each browser finds the deal, the moves that win it,
// and the count of states the native library finds for the same seed. The moves
// of each deal are read back as a stored game, which plays them by the rules.

import {describe, expect, test} from "vitest"
import {fixtureJson} from "../fixtures.mjs"
import {accepted, cardsOf, storedGame} from "../solitaire_games.mjs"
import {AssertionError, solitaire} from "../webassembly_games.mjs"

const cases = await fixtureJson("games/solitaire_deals.json")
const {AttemptKind, Phase} = solitaire
const SEED_COUNT = 2 ** 32
// The attempts of the sweep took 7.7 seconds in Firefox and 3 in the other two,
// measured 2026-12-28 on an Apple M5 Pro.
const SWEEP_TIMEOUT_MS = 60_000

const refusedSeeds = [
  {name: "a negative seed", seed: -1, failure: "binding: seed -1 is not a count"},
  {name: "a seed with a fraction", seed: 0.5, failure: "binding: seed 0.5 is not a count"},
  {name: "a seed past 32 bits", seed: SEED_COUNT, failure: `binding: seed ${SEED_COUNT} is not a count`},
  {name: "a seed that is text", seed: "1", failure: "seed 1 is not a number"},
  {name: "no seed", seed: undefined, failure: "seed undefined is not a number"}
]

describe("solitaire deals", () => {
  test("the most attempts for one deal", () => {
    expect(solitaire.ATTEMPT_COUNT_MAX).toBe(cases.attemptCountMax)
  })

  test.for(cases.proved)("$name (seed $seed)", ({seed, deck, states, moves}) => {
    const {solution, ...attempt} = solitaire.attemptDeal(seed)
    expect(attempt).toStrictEqual({kind: AttemptKind.proved, deal: cardsOf(deck), stateCount: states})
    expect(solution).toBeInstanceOf(Uint16Array)
    expect(solution.length).toBe(moves)
  })

  test.for(cases.proved)("the moves of an attempt win its deal: $name", ({seed}) => {
    const {deal, solution} = solitaire.attemptDeal(seed)
    const fields = storedGame({deal, codes: solution, elapsedMs: 0})
    const game = accepted(solitaire.readStored(fields))
    expect(solitaire.phase(game)).toBe(Phase.won)
  })

  test.for(cases.missed)("$name (seed $seed)", ({seed, states, nextSeed}) => {
    const attempt = solitaire.attemptDeal(seed)
    expect(attempt).toStrictEqual({kind: AttemptKind.missed, nextSeed, stateCount: states})
  })

  test("the count of swept seeds an attempt proves", () => {
    let provedCount = 0

    for (let seed = 0; seed < cases.sweep.seedCount; seed += 1) {
      if (solitaire.attemptDeal(seed).kind === AttemptKind.proved) {
        provedCount += 1
      }
    }

    expect(provedCount).toBe(cases.sweep.proved)
  }, SWEEP_TIMEOUT_MS)

  test.for(refusedSeeds)("refused: $name", ({seed, failure}) => {
    const call = () => solitaire.attemptDeal(seed)
    expect(call).toThrow(AssertionError)
    expect(call).toThrow(new AssertionError(failure))
  })
})
