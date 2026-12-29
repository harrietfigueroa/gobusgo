// The digits a game's stored record writes its numbers in, the 64 of base 64.
// Everything here is pure, and reading judges nothing: a character that is no
// digit gives a number that is none.

import {assertCondition} from "#core/assert.js"

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/** How many numbers one digit tells apart, from 0 up. */
export const DIGIT_COUNT = DIGITS.length

/** What stands for a character that is no digit. */
export const NO_NUMBER = -1

/** The digit of `number`, which is under `DIGIT_COUNT`. */
export function digitOf(number) {
  assertCondition(number < DIGIT_COUNT, `record digits: a number has one digit: ${number}`)
  return DIGITS.charAt(number)
}

/** The number of the digit at `index` of `text`, or `NO_NUMBER` where no digit is there. */
export function numberAt({text, index}) {
  if (index >= text.length) {
    return NO_NUMBER
  }

  // `indexOf` gives -1 for a character that is no digit.
  return DIGITS.indexOf(text.charAt(index))
}
