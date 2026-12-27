// The words and marks of the Sudoku view, from a board the games' worker
// sent. Everything here is pure. Nothing here judges an entry: a repeat, a
// solve, and the time played are read from the board as the worker sent it,
// and the cells marked around the chosen one follow from the grid alone.

import {assertCondition} from "#core/assert.js"
import {SudokuLevel, SudokuPhase} from "./games_messages.js"
import {LevelProgress, progressOn} from "./sudoku_progress.js"

/**
 * How a cell stands to the chosen one: the chosen cell itself, one that
 * holds the same digit, one in its row, column, or box, or none of these.
 */
export const CellMark = Object.freeze({none: "none", peer: "peer", same: "same", chosen: "chosen"})

/** The levels in the order they are shown. */
export const LEVELS = Object.freeze([SudokuLevel.easy, SudokuLevel.medium, SudokuLevel.hard])

/** The name of each level as the view writes it. */
export const LEVEL_NAMES = Object.freeze({[SudokuLevel.easy]: "Easy", [SudokuLevel.medium]: "Medium", [SudokuLevel.hard]: "Hard"})

/** The cells of a row, and the rows of the board. */
export const SIDE_COUNT = 9

/** The digits a cell can hold, in order. */
export const DIGITS = Object.freeze(digitsTo(SIDE_COUNT))

/** The text that says nothing. */
export const NO_TEXT = ""

const CELL_COUNT = SIDE_COUNT * SIDE_COUNT
const BOX_SIDE_COUNT = 3
const NO_DIGIT = 0
const SECOND_MS = 1000
const MINUTE_SECONDS = 60
const HOUR_MINUTES = 60
const CLOCK_PART_LENGTH = 2
const PHRASE_SEPARATOR = ", "
const NEW_PUZZLES_TEXT = "New puzzles arrive at midnight."
const CAUGHT_UP_TEXT = "The board shows newer progress from another tab."

function digitsTo(digitMax) {
  const digits = []

  for (let digit = 1; digit <= digitMax; digit += 1) {
    digits.push(digit)
  }

  return digits
}

// The page is in English, so its dates are too. A calendar date has no time
// zone, so it is read and written in the same one.
const dateFormat = new Intl.DateTimeFormat("en-US", {weekday: "long", month: "long", day: "numeric", timeZone: "UTC"})

/** `date`, `YYYY-MM-DD`, as its weekday, month, and day. */
export function dateText(date) {
  const time = new Date(`${date}T00:00:00Z`)
  return dateFormat.format(time)
}

function clockPart(count) {
  return String(count).padStart(CLOCK_PART_LENGTH, "0")
}

/** The time played as minutes and seconds, with hours before them from the first on. */
export function timeText(elapsedMs) {
  const secondCount = Math.floor(elapsedMs / SECOND_MS)
  const minuteCount = Math.floor(secondCount / MINUTE_SECONDS)
  const hourCount = Math.floor(minuteCount / HOUR_MINUTES)
  const seconds = clockPart(secondCount % MINUTE_SECONDS)

  if (hourCount === 0) {
    return `${minuteCount}:${seconds}`
  }

  const minutes = clockPart(minuteCount % HOUR_MINUTES)
  return `${hourCount}:${minutes}:${seconds}`
}

/** The digits noted in `notes`, whose bit n is the note of the digit n + 1, in order. */
export function notesOf(notes) {
  const digits = []

  for (const digit of DIGITS) {
    const bit = 1 << (digit - 1)

    if ((notes & bit) !== 0) {
      digits.push(digit)
    }
  }

  return digits
}

function placeOf(cell) {
  const row = Math.floor(cell / SIDE_COUNT)
  const column = cell % SIDE_COUNT
  return {row, column, boxRow: Math.floor(row / BOX_SIDE_COUNT), boxColumn: Math.floor(column / BOX_SIDE_COUNT)}
}

function arePeers({first, second}) {
  const place = placeOf(first)
  const other = placeOf(second)
  const isSameLine = place.row === other.row || place.column === other.column
  const isSameBox = place.boxRow === other.boxRow && place.boxColumn === other.boxColumn
  return isSameLine || isSameBox
}

function contentText({digit, notes}) {
  if (digit !== NO_DIGIT) {
    return String(digit)
  }

  if (notes.length > 0) {
    return `notes ${notes.join(" ")}`
  }

  return "empty"
}

function nameOf({cell, digit, notes, isGiven, isRepeated}) {
  const {row, column} = placeOf(cell)
  const phrases = [`Row ${row + 1}`, `column ${column + 1}`, contentText({digit, notes})]

  if (isGiven) {
    phrases.push("given")
  }

  if (isRepeated) {
    phrases.push("repeated")
  }

  return phrases.join(PHRASE_SEPARATOR)
}

function markOf({board, cell, chosenCell}) {
  if (board.phase === SudokuPhase.solved) {
    return CellMark.none
  }

  if (cell === chosenCell) {
    return CellMark.chosen
  }

  const digit = board.digits[cell]
  const isFilled = digit !== NO_DIGIT
  const isSameDigit = isFilled && digit === board.digits[chosenCell]

  if (isSameDigit) {
    return CellMark.same
  }

  if (arePeers({first: cell, second: chosenCell})) {
    return CellMark.peer
  }

  return CellMark.none
}

function lookOf({board, cell, chosenCell}) {
  const digit = board.digits[cell]
  const notes = notesOf(board.notes[cell])
  const isGiven = board.givens[cell] !== NO_DIGIT
  const isRepeated = board.repeatedCells.includes(cell)
  const name = nameOf({cell, digit, notes, isGiven, isRepeated})
  return {name, digit, notes, isGiven, isRepeated, isFilled: digit !== NO_DIGIT, mark: markOf({board, cell, chosenCell})}
}

/**
 * How each cell of `board` is drawn where `cell` is the chosen one: its
 * spoken `name`, its `digit`, whether it `isFilled` with one, the `notes` of
 * a cell, whether it `isGiven` and `isRepeated`, and its `mark`.
 */
export function cellLooks({board, cell: chosenCell}) {
  assertCondition(board.digits.length === CELL_COUNT, `sudoku view: a board of ${board.digits.length} cells`)
  const looks = []

  for (let cell = 0; cell < CELL_COUNT; cell += 1) {
    looks.push(lookOf({board, cell, chosenCell}))
  }

  return looks
}

/** What a solved board says of itself. */
export function solvedText(board) {
  return `Solved in ${timeText(board.elapsedMs)}`
}

/**
 * What is announced of a board drawn over the one `before` of its level: the
 * solve, or the name of the cell that changed, or `NO_TEXT`. One entry, one
 * erase, or one undo changes one cell, so a board with more of them changed
 * is one another tab played on.
 */
export function changeText({before, after}) {
  if (after.phase === SudokuPhase.solved) {
    if (before.phase === SudokuPhase.solved) {
      return NO_TEXT
    }

    return solvedText(after)
  }

  const changedCells = []

  for (let cell = 0; cell < CELL_COUNT; cell += 1) {
    const isDigitKept = before.digits[cell] === after.digits[cell]
    const isKept = isDigitKept && before.notes[cell] === after.notes[cell]

    if (!isKept) {
      changedCells.push(cell)
    }
  }

  if (changedCells.length === 0) {
    return NO_TEXT
  }

  if (changedCells.length > 1) {
    return CAUGHT_UP_TEXT
  }

  const [cell] = changedCells
  const {name} = lookOf({board: after, cell, chosenCell: cell})
  return name
}

/** What a rider who solved one of `solvedLevels` can still play. */
export function restText(solvedLevels) {
  const unsolved = LEVELS.filter((level) => !solvedLevels.includes(level))

  if (unsolved.length === 0) {
    return NEW_PUZZLES_TEXT
  }

  if (unsolved.length === 1) {
    return `${NEW_PUZZLES_TEXT} ${LEVEL_NAMES[unsolved[0]]} is still open today.`
  }

  return `${NEW_PUZZLES_TEXT} The other levels are still open today.`
}

/** The levels solved on `date` by `stored`, what storage holds. */
export function solvedLevelsOn({stored, date}) {
  const progress = progressOn({stored, date})
  return LEVELS.filter((level) => progress[level] === LevelProgress.solved)
}

/** The text of the game's row on `date` by `stored`, what storage holds. */
export function rowText({stored, date}) {
  const solvedLevels = solvedLevelsOn({stored, date})
  return `${dateText(date)} · ${solvedLevels.length} of ${LEVELS.length} solved`
}
