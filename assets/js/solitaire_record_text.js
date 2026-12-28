// The deal and the moves of a stored game of Solitaire as text. The text is
// written in 64 digits, those of base 64: one for each card of the deal, and
// two for each move, whose code the core keeps under 64 times 64. Reading judges
// nothing: a text of another kind gives numbers that are no card and no move,
// which the rules refuse.

import {assertCondition} from "#core/assert.js"

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
const DIGIT_COUNT = DIGITS.length
const MOVE_CODE_COUNT = DIGIT_COUNT * DIGIT_COUNT
const DIGITS_PER_MOVE = 2
// What stands for a character that is no digit: no card's number and no
// move's code.
const NO_NUMBER = -1

function digitAt({text, index}) {
  if (index >= text.length) {
    return NO_NUMBER
  }

  // `indexOf` gives -1 for a character that is no digit.
  return DIGITS.indexOf(text.charAt(index))
}

/** The text of `cards`, card numbers in the order they were dealt. */
export function textOfCards(cards) {
  let text = ""

  for (const card of cards) {
    assertCondition(card < DIGIT_COUNT, `solitaire record: a card has one digit: ${card}`)
    text += DIGITS.charAt(card)
  }

  return text
}

/** The card numbers of `text`, any text at all. */
export function cardsOf(text) {
  const cards = []

  for (let index = 0; index < text.length; index += 1) {
    const card = digitAt({text, index})
    cards.push(card)
  }

  return cards
}

/** The text of `codes`, the codes of a game's moves, the oldest first. */
export function textOfMoves(codes) {
  let text = ""

  for (const code of codes) {
    assertCondition(code < MOVE_CODE_COUNT, `solitaire record: a move has two digits: ${code}`)
    const high = Math.floor(code / DIGIT_COUNT)
    const low = code % DIGIT_COUNT
    text += DIGITS.charAt(high)
    text += DIGITS.charAt(low)
  }

  return text
}

/** The codes of the moves of `text`, any text at all. */
export function movesOf(text) {
  const codes = []

  for (let index = 0; index < text.length; index += DIGITS_PER_MOVE) {
    const high = digitAt({text, index})
    const low = digitAt({text, index: index + 1})
    const isMove = high !== NO_NUMBER && low !== NO_NUMBER

    if (isMove) {
      codes.push(high * DIGIT_COUNT + low)
    } else {
      codes.push(NO_NUMBER)
    }
  }

  return codes
}
