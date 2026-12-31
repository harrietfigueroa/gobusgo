// The finish a session in the games' worker sends beside what it stores of a
// game that ended in it. Everything here is pure.
//
// A game read from storage has none, whatever it says of itself: it ended, if it
// did, in another session, which sent its finish.

import {assertCondition} from "#core/assert.js"
import {FinishKind} from "./games_messages.js"

const SECOND_MS = 1000

/** The finish of a game that did not end in this session. */
export const NO_FINISH = Object.freeze({kind: FinishKind.none})

/** The finish of a game that ended with `score`, a whole number. A score of 0 is none. */
export function finishOf({finishId, list, score}) {
  assertCondition(Number.isSafeInteger(score), `game finish: a score is a whole number: ${String(score)}`)
  assertCondition(score >= 0, `game finish: a score is no less than 0: ${score}`)

  if (score === 0) {
    return NO_FINISH
  }

  return {kind: FinishKind.finished, finishId, list, score}
}

/** The finish of a game played for `elapsedMs`, in the whole seconds its clock shows. */
export function timedFinishOf({finishId, list, elapsedMs}) {
  return finishOf({finishId, list, score: Math.floor(elapsedMs / SECOND_MS)})
}
