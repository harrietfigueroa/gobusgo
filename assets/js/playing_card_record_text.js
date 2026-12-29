// The cards of a stored record as text, one digit for each. Reading judges
// nothing: a text of another kind gives numbers that are no card.

import {digitOf, numberAt} from "./record_digits.js"

/** The text of `cards`, card numbers in the order they were dealt. */
export function textOfCards(cards) {
  let text = ""

  for (const card of cards) {
    text += digitOf(card)
  }

  return text
}

/** The card numbers of `text`, any text at all. */
export function cardsOf(text) {
  const cards = []

  for (let index = 0; index < text.length; index += 1) {
    const card = numberAt({text, index})
    cards.push(card)
  }

  return cards
}
