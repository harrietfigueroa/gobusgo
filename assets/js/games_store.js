// What the page does with each store answer of the games' worker, `{value,
// finish}`: it stores the value, and notes the finish beside it in the same task.
//
// A value that is `behind` is of a game that storage holds further on, from
// another window. It is not stored, so its finish is not noted: the window goes on
// with the stored game, whose own end counts.

import {unreachable} from "#core/assert.js"
import {RunWriteKind} from "./blackjack_progress.js"
import {FinishKind, TrainSnakeValueKind} from "./games_messages.js"
import {highScores} from "./high_scores_session.js"
import {GameWriteKind} from "./solitaire_progress.js"
import {storedSettings} from "./stored_settings.js"
import {ProgressChangeKind} from "./sudoku_progress.js"

/** Whether a run's riders are to be told of a better run: `{kind: settled}`, or `{kind: outdone, bestRiderCount}`. */
export const BestWriteKind = Object.freeze({settled: "settled", outdone: "outdone"})

const SETTLED = Object.freeze({kind: BestWriteKind.settled})

/** The stores of the games over `settings`, the stored settings, and `unsentScores`, whose `note` keeps their scores. */
export function createGamesStore({settings, unsentScores}) {
  function note({finish, isBehind}) {
    const isNoted = finish.kind === FinishKind.finished && !isBehind

    if (isNoted) {
      unsentScores.note(finish)
    }
  }

  function storeBest(riderCount) {
    const bestRiderCount = settings.storeTrainSnakeBest(riderCount)

    if (bestRiderCount > riderCount) {
      return {kind: BestWriteKind.outdone, bestRiderCount}
    }

    return SETTLED
  }

  return Object.freeze({
    /** Stores a level of Sudoku, and returns the `ProgressChangeKind` of the write. */
    storeSudoku({value, finish}) {
      const change = settings.writeSudokuLevel(value)
      note({finish, isBehind: change === ProgressChangeKind.behind})
      return change
    },

    /** Stores what a run of Train Snake sends, and returns a `BestWriteKind` under `kind`. */
    storeTrainSnake({value, finish}) {
      note({finish, isBehind: false})

      switch (value.kind) {
        case TrainSnakeValueKind.best:
          return storeBest(value.riderCount)
        case TrainSnakeValueKind.none:
          return SETTLED
        default:
          return unreachable(value.kind, "games store: a value of Train Snake of unknown kind")
      }
    },

    /** Stores a game of Solitaire, and returns the `GameWriteKind` of the write. */
    storeSolitaire({value, finish}) {
      const write = settings.writeSolitaireGame(value)
      note({finish, isBehind: write === GameWriteKind.behind})
      return write
    },

    /** Stores a run of Blackjack, and returns the `RunWriteKind` of the write. */
    storeBlackjack({value, finish}) {
      const write = settings.writeBlackjackRun(value)
      note({finish, isBehind: write === RunWriteKind.behind})
      return write
    }
  })
}

/** The stores of the games over this browser's local storage. */
export const gamesStore = createGamesStore({settings: storedSettings, unsentScores: highScores})
