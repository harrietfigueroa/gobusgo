// The words of the high scores: of their screen, of the button a finished game
// has for them, and of the line in the Games tab. Everything here is pure, and
// nothing here decides which of the words are true.

import {chipsText} from "./blackjack_view_text.js"
import {timeText} from "./game_time_text.js"
import {HighScoreList} from "./games_messages.js"
import {ridersText} from "./train_snake_view_text.js"

const {sudokuEasy, sudokuMedium, sudokuHard, trainSnake, solitaire, blackjack} = HighScoreList
const SECOND_MS = 1000
const SENTENCE_END = "."

/** The text that says nothing. */
export const NO_TEXT = ""

/** The heading of the screen, and the button of a finished game that opens it where no initials are asked for. */
export const HEADING_TEXT = "High scores"

/** The button of a finished game whose score is asked for its initials. */
export const TOP_TEN_TEXT = "Top ten! Add your initials"

/** The names of the two rows of buttons that choose a list, and the buttons, each with the list it opens. */
export const GAMES_LABEL = "Game"
export const LEVELS_LABEL = "Sudoku level"
export const GAME_CHOICES = Object.freeze([
  {list: sudokuEasy, text: "Sudoku"},
  {list: trainSnake, text: "Train"},
  {list: solitaire, text: "Solitaire"},
  {list: blackjack, text: "Blackjack"}
])
export const LEVEL_CHOICES = Object.freeze([
  {list: sudokuEasy, text: "Easy"},
  {list: sudokuMedium, text: "Medium"},
  {list: sudokuHard, text: "Hard"}
])

/** The name of the field, and the buttons under it. */
export const INITIALS_LABEL = "Your initials"
export const SKIP_TEXT = "Skip"
export const SAVE_TEXT = "Save score"

/** What stands under the field: the hint, or what is wrong with the initials. */
export const HINT_TEXT = "Three letters. Everyone can see them."
export const SHORT_TEXT = "Enter three letters."
export const BLOCKED_TEXT = "Choose other initials."

/** The words that mark the rider's own row. */
export const OWN_ROW_TEXT = "Your score"

/** The initials of a row with no score, and what a screen reader hears in their place. */
export const EMPTY_INITIALS_TEXT = "---"
export const EMPTY_SPOKEN_TEXT = "empty"

/** What stands in the place of a list that is not shown, and the button that tries again. */
export const LOADING_TEXT = "Loading the high scores."
export const OFFLINE_TEXT = "High scores need a connection."
export const UNAVAILABLE_TEXT = "High scores are unavailable right now."
export const RETRY_TEXT = "Try again"

/** What stands while a score is on its way, or is the next to be. */
export const SAVING_TEXT = "Saving your score."

const captionTexts = Object.freeze({
  [sudokuEasy]: "Sudoku, fastest easy solves",
  [sudokuMedium]: "Sudoku, fastest medium solves",
  [sudokuHard]: "Sudoku, fastest hard solves",
  [trainSnake]: "Train, most riders in one run",
  [solitaire]: "Solitaire, fastest wins",
  [blackjack]: "Blackjack, most chips after 20 hands"
})

/** The caption of `list`, which says what it counts. */
export function captionText(list) {
  return captionTexts[list]
}

/** The name of the game of `list`. */
export function gameText(list) {
  const [sudoku] = GAME_CHOICES

  for (const choice of GAME_CHOICES) {
    if (choice.list === list) {
      return choice.text
    }
  }

  return sudoku.text
}

/** The button that goes back to the finished game of `list`. */
export function backText(list) {
  return `Back to ${gameText(list)}`
}

/** `score` as its game writes it: a time, riders, or chips. */
export function scoreText({list, score}) {
  switch (list) {
    case trainSnake:
      return ridersText(score)
    case blackjack:
      return chipsText(score)
    default:
      return timeText(score * SECOND_MS)
  }
}

/** The line of the Games tab about `count` scores, each of another list, that wait for their initials. */
export function offerText(count) {
  if (count === 1) {
    return "You have a score for the top ten"
  }

  return `You have ${count} scores for the top ten`
}

/** The place of a score in the list as it was read, which others can have entered since. */
export function placeAsReadText(place) {
  return `This would be number ${place}`
}

/** What the server says of a score that entered its list. */
export function enteredText({list, score, place}) {
  return `Number ${place} of all time: ${scoreText({list, score})}.`
}

/** What is said of a score that its list does not take. */
export function notEnteredText({list, score}) {
  return `Your score did not make the top ten: ${scoreText({list, score})}.`
}

/** What is said of a score that the server refuses under any initials. */
export function refusedText({list, score}) {
  return `Your score could not be added: ${scoreText({list, score})}.`
}

function keepingText(isStored) {
  if (isStored) {
    return "Your score is kept on this device."
  }

  return "Your score is kept while this page is open."
}

/** What is said of a kept score that cannot be sent or, where it has no initials yet, asked for them. */
export function waitingText({isOffline, hasInitials, isStored}) {
  let step = "Add your initials"
  let turn = "high scores are back"

  if (hasInitials) {
    step = "It is sent"
  }

  if (isOffline) {
    turn = "you're back online"
  }

  return `${keepingText(isStored)} ${step} when ${turn}.`
}

/** What is said of a kept score that was sent and is in no list yet. */
export function unansweredText(isStored) {
  if (isStored) {
    return "Your score is kept. It is sent again when you reopen this page."
  }

  return `${keepingText(isStored)} Try again before you close it.`
}

/** `lines` as one text for a screen reader, each a sentence. */
export function spokenText(lines) {
  const sentences = []

  for (const line of lines) {
    if (line.endsWith(SENTENCE_END)) {
      sentences.push(line)
    } else {
      sentences.push(`${line}.`)
    }
  }

  return sentences.join(" ")
}
