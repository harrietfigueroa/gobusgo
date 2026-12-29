// The games of the Rust core through their web binding, built into
// priv/static/assets/games/. A game's rules exist in Rust alone, so its cases
// run against this binding and compare no two implementations.

import initialize, * as binding from "../../priv/static/assets/games/gobusgo_games.js"

// The loader fetches the module from beside its own address, which the test
// server serves from the repository.
await initialize()

/** The class of the error every failed assertion of the binding throws. */
export const AssertionError = binding.assertionErrorClass()

/** Sudoku, under the core's names; each constant and set of names, a function of the binding, is read once. */
export const sudoku = Object.freeze({
  PUZZLE_VERSION: binding.sudokuPuzzleVersion(),
  TICK_MS_MAX: binding.sudokuTickMsMax(),
  Level: binding.sudokuLevelNames(),
  AttemptKind: binding.sudokuAttemptKindNames(),
  OutcomeKind: binding.sudokuOutcomeKindNames(),
  Phase: binding.sudokuPhaseNames(),
  PlayRefusal: binding.sudokuPlayRefusalNames(),
  StoredRefusal: binding.sudokuStoredRefusalNames(),
  startSearch: binding.sudokuStartSearch,
  attemptPuzzle: binding.sudokuAttemptPuzzle,
  newGame: binding.sudokuNewGame,
  readStored: binding.sudokuReadStored,
  phase: binding.sudokuPhase,
  repeatedCells: binding.sudokuRepeatedCells,
  resume: binding.sudokuResume,
  tick: binding.sudokuTick,
  pause: binding.sudokuPause,
  enterDigit: binding.sudokuEnterDigit,
  toggleNote: binding.sudokuToggleNote,
  erase: binding.sudokuErase,
  undo: binding.sudokuUndo
})

/** Train Snake, under the core's names, read as Sudoku is. */
export const trainSnake = Object.freeze({
  BOARD_SIDE: binding.trainSnakeBoardSide(),
  Heading: binding.trainSnakeHeadingNames(),
  PhaseKind: binding.trainSnakePhaseKindNames(),
  Ending: binding.trainSnakeEndingNames(),
  OutcomeKind: binding.trainSnakeOutcomeKindNames(),
  PlayRefusal: binding.trainSnakePlayRefusalNames(),
  newRun: binding.trainSnakeNewRun,
  heading: binding.trainSnakeHeading,
  riderCount: binding.trainSnakeRiderCount,
  stepIntervalMs: binding.trainSnakeStepIntervalMs,
  previousTrain: binding.trainSnakePreviousTrain,
  turn: binding.trainSnakeTurn,
  tick: binding.trainSnakeTick,
  pause: binding.trainSnakePause,
  resume: binding.trainSnakeResume
})

/** Solitaire, under the core's names, read as Sudoku is. */
export const solitaire = Object.freeze({
  ATTEMPT_COUNT_MAX: binding.solitaireAttemptCountMax(),
  RANK_COUNT: binding.solitaireRankCount(),
  TICK_MS_MAX: binding.solitaireTickMsMax(),
  AttemptKind: binding.solitaireAttemptKindNames(),
  MoveKind: binding.solitaireMoveKindNames(),
  OutcomeKind: binding.solitaireOutcomeKindNames(),
  Phase: binding.solitairePhaseNames(),
  PileKind: binding.solitairePileKindNames(),
  PlayRefusal: binding.solitairePlayRefusalNames(),
  StoredRefusal: binding.solitaireStoredRefusalNames(),
  Suit: binding.solitaireSuitNames(),
  attemptDeal: binding.solitaireAttemptDeal,
  newGame: binding.solitaireNewGame,
  readStored: binding.solitaireReadStored,
  phase: binding.solitairePhase,
  piles: binding.solitairePiles,
  liftableCards: binding.solitaireLiftableCards,
  play: binding.solitairePlay,
  undo: binding.solitaireUndo,
  tick: binding.solitaireTick,
  pause: binding.solitairePause,
  resume: binding.solitaireResume
})

/** Blackjack, under the core's names, read as Sudoku is. */
export const blackjack = Object.freeze({
  BETS: binding.blackjackBets(),
  HAND_COUNT_MAX: binding.blackjackHandCountMax(),
  Action: binding.blackjackActionNames(),
  OutcomeKind: binding.blackjackOutcomeKindNames(),
  Phase: binding.blackjackPhaseNames(),
  PlayRefusal: binding.blackjackPlayRefusalNames(),
  ResultKind: binding.blackjackResultKindNames(),
  StoredRefusal: binding.blackjackStoredRefusalNames(),
  newRun: binding.blackjackNewRun,
  readStored: binding.blackjackReadStored,
  deal: binding.blackjackDeal,
  play: binding.blackjackPlay,
  table: binding.blackjackTable
})
