// The moves of a stored game of Solitaire as text, two digits for each, whose
// code the core keeps under 64 times 64. Reading judges nothing: a text of
// another kind gives numbers that are no move, which the rules refuse.

import {assertCondition} from "#core/assert.js"
import {DIGIT_COUNT, NO_NUMBER, digitOf, numberAt} from "./record_digits.js"

const MOVE_CODE_COUNT = DIGIT_COUNT * DIGIT_COUNT
const DIGITS_PER_MOVE = 2

/** The text of `codes`, the codes of a game's moves, the oldest first. */
export function textOfMoves(codes) {
  let text = ""

  for (const code of codes) {
    assertCondition(code < MOVE_CODE_COUNT, `solitaire record: a move has two digits: ${code}`)
    const high = Math.floor(code / DIGIT_COUNT)
    const low = code % DIGIT_COUNT
    text += digitOf(high)
    text += digitOf(low)
  }

  return text
}

/** The codes of the moves of `text`, any text at all. */
export function movesOf(text) {
  const codes = []

  for (let index = 0; index < text.length; index += DIGITS_PER_MOVE) {
    const high = numberAt({text, index})
    const low = numberAt({text, index: index + 1})
    const isMove = high !== NO_NUMBER && low !== NO_NUMBER

    if (isMove) {
      codes.push(high * DIGIT_COUNT + low)
    } else {
      codes.push(NO_NUMBER)
    }
  }

  return codes
}
