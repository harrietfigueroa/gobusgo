// What the page and the games' worker say to each other. Every message is a
// plain object keyed by `kind`, and every one about a game carries the
// `game` and its `session`, a number no other session has, so an answer for
// a session that has ended is known by its number.
//
// A game defines what its own `options`, `action`, `state`, and `value`
// hold; Sudoku's, Train Snake's, and then Solitaire's and Blackjack's are at the
// end, the last two after the cards.
//
// A time never crosses as a reading of a clock. The worker's clock and the
// page's each count from their own start, and the time origins they give do
// not tell the two apart once the computer has slept between the starts, since
// most browsers stop the clock while it does. So a state says how long ago
// something was when it was sent, and the page takes that from its own clock as
// the state arrives. What it places is late by as long as the message waited
// for the page's thread.
// https://developer.mozilla.org/en-US/docs/Web/API/Performance/timeOrigin — checked 2026-12-27

/** The games the worker plays, by the name a page registers each under. */
export const GameName = Object.freeze({sudoku: "sudoku", trainSnake: "train-snake", solitaire: "solitaire", blackjack: "blackjack"})

/**
 * What the page sends:
 *
 * - `{kind: load, moduleAddress}`, once and first: the address of the games'
 *   WebAssembly module.
 * - `{kind: start, game, session, options}`: starts a session.
 * - `{kind: act, game, session, action}`: what the rider did in it.
 * - `{kind: end, game, session}`: ends it.
 */
export const RequestKind = Object.freeze({load: "load", start: "start", act: "act", end: "end"})

/**
 * What the worker answers:
 *
 * - `{kind: ready}`, once: the module is loaded.
 * - `{kind: state, game, session, state}`: the state to draw.
 * - `{kind: store, game, session, value, finish}`: what to store of the session,
 *   and the finish of its game, of a `FinishKind`.
 * - `{kind: ended, game, session}`: the session has ended, after every other
 *   answer of it.
 * - `{kind: received}`: one start, act, or end is handled, after its answers.
 * - `{kind: failed, err: {message, stack}}`: the worker cannot go on.
 */
export const AnswerKind = Object.freeze({ready: "ready", state: "state", store: "store", ended: "ended", received: "received", failed: "failed"})

/** The longest a session waits for its first state, the worker's start and the module's fetch included. */
export const GAME_START_MS_MAX = 10 * 1000

/** The longest the worker is kept for the last session's end, which delivers what that session stored last. */
export const GAME_END_MS_MAX = 2 * 1000

/**
 * The longest a worker that is ready leaves the oldest of the messages sent to
 * it unanswered. A message waits for the task under way, one attempt at a puzzle
 * or at a deal at most, and then for its own.
 */
export const GAME_ANSWER_MS_MAX = 5 * 1000

/** The high score lists, under the names the server gives them. */
export const HighScoreList = Object.freeze({
  sudokuEasy: "sudoku-easy",
  sudokuMedium: "sudoku-medium",
  sudokuHard: "sudoku-hard",
  trainSnake: "train-snake",
  solitaire: "solitaire",
  blackjack: "blackjack"
})

/**
 * Whether the game of a store answer ended in its session with a score: `{kind:
 * none}`, or `{kind: finished, finishId, list, score}`. The score is a whole number
 * from 1, of seconds, riders, or chips, in the `HighScoreList` it is for, and the
 * `finishId` is a text that no other game of that list has. Every value stored of
 * the game from its end on has its finish, and a game that storage held over has
 * none.
 *
 * Every state of a game that is over has a `finishKey`, the `{list, finishId}` of
 * its finish, whichever session it ended in and whether it came to a score or not. A
 * state of a game in play has none.
 */
export const FinishKind = Object.freeze({none: "none", finished: "finished"})

/** Sudoku's levels, under the core's names. */
export const SudokuLevel = Object.freeze({easy: "easy", medium: "medium", hard: "hard"})

/** Whether a Sudoku game is running, paused, or solved, under the core's names. */
export const SudokuPhase = Object.freeze({running: "running", paused: "paused", solved: "solved"})

/**
 * What a rider does in a Sudoku session, whose start takes
 * `{date, level, stored}`: the rider's date, `YYYY-MM-DD`, the level to
 * open, and the value read from storage, whatever it holds.
 *
 * - `{kind: reopen, date, stored}`: draws the open level again. Another date
 *   than the session's starts that date's puzzles at the same level.
 * - `{kind: openLevel, level, stored}`: leaves the open level, its clock
 *   stopped, for another.
 * - `{kind: resume, stored}` and `{kind: pause}`: start and stop the clock.
 * - `{kind: enterDigit, cell, digit}` and `{kind: toggleNote, cell, digit}`.
 * - `{kind: erase, cell}` and `{kind: undo}`.
 *
 * Each `stored` is the value storage holds at that moment. Where its record
 * of the level is ahead of the session's game, that record is played on.
 */
export const SudokuActionKind = Object.freeze({
  reopen: "reopen",
  openLevel: "openLevel",
  resume: "resume",
  pause: "pause",
  enterDigit: "enterDigit",
  toggleNote: "toggleNote",
  erase: "erase",
  undo: "undo"
})

/**
 * What a Sudoku session draws, each with the `date` and `level` it is of:
 *
 * - `preparing`: the puzzle is being made.
 * - `board`: a game, with its `phase`, its `givens`, `digits`, and `notes`,
 *   a number for each of 81 cells, its `repeatedCells`, its `elapsedMs`,
 *   and `canUndo`. A level opens paused, and its clock starts at `resume`. A
 *   solved one has its `finishKey`.
 * - `unavailable`: no puzzle was found for that date and level.
 *
 * Its value to store is `{date, level, record, isOverwriting}`, sent after
 * each change, at each pause of a running clock, and at the tenth whole second
 * a clock shows after the one it was last sent in. A record is
 * `{puzzleVersion, givens, digits, notes, history, changeCount, elapsedMs,
 * isSolved}`, its columns plain arrays and `changeCount` how many entries,
 * erases, and undos made it.
 * `isOverwriting` says that the record storage held of the level is refused by
 * the rules, or says it is solved and is not, so it is written over whatever
 * it says of itself. The value read back is `{date, levels}`, with the record
 * of each level under its name. Whether a game read back is solved is worked
 * out from its digits, and `isSolved` is for a reader that has no rules.
 */
export const SudokuStateKind = Object.freeze({preparing: "preparing", board: "board", unavailable: "unavailable"})

/** How many cells a side of Train Snake's board has, the core's number. A cell is its index, row by row. */
export const TRAIN_SNAKE_BOARD_SIDE = 17

/** The headings a train moves in, under the core's names. */
export const TrainSnakeHeading = Object.freeze({up: "up", down: "down", left: "left", right: "right"})

/** How a run of Train Snake ends, under the core's names: at a wall or the train itself, or with the train on every cell, which wins. */
export const TrainSnakeEnding = Object.freeze({crashed: "crashed", boardFull: "boardFull"})

/**
 * What a rider does in a session of Train Snake, whose start takes
 * `{bestRiderCount}`:
 *
 * - `{kind: turn, heading}`: steers the train, and starts a run that waits.
 * - `{kind: pause}` and `{kind: resume}`.
 * - `{kind: newRun, bestRiderCount}`: a run after one that is over.
 * - `{kind: reopen, bestRiderCount}`: draws the run again, as it is.
 *
 * Each `bestRiderCount` is how many riders the best run in storage has at that
 * moment, a whole number, 0 for none. An action the run's phase refuses
 * changes nothing and is not answered with a state, and neither is a turn of a
 * running train, which its next step shows.
 */
export const TrainSnakeActionKind = Object.freeze({
  turn: "turn",
  pause: "pause",
  resume: "resume",
  newRun: "newRun",
  reopen: "reopen"
})

/**
 * What a session of Train Snake draws, by the phase of its run, under the
 * core's names: `ready`, which waits for a first turn, `running`, `paused`, and
 * `over`. Each holds:
 *
 * - `train`, the cell of each part, the locomotive's first, and
 *   `previousTrain`, the cell each was in before the last step, in the same
 *   order. A car the step added, and every part before the first step, was
 *   where it is.
 * - `heading`, of the last step, and `platform`, the cell where the next rider
 *   waits, `null` on a full board.
 * - `stepIntervalMs`, from the last step to the next, and `stepAgeMs`, from the
 *   last step to the sending of the state, 0 to `stepIntervalMs`. The train is
 *   `stepAgeMs / stepIntervalMs` of the way from `previousTrain` to `train`. In
 *   a `running` or `over` state it goes on from there by the page's clock until
 *   it is in its cells, where it waits for the next state. In a `ready` or
 *   `paused` one it stands there.
 * - `riderCount`, of this run, `bestRiderCount`, of the best run, this one
 *   included, and `isBestRun`, whether this run set it.
 *
 * An `over` state holds the run's `ending` and its `finishKey` too.
 *
 * Its value to store is of a `TrainSnakeValueKind`. The run is never stored.
 */
export const TrainSnakeStateKind = Object.freeze({ready: "ready", running: "running", paused: "paused", over: "over"})

/**
 * What a session of Train Snake has to store: `{kind: best, riderCount}`, at each
 * rider that makes the run the best one the session knows of, and `{kind: none}`,
 * at the end of a run with a rider, whose finish it is sent for.
 */
export const TrainSnakeValueKind = Object.freeze({best: "best", none: "none"})

/**
 * How many cards a suit has, the core's number. A card is a number from 0 to
 * 51: its suit's place in `CardSuit` times this, plus its rank, 0 for the ace.
 */
export const CARD_RANK_COUNT = 13

/** The suits of the cards, under the core's names and in the order of their cards' numbers. */
export const CardSuit = Object.freeze({spades: "spades", hearts: "hearts", clubs: "clubs", diamonds: "diamonds"})

/**
 * The moves of Solitaire, under the core's names: `{kind: turnStock}`,
 * `{kind: turnWasteOver}`, and `{kind: carry, source, target}`, whose ends are
 * piles.
 */
export const SolitaireMoveKind = Object.freeze({turnStock: "turnStock", turnWasteOver: "turnWasteOver", carry: "carry"})

/**
 * The piles cards are carried between, under the core's names:
 * `{kind: waste}`, which is only a source, `{kind: foundation, suit}`, and
 * `{kind: column, column}`, whose `column` is an index from 0. A source column
 * holds `cardCount` too, how many of its last cards are carried.
 */
export const SolitairePileKind = Object.freeze({waste: "waste", foundation: "foundation", column: "column"})

/** Whether a game of Solitaire waits for its first move, runs, is paused, or is won, under the core's names. */
export const SolitairePhase = Object.freeze({ready: "ready", running: "running", paused: "paused", won: "won"})

/**
 * Why a move, an undo, or a new deal is refused: the core's names, `noBoard`,
 * where the session draws no board, and `notAsked`, where a new deal would end a
 * started game that the rider was not asked about.
 */
export const SolitaireRefusal = Object.freeze({
  noBoard: "noBoard",
  notAsked: "notAsked",
  ready: "ready",
  running: "running",
  paused: "paused",
  won: "won",
  emptySource: "emptySource",
  stockLeft: "stockLeft",
  notFaceUp: "notFaceUp",
  samePile: "samePile",
  severalCards: "severalCards",
  otherSuit: "otherSuit",
  notNext: "notNext",
  notKing: "notKing",
  doesNotFollow: "doesNotFollow",
  nothingToUndo: "nothingToUndo",
  historyFull: "historyFull"
})

/**
 * What a rider has agreed to end by a new deal, once asked: nothing, `{kind:
 * none}`, or the started game of one deal, `{kind: deal, dealNumber}`, however
 * far another window has played it since.
 */
export const SolitaireAgreementKind = Object.freeze({none: "none", deal: "deal"})

/**
 * What a rider does in a session of Solitaire, whose start takes
 * `{number, stored}`:
 *
 * - `{kind: play, number, move}` and `{kind: undo, number}`: change the game.
 *   The first change of a game starts its clock.
 * - `{kind: newDeal, number, stored, agreed}`: looks for another deal, also
 *   after a search that found none. The game in play is paused and kept until a
 *   deal is found. `agreed` is of a `SolitaireAgreementKind`, and a started game
 *   that is not won and that it does not name is drawn in place of a search,
 *   the action refused as `notAsked`.
 * - `{kind: pause, number}`: stops the clock, or ends a search for a deal.
 * - `{kind: resume, number, stored}`: starts the clock of a paused game, or
 *   searches again where a deal is still to be found.
 * - `{kind: catchUp, number, stored}`: takes a stored game that is ahead of the
 *   session's, and starts neither a clock nor a search.
 *
 * Each `number` is the page's own, and the `reply` of the one state that answers
 * the start or the action names it.
 *
 * Each `stored` is what storage holds at that moment, `{kind: none}` or
 * `{kind: found, record}`. Where its record is ahead of the session's game, that
 * record is played on, and a search for a deal ends where the record is of a
 * started game that the rider has not agreed to end.
 */
export const SolitaireActionKind = Object.freeze({
  play: "play",
  undo: "undo",
  newDeal: "newDeal",
  pause: "pause",
  resume: "resume",
  catchUp: "catchUp"
})

/**
 * What a session of Solitaire draws:
 *
 * - `dealing`: a deal that can be won is searched for.
 * - `dealPaused`: a pause ended that search, and `resume` starts another.
 * - `unavailable`: the search made every attempt it has and found none.
 * - `board`: a game, with:
 *   - `dealNumber`, which each new deal raises, its `phase`, its `elapsedMs`,
 *     and `canUndo`. A stored game opens paused, and its clock starts at
 *     `resume`.
 *   - `columns`, seven of `{faceDownCount, faceUpCards}`, `waste`,
 *     `stockCount`, and `foundationCounts`, how many cards each suit's
 *     foundation holds from its ace up. Cards are in lists, the top one last.
 *   - `liftableCards`, each card a move can take, with the cards on it: none in
 *     a game that is paused or won.
 *   - `finishKey`, of a won game alone, since its id names every card of the deal.
 *
 * Each holds a `reply`, of a `SolitaireReplyKind`. No state names a card that
 * lies face down.
 *
 * Its value to store is `{record, refused, agreed}`, which is for storage and
 * not for drawing, since a record holds the whole deal. It is sent at a new
 * deal, before the state that draws it, and after the state of each change and
 * of each pause of a running clock. `refused` is what storage held, as it was
 * read, where the rules refuse it, and `{kind: none}` otherwise. `agreed` is
 * that of the last new deal, so the page stores no deal over a started game that
 * the rider was not asked about.
 */
export const SolitaireStateKind = Object.freeze({
  dealing: "dealing",
  dealPaused: "dealPaused",
  unavailable: "unavailable",
  board: "board"
})

/**
 * What a state of Solitaire answers: `{kind: none}` for nothing, as one that the
 * clock or a search sends, `{kind: accepted, number}` for the start or an action
 * that is done, one that had nothing to change among them, or `{kind: refused,
 * number, reason}` for a play, an undo, or a new deal, whose `reason` is of
 * `SolitaireRefusal`.
 */
export const SolitaireReplyKind = Object.freeze({none: "none", accepted: "accepted", refused: "refused"})

/** How many hands a run of Blackjack has, the core's number. */
export const BLACKJACK_HAND_COUNT_MAX = 20

/** What a rider does with a hand of Blackjack, under the core's names. */
export const BlackjackMove = Object.freeze({hit: "hit", stand: "stand", double: "double", split: "split"})

/** How a hand of Blackjack ends, under the core's names: `blackjack` is a natural, which pays 3 to 2. */
export const BlackjackResultKind = Object.freeze({blackjack: "blackjack", won: "won", pushed: "pushed", lost: "lost", bust: "bust"})

/** Why a deal or a move of Blackjack is refused, under the core's names. */
export const BlackjackRefusal = Object.freeze({
  betting: "betting",
  playing: "playing",
  over: "over",
  notCovered: "notCovered",
  notFirstCards: "notFirstCards",
  notPair: "notPair",
  alreadySplit: "alreadySplit"
})

/**
 * What a rider does in a session of Blackjack, whose start takes
 * `{number, stored}`:
 *
 * - `{kind: deal, number, stored, bet}`: deals the next hand.
 * - `{kind: play, number, stored, move}`: makes a `BlackjackMove` on the hand in
 *   play.
 * - `{kind: newRun, number, stored}`: begins another run in place of the one
 *   drawn, which the rider has agreed to end where it is not over.
 * - `{kind: reopen, number, stored}`: draws the run again.
 * - `{kind: takeStored, number, stored}`: follows a write that was `behind`, at
 *   once. The stored run is taken, or where there is none that the rules read,
 *   the session's own is stored.
 *
 * Each `number` is the page's own, and the `reply` of the one state that answers
 * the start or the action names it. After a write that was `behind`, a page draws
 * no state until the one that answers its `takeStored`, since those before it can
 * show a card that was never stored.
 *
 * Each `stored` is what storage holds at that moment, `{kind: none}` or
 * `{kind: found, record}`. Where that is another run, or this one at another
 * point that is not behind the session's, the session takes it and does nothing
 * else.
 */
export const BlackjackActionKind = Object.freeze({
  deal: "deal",
  play: "play",
  newRun: "newRun",
  reopen: "reopen",
  takeStored: "takeStored"
})

/**
 * What a session of Blackjack draws, by the phase of its run, under the core's
 * names: `betting`, which waits for a deal, `playing`, and `over`. Each holds:
 *
 * - `handNumber`, of the hand on the table, from 1, and `chips`, those the rider
 *   holds without those on the table.
 * - `handBet`, the bet the hand was dealt at, or `null` before the first deal.
 * - `riderHands`, each `{cards, total, bet, result}`: none before the first deal,
 *   and two after a split. A `bet` holds a double's second one too. A `result` is
 *   `{kind, netChips}`, of a `BlackjackResultKind`, or `null` while the hand is
 *   open.
 * - `handInPlay`, the index of the hand that takes the next move, or `null`.
 * - `dealer`, `{faceUpCards, total, hasFaceDownCard}`, the total that of the cards
 *   face up.
 * - `bets`, each bet a hand takes, the lowest first, as `{bet, isOffered}`, and
 *   `moves`, those the hand in play takes.
 * - `reply`, of a `BlackjackReplyKind`, and in an `over` state the `finishKey`.
 *
 * No state names the dealer's card that lies face down, or a card not drawn yet.
 *
 * Its value to store is `{record, madeFrom}`, sent before the state that shows
 * it. It is for storage alone, since a record holds the hidden card and every
 * card to come. `madeFrom` is the `stored` of the action the record comes from,
 * so the page writes it over no record that another window has stored since.
 */
export const BlackjackStateKind = Object.freeze({betting: "betting", playing: "playing", over: "over"})

/**
 * What a state of Blackjack answers: `{kind: accepted, number}` for the start or
 * an action that is done, `{kind: refused, number, reason}` for a deal or a move
 * the rules refuse, whose `reason` is of `BlackjackRefusal`, and `{kind:
 * playedElsewhere, number}` for an action in whose place a run that another
 * window stored is taken.
 */
export const BlackjackReplyKind = Object.freeze({accepted: "accepted", refused: "refused", playedElsewhere: "playedElsewhere"})
