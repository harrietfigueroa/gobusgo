// The cards of a stored record as text, one digit for each. Reading judges
// nothing: a text of another kind gives numbers that are no card.

import {numbersOf, textOfNumbers} from "./record_digits.js"

/** The text of `cards`, card numbers in the order they were dealt. */
export function textOfCards(cards) {
  return textOfNumbers(cards)
}

/** The card numbers of `text`, any text at all. */
export function cardsOf(text) {
  return numbersOf(text)
}
