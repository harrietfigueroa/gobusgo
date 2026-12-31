// Checks the words of the high scores: the caption of each list, the names of the
// buttons, a score as each game writes it with one and with many, what came of a
// score, and each note of a score that is kept, by where the page is and whether
// storage took it. Run it with `node test/scripts/high_scores_text_check.mjs`; it
// exits non-zero on the first case that differs.

import {deepStrictEqual, strictEqual} from "node:assert/strict"
import {HighScoreList} from "../../assets/js/games_messages.js"
import {
  GAME_CHOICES,
  LEVEL_CHOICES,
  NO_TEXT,
  backText,
  captionText,
  enteredText,
  gameText,
  notEnteredText,
  offerText,
  placeAsReadText,
  refusedText,
  scoreText,
  spokenText,
  unansweredText,
  waitingText
} from "../../assets/js/high_scores_text.js"

const {sudokuEasy, sudokuMedium, sudokuHard, trainSnake, solitaire, blackjack} = HighScoreList
const PLACE = 4
const PAIR_COUNT = 2

const listCases = [
  {list: sudokuEasy, caption: "Sudoku, fastest easy solves", game: "Sudoku"},
  {list: sudokuMedium, caption: "Sudoku, fastest medium solves", game: "Sudoku"},
  {list: sudokuHard, caption: "Sudoku, fastest hard solves", game: "Sudoku"},
  {list: trainSnake, caption: "Train, most riders in one run", game: "Train"},
  {list: solitaire, caption: "Solitaire, fastest wins", game: "Solitaire"},
  {list: blackjack, caption: "Blackjack, most chips after 20 hands", game: "Blackjack"}
]

for (const {list, caption, game} of listCases) {
  strictEqual(captionText(list), caption, `the caption of ${list}`)
  strictEqual(gameText(list), game, `the game of ${list}`)
  strictEqual(backText(list), `Back to ${game}`, `the way back to ${list}`)
}

strictEqual(listCases.length, Object.keys(HighScoreList).length, "every list has its words")
deepStrictEqual(GAME_CHOICES, [
  {list: sudokuEasy, text: "Sudoku"},
  {list: trainSnake, text: "Train"},
  {list: solitaire, text: "Solitaire"},
  {list: blackjack, text: "Blackjack"}
], "the four games")
deepStrictEqual(LEVEL_CHOICES, [
  {list: sudokuEasy, text: "Easy"},
  {list: sudokuMedium, text: "Medium"},
  {list: sudokuHard, text: "Hard"}
], "the three levels")

const scoreCases = [
  {list: sudokuEasy, score: 9, text: "0:09"},
  {list: sudokuHard, score: 312, text: "5:12"},
  {list: solitaire, score: 3661, text: "1:01:01"},
  {list: solitaire, score: 360_000, text: "100:00:00"},
  {list: trainSnake, score: 1, text: "1 rider"},
  {list: trainSnake, score: 41, text: "41 riders"},
  {list: blackjack, score: 1, text: "1 chip"},
  {list: blackjack, score: 640, text: "640 chips"}
]

for (const {list, score, text} of scoreCases) {
  strictEqual(scoreText({list, score}), text, `${score} in ${list}`)
}

strictEqual(offerText(1), "You have a score for the top ten", "the line of the Games tab over one score")
strictEqual(offerText(PAIR_COUNT), "You have 2 scores for the top ten", "and over one of each of two lists")
strictEqual(offerText(listCases.length), "You have 6 scores for the top ten", "and of every list")
strictEqual(placeAsReadText(PLACE), "This would be number 4", "a place in the list as read")
strictEqual(enteredText({list: solitaire, score: 312, place: PLACE}), "Number 4 of all time: 5:12.", "a place the server gave")
strictEqual(notEnteredText({list: trainSnake, score: 1}), "Your score did not make the top ten: 1 rider.", "a score past the tenth")
strictEqual(refusedText({list: blackjack, score: 640}), "Your score could not be added: 640 chips.", "a score that is refused")

const waitingCases = [
  {isOffline: true, hasInitials: false, isStored: true, text: "Your score is kept on this device. Add your initials when you're back online."},
  {isOffline: true, hasInitials: false, isStored: false, text: "Your score is kept while this page is open. Add your initials when you're back online."},
  {isOffline: false, hasInitials: false, isStored: true, text: "Your score is kept on this device. Add your initials when high scores are back."},
  {isOffline: false, hasInitials: false, isStored: false, text: "Your score is kept while this page is open. Add your initials when high scores are back."},
  {isOffline: true, hasInitials: true, isStored: true, text: "Your score is kept on this device. It is sent when you're back online."},
  {isOffline: true, hasInitials: true, isStored: false, text: "Your score is kept while this page is open. It is sent when you're back online."},
  {isOffline: false, hasInitials: true, isStored: true, text: "Your score is kept on this device. It is sent when high scores are back."},
  {isOffline: false, hasInitials: true, isStored: false, text: "Your score is kept while this page is open. It is sent when high scores are back."}
]

for (const {text, ...waiting} of waitingCases) {
  strictEqual(waitingText(waiting), text, `a score that waits: ${JSON.stringify(waiting)}`)
}

strictEqual(unansweredText(true), "Your score is kept. It is sent again when you reopen this page.", "a stored score that was sent")
strictEqual(unansweredText(false), "Your score is kept while this page is open. Try again before you close it.", "one that the page alone keeps")
strictEqual(spokenText(["Solitaire, fastest wins", "High scores need a connection."]), "Solitaire, fastest wins. High scores need a connection.", "each line is a sentence")
strictEqual(spokenText([]), NO_TEXT, "and no line is none")

console.log("high scores text: all cases pass")
