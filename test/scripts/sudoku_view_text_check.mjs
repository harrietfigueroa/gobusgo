// Checks what the Sudoku view says and marks of a state the games' worker
// sent: the date and the time played, each cell's spoken name and mark, what
// a change is announced as, the words of a solved level, and the text of the
// game's row. The boards are written out by hand. Run it with
// `node test/scripts/sudoku_view_text_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual, strictEqual} from "node:assert/strict"
import {SudokuPhase} from "../../assets/js/games_messages.js"
import {NO_PROGRESS} from "../../assets/js/sudoku_progress.js"
import {CellMark, cellLooks, changeText, dateText, notesOf, restText, rowText, timeText} from "../../assets/js/sudoku_view_text.js"

const CELL_COUNT = 81
const DATE = "2026-12-25"
const SECOND_MS = 1000

// A board whose cells are empty but for the ones of `givens`, `digits`, and
// `notes`, each a cell with its number.
function boardOf({givens = {}, digits = {}, notes = {}, repeatedCells = [], phase = SudokuPhase.running, elapsedMs = 0}) {
  const board = {phase, elapsedMs, repeatedCells, canUndo: false}
  const columns = {givens, digits: {...givens, ...digits}, notes}

  for (const [name, numbers] of Object.entries(columns)) {
    const column = Array(CELL_COUNT).fill(0)

    for (const [cell, number] of Object.entries(numbers)) {
      column[Number(cell)] = number
    }

    board[name] = column
  }

  return board
}

const dateCases = [
  {date: DATE, text: "Friday, December 25"},
  {date: "2027-01-01", text: "Friday, January 1"},
  {date: "2028-02-29", text: "Tuesday, February 29"}
]

for (const {date, text} of dateCases) {
  strictEqual(dateText(date), text, `the date ${date}`)
}

const timeCases = [
  {elapsedMs: 0, text: "0:00"},
  {elapsedMs: 999, text: "0:00"},
  {elapsedMs: 5 * SECOND_MS, text: "0:05"},
  {elapsedMs: 338 * SECOND_MS, text: "5:38"},
  {elapsedMs: 3599 * SECOND_MS, text: "59:59"},
  {elapsedMs: 3600 * SECOND_MS, text: "1:00:00"},
  {elapsedMs: 4205 * SECOND_MS, text: "1:10:05"}
]

for (const {elapsedMs, text} of timeCases) {
  strictEqual(timeText(elapsedMs), text, `the time ${elapsedMs}`)
}

const notesCases = [
  {notes: 0, digits: []},
  {notes: 0b1, digits: [1]},
  {notes: 0b100000101, digits: [1, 3, 9]}
]

for (const {notes, digits} of notesCases) {
  deepStrictEqual(notesOf(notes), digits, `the notes ${notes}`)
}

// Cell 0 a given 4, cell 10 an entered 7, cell 13 a 7 that repeats it, cell
// 80 with notes, cell 40 a digit written over notes.
const board = boardOf({
  givens: {0: 4},
  digits: {10: 7, 13: 7, 40: 2},
  notes: {80: 0b110, 40: 0b1},
  repeatedCells: [10, 13]
})
const looks = cellLooks({board, cell: 10})
strictEqual(looks.length, CELL_COUNT, "a look for each cell")

const nameCases = [
  {cell: 0, name: "Row 1, column 1, 4, given"},
  {cell: 1, name: "Row 1, column 2, empty"},
  {cell: 10, name: "Row 2, column 2, 7, repeated"},
  {cell: 13, name: "Row 2, column 5, 7, repeated"},
  {cell: 40, name: "Row 5, column 5, 2"},
  {cell: 80, name: "Row 9, column 9, notes 2 3"}
]

for (const {cell, name} of nameCases) {
  strictEqual(looks[cell].name, name, `the name of cell ${cell}`)
}

const repeatedGiven = boardOf({givens: {0: 4}, digits: {1: 4}, repeatedCells: [0, 1]})
strictEqual(cellLooks({board: repeatedGiven, cell: 40})[0].name, "Row 1, column 1, 4, given, repeated", "a given that is repeated")

const markCases = [
  {name: "the chosen cell", cell: 10, mark: CellMark.chosen},
  {name: "the same digit", cell: 13, mark: CellMark.same},
  {name: "a cell of its row", cell: 17, mark: CellMark.peer},
  {name: "a cell of its column", cell: 73, mark: CellMark.peer},
  {name: "a cell of its box", cell: 0, mark: CellMark.peer},
  {name: "a cell of the next box", cell: 3, mark: CellMark.none},
  {name: "a cell with another digit", cell: 40, mark: CellMark.none}
]

for (const {name, cell, mark} of markCases) {
  strictEqual(looks[cell].mark, mark, `the mark of ${name}`)
}

// An empty chosen cell matches no other empty one.
{
  const marked = cellLooks({board, cell: 80})
  strictEqual(marked[60].mark, CellMark.peer, "an empty cell of the chosen cell's box is no match")
  strictEqual(marked[30].mark, CellMark.none, "an empty cell elsewhere is no match")
}

{
  const solved = cellLooks({board: {...board, phase: SudokuPhase.solved}, cell: 10})
  const marks = new Set(Array.from(solved, (look) => look.mark))
  deepStrictEqual(marks, new Set([CellMark.none]), "a solved board marks no cell")
}

const before = boardOf({givens: {0: 4}, digits: {10: 7}, notes: {80: 0b1}})
const changeCases = [
  {name: "a tick", after: {...before, elapsedMs: SECOND_MS}, text: ""},
  {name: "a digit entered", after: boardOf({givens: {0: 4}, digits: {10: 7, 12: 3}, notes: {80: 0b1}}), text: "Row 2, column 4, 3"},
  {name: "a digit that is repeated", after: boardOf({givens: {0: 4}, digits: {10: 7, 12: 7}, notes: {80: 0b1}, repeatedCells: [10, 12]}), text: "Row 2, column 4, 7, repeated"},
  {name: "a digit erased", after: boardOf({givens: {0: 4}, notes: {80: 0b1}}), text: "Row 2, column 2, empty"},
  {name: "a note added", after: boardOf({givens: {0: 4}, digits: {10: 7}, notes: {80: 0b11}}), text: "Row 9, column 9, notes 1 2"},
  {name: "the last digit", after: boardOf({givens: {0: 4}, digits: {10: 7, 12: 3}, phase: SudokuPhase.solved, elapsedMs: 338 * SECOND_MS}), text: "Solved in 5:38"}
]

for (const {name, after, text} of changeCases) {
  strictEqual(changeText({before, after}), text, `announced: ${name}`)
}

const solvedBefore = {...before, phase: SudokuPhase.solved}
strictEqual(changeText({before: solvedBefore, after: solvedBefore}), "", "a solved level drawn again is announced once")

const restCases = [
  {solvedLevels: ["easy"], text: "New puzzles arrive at midnight. The other levels are still open today."},
  {solvedLevels: ["easy", "hard"], text: "New puzzles arrive at midnight. Medium is still open today."},
  {solvedLevels: ["hard", "easy", "medium"], text: "New puzzles arrive at midnight."}
]

for (const {solvedLevels, text} of restCases) {
  strictEqual(restText(solvedLevels), text, `after ${solvedLevels.join(" and ")}`)
}

const solvedRecord = {isSolved: true}
const rowCases = [
  {name: "nothing stored", stored: NO_PROGRESS, text: "Friday, December 25 · 0 of 3 solved"},
  {name: "one solved and one started", stored: {date: DATE, levels: {easy: solvedRecord, hard: {isSolved: false}}}, text: "Friday, December 25 · 1 of 3 solved"},
  {name: "every level solved the day before", stored: {date: "2026-12-24", levels: {easy: solvedRecord, medium: solvedRecord, hard: solvedRecord}}, text: "Friday, December 25 · 0 of 3 solved"}
]

for (const {name, stored, text} of rowCases) {
  strictEqual(rowText({stored, date: DATE}), text, `the row: ${name}`)
}

console.log("sudoku view text: all cases pass")
