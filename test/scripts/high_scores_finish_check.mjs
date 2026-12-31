// Checks how a game's end reaches the scores a browser keeps, over the rules of
// the core through the games' WebAssembly binding. Each page here has the
// sessions of the games' worker behind the page's own link to it, a clock and
// timers moved by hand, and a storage that pages can share, and answers what a
// session sends to store as the game's view does. Each game starts a step from its
// end, from records and boards made here, and the check compares the finish that
// is kept: once through a reload, a second window, a write that is behind, a
// worker started again, and a page closed early, and never for a game that was
// over before. It compares the key by which a finished game is drawn too, which is
// that of its finish, in whichever session draws it. Run it after `mix gobusgo.assets.core` with
// `node test/scripts/high_scores_finish_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual, fail, match, notStrictEqual, ok, strictEqual, throws} from "node:assert/strict"
import {readFileSync} from "node:fs"
import {RUN_RECORD_VERSION, RunWriteKind} from "../../assets/js/blackjack_progress.js"
import {blackjackGame} from "../../assets/js/blackjack_session.js"
import {AssertionError} from "../../assets/js/core/assert.js"
import {finishOf} from "../../assets/js/game_finish.js"
import {createGamesLink} from "../../assets/js/games_link.js"
import {
  AnswerKind,
  BlackjackActionKind,
  BlackjackMove,
  BlackjackStateKind,
  CardSuit,
  FinishKind,
  GameName,
  HighScoreList,
  SolitaireActionKind,
  SolitaireMoveKind,
  SolitairePhase,
  SolitairePileKind,
  SudokuActionKind,
  SudokuLevel,
  SudokuPhase,
  TRAIN_SNAKE_BOARD_SIDE,
  TrainSnakeActionKind,
  TrainSnakeHeading,
  TrainSnakeStateKind
} from "../../assets/js/games_messages.js"
import {BestWriteKind, createGamesStore} from "../../assets/js/games_store.js"
import {createWorkerSessions} from "../../assets/js/games_worker_sessions.js"
import {openUnsentScores} from "../../assets/js/high_scores_unsent.js"
import {cardsOf, textOfCards} from "../../assets/js/playing_card_record_text.js"
import {numbersOf, textOfNumbers} from "../../assets/js/record_digits.js"
import {GameWriteKind, NO_AGREEMENT, RECORD_VERSION} from "../../assets/js/solitaire_progress.js"
import {textOfMoves} from "../../assets/js/solitaire_record_text.js"
import {solitaireGame} from "../../assets/js/solitaire_session.js"
import {RetiredStorageKey, StorageKey, openStoredSettings} from "../../assets/js/stored_settings.js"
import {ProgressChangeKind} from "../../assets/js/sudoku_progress.js"
import {sudokuGame} from "../../assets/js/sudoku_session.js"
import {trainSnakeGame} from "../../assets/js/train_snake_session.js"
import * as binding from "../../priv/static/assets/games/gobusgo_games.js"

const MODULE_URL = new URL("../../priv/static/assets/games/gobusgo_games_bg.wasm", import.meta.url)
const PLAY_URL = new URL("../fixtures/games/sudoku_play.json", import.meta.url)
const DATE = "2026-12-25"
const NEXT_DATE = "2026-12-26"
const CELL_COUNT = 81
const FIRST_SEED = 1
const SOLVED_DIGIT = 1
// A time played whose whole seconds are fewer than its seconds rounded.
const PLAYED_MS = 60_400
const PLAYED_ON_MS = 1_500
const PLAYED_SECONDS = 61
const RIDERS_BEST = 90
const HIGH_NUMBER = 9_000_000
const SEED_COUNT_MAX = 500
const WAKE_COUNT_MAX = 500
const MESSAGE_COUNT_MAX = 500
const ACTION_COUNT_MAX = 200
const COLUMN_COUNT = 7
const ENTRY_ID_LENGTH = 32
const LATER_VERSION = 2
const CHANGE_COUNT = 3
const CHANGE_COUNT_AHEAD = 40
const RIDER_DISTANCE = 2
const TRAIN_CELL_MS_MAX = 200
const DAMAGE_SHOWN_LENGTH = 20
const LAST_INDEX = -1
const LAST_TWO_INDEX = -2
const SECOND_NUMBER = 2
const FRACTION = 1.5
const BELOW_ZERO = -1

const module = readFileSync(MODULE_URL)
binding.initSync({module})
const {starts} = JSON.parse(readFileSync(PLAY_URL, "utf8"))
const wonDeal = binding.solitaireAttemptDeal(FIRST_SEED)

// Storage that pages share. A key with no value is held as null, which is what
// Storage answers for it, and `blockedKey` is one whose every call throws.
// https://html.spec.whatwg.org/multipage/webstorage.html#dom-storage-getitem — checked 2026-12-30
class SharedStorage {
  constructor(entries = {}) {
    this.blockedKey = null
    this.values = new Map()

    for (const key of [...Object.values(StorageKey), ...Object.values(RetiredStorageKey)]) {
      this.values.set(key, null)
    }

    for (const [key, text] of Object.entries(entries)) {
      this.values.set(key, text)
    }
  }

  guard(key) {
    if (key === this.blockedKey) {
      throw new Error("storage blocked")
    }
  }

  getItem(key) {
    this.guard(key)
    return this.values.get(key)
  }

  setItem(key, text) {
    this.guard(key)
    this.values.set(key, text)
  }

  removeItem(key) {
    this.guard(key)
    this.values.set(key, null)
  }

  copy() {
    return new SharedStorage(Object.fromEntries(this.values))
  }
}

function never(name) {
  return () => fail(`${name} is drawn`)
}

let entryNumber = 0

function drawEntryId() {
  entryNumber += 1
  return String(entryNumber).padStart(ENTRY_ID_LENGTH, "0")
}

let runNumber = 0

function drawRunId() {
  runNumber += 1
  return `run ${runNumber}`
}

function byTime([, first], [, second]) {
  return first.atMs - second.atMs
}

// A page over `storage` with one session of `name`, whose store is answered as
// the game's view answers it. What the worker says waits until `run`, and its
// timers until `pass`.
function openPage({name, storage, rules = binding, drawSeed = never("a seed")}) {
  const games = {
    [GameName.sudoku]: sudokuGame(rules),
    [GameName.trainSnake]: trainSnakeGame({binding: rules, drawSeed: () => FIRST_SEED, drawRunId}),
    [GameName.solitaire]: solitaireGame(rules, drawSeed),
    [GameName.blackjack]: blackjackGame({binding: rules, drawSeed, drawRunId})
  }
  const clock = {nowMs: 0}
  const timers = new Map()
  const warnings = []
  const writes = []
  const stores = []
  const settings = openStoredSettings({
    storage() {
      if (storage === null) {
        throw new Error("storage blocked")
      }

      return storage
    },
    warn(description) { warnings.push(description) }
  })
  const unsentScores = openUnsentScores({settings, drawEntryId})
  const store = createGamesStore({settings, unsentScores})
  let timerLast = 0
  let number = 0
  let answers = []
  let actCount = 0
  let state = null
  let answered = null
  let session = null
  let failureCount = 0

  function setTimer(callback, delayMs) {
    timerLast += 1
    timers.set(timerLast, {callback, atMs: clock.nowMs + delayMs})
    return timerLast
  }

  function openWorker({answered: hear}) {
    const sessions = createWorkerSessions({
      games,
      post(answer) { answers.push(structuredClone(answer)) },
      now() { return clock.nowMs },
      setTimer,
      clearTimer(timer) { timers.delete(timer) }
    })
    answered = hear
    answers = [{kind: AnswerKind.ready}]
    return {
      post(request) { sessions.receive(structuredClone(request)) },
      terminate() { answers = [] }
    }
  }

  const link = createGamesLink({
    openWorker,
    now() { return clock.nowMs },
    setTimer,
    clearTimer(timer) { timers.delete(timer) },
    reportFailure({err}) { warnings.push(err.message) }
  })

  const readers = {
    [GameName.sudoku]: () => ({stored: settings.readSudokuProgress()}),
    [GameName.trainSnake]: () => ({bestRiderCount: settings.readTrainSnakeBest()}),
    [GameName.solitaire]: () => ({stored: settings.readSolitaireGame()}),
    [GameName.blackjack]: () => ({stored: settings.readBlackjackRun()})
  }

  function act(action) {
    number += 1
    actCount += 1
    session.act({number, ...readers[name](), ...action})
  }

  const storing = {
    [GameName.sudoku](answer) {
      const change = store.storeSudoku(answer)
      writes.push(change)

      if (change === ProgressChangeKind.behind) {
        act({kind: SudokuActionKind.reopen, date: answer.value.date})
      }
    },
    [GameName.trainSnake](answer) {
      const write = store.storeTrainSnake(answer)
      writes.push(write)

      if (write.kind === BestWriteKind.outdone) {
        act({kind: TrainSnakeActionKind.reopen, bestRiderCount: write.bestRiderCount})
      }
    },
    [GameName.solitaire](answer) {
      const write = store.storeSolitaire(answer)
      writes.push(write)

      if (write === GameWriteKind.behind) {
        act({kind: SolitaireActionKind.catchUp})
      }
    },
    [GameName.blackjack](answer) {
      const write = store.storeBlackjack(answer)
      writes.push(write)

      if (write === RunWriteKind.behind) {
        act({kind: BlackjackActionKind.takeStored})
      }
    }
  }

  function start() {
    number += 1
    session = link.start({
      game: name,
      options: {number, date: DATE, level: SudokuLevel.easy, ...readers[name]()},
      onState(next) { state = next },
      onStore(answer) {
        stores.push(answer)
        storing[name](answer)
      },
      onFailure() { failureCount += 1 }
    })
  }

  function run() {
    for (let count = 0; count < MESSAGE_COUNT_MAX; count += 1) {
      if (answers.length === 0) {
        return
      }

      answered(answers.shift())
    }

    fail("the page and its worker go on answering each other")
  }

  // Lets `ms` go by, every timer at its time.
  function pass(ms) {
    const untilMs = clock.nowMs + ms

    for (let count = 0; count < WAKE_COUNT_MAX; count += 1) {
      const due = Array.from(timers).filter(([, {atMs}]) => atMs <= untilMs)
      due.sort(byTime)

      if (due.length === 0) {
        clock.nowMs = untilMs
        run()
        return
      }

      const [[timer, {callback, atMs}]] = due
      timers.delete(timer)
      clock.nowMs = Math.max(clock.nowMs, atMs)
      callback()
      run()
    }

    fail("the timers go on past their bound")
  }

  start()
  run()

  return {
    settings,
    unsentScores,
    warnings,
    writes,
    stores,
    run,
    pass,
    // Sends an action, and hears what comes of it.
    act(action) {
      act(action)
      run()
    },
    // Sends an action whose answers stay on their way.
    actUnheard(action) { act(action) },
    // The worker is given up, with every answer under way, and another started.
    startWorkerAgain() {
      answered({kind: AnswerKind.failed, err: {message: "stopped", stack: ""}})
      strictEqual(failureCount, 1, "the page is told of the worker's end")
      start()
      run()
    },
    destroy() { session.destroy() },
    actCount() { return actCount },
    state() { return state }
  }
}

// The scores a page would read, by a page of its own over `storage`.
function keptIn(storage) {
  const settings = openStoredSettings({storage: () => storage, warn(description) { fail(description) }})
  return settings.readHighScores()
}

function openIn(storage, list) {
  return keptIn(storage).unsent[list].open
}

function assertNothingNoted({page, storage, name}) {
  strictEqual(storage.getItem(StorageKey.highScores), null, `${name}: no finish is kept`)

  for (const {finish} of page.stores) {
    deepStrictEqual(finish, {kind: FinishKind.none}, `${name}: and none is sent`)
  }
}

// Sudoku: a board that lacks one digit, a 1 in the first cell.
function cellsOf(rows) {
  return Array.from(rows.join(""), Number)
}

function sudokuRecord({digits = cellsOf(starts.oneCellLeft.digits), changeCount = CHANGE_COUNT, isSolved = false} = {}) {
  return {
    puzzleVersion: binding.sudokuPuzzleVersion(),
    givens: cellsOf(starts.oneCellLeft.givens),
    digits,
    notes: new Array(CELL_COUNT).fill(0),
    history: [],
    changeCount,
    elapsedMs: PLAYED_MS,
    isSolved
  }
}

function solvedSudokuRecord(changeCount) {
  const digits = cellsOf(starts.oneCellLeft.digits).with(0, SOLVED_DIGIT)
  return sudokuRecord({digits, changeCount, isSolved: true})
}

function sudokuText({level = SudokuLevel.easy, date = DATE, record = sudokuRecord()} = {}) {
  return JSON.stringify({date, levels: {[level]: record}})
}

const LAST_DIGIT = Object.freeze({kind: SudokuActionKind.enterDigit, cell: 0, digit: SOLVED_DIGIT})

// Solitaire: the first deal with every move but the last of a win.
function solitaireRecord({codes = wonDeal.solution.slice(0, LAST_INDEX), dealNumber = 1, isWon = false, deal = textOfCards(wonDeal.deal)} = {}) {
  return {version: RECORD_VERSION, dealNumber, deal, moves: textOfMoves(codes), revision: codes.length, elapsedMs: PLAYED_MS, isWon}
}

function lastMoveCandidates() {
  const moves = []

  for (const suit of Object.values(CardSuit)) {
    const target = {kind: SolitairePileKind.foundation, suit}
    moves.push({kind: SolitaireMoveKind.carry, source: {kind: SolitairePileKind.waste}, target})

    for (let column = 0; column < COLUMN_COUNT; column += 1) {
      moves.push({kind: SolitaireMoveKind.carry, source: {kind: SolitairePileKind.column, column, cardCount: 1}, target})
    }
  }

  return moves
}

// The move that wins the game of `solitaireRecord`, which the rules tell.
function winningMove() {
  const moves = Array.from(wonDeal.solution.slice(0, LAST_INDEX))
  const {game} = binding.solitaireReadStored({deal: Array.from(wonDeal.deal), moves, elapsedMs: PLAYED_MS})
  const {game: running} = binding.solitaireResume(game, 0)

  for (const move of lastMoveCandidates()) {
    const outcome = binding.solitairePlay(running, {move, nowMs: 0})
    const isWin = outcome.kind === binding.solitaireOutcomeKindNames().accepted && binding.solitairePhase(outcome.game) === SolitairePhase.won

    if (isWin) {
      return {kind: SolitaireActionKind.play, move}
    }
  }

  return fail("no move wins the game")
}

const WINNING_MOVE = winningMove()

// Blackjack: a run played at the lowest bet and standing on every hand, which
// `chooses` picks by its chips, as the record before its last move and after it.
function blackjackRun({bet, isWanted}) {
  const {over} = binding.blackjackPhaseNames()

  for (let seed = 1; seed < SEED_COUNT_MAX; seed += 1) {
    let run = binding.blackjackNewRun()
    let before = null

    for (let count = 0; count < ACTION_COUNT_MAX; count += 1) {
      const {phase, chips} = binding.blackjackTable(run)

      if (phase === over) {
        const isFound = before !== null && isWanted(chips)

        if (isFound) {
          return {before: blackjackRecord(before), after: blackjackRecord(run), chips}
        }

        break
      }

      if (phase === binding.blackjackPhaseNames().playing) {
        before = run
        run = binding.blackjackPlay(run, BlackjackMove.stand).run
      } else {
        before = null
        run = binding.blackjackDeal(run, {bet, seed: seed * ACTION_COUNT_MAX + count}).run
      }
    }
  }

  return fail("no run ends as the case needs")
}

function blackjackRecord({handNumber, chipsBefore, hand: {bet, shoe, actions}}) {
  return {version: RUN_RECORD_VERSION, runId: "the run", handNumber, chipsBefore, hand: {bet, cards: textOfCards(shoe), actions: textOfNumbers(actions)}}
}

const richRun = blackjackRun({bet: 10, isWanted: (chips) => chips > 0})
const poorRun = blackjackRun({bet: 100, isWanted: (chips) => chips === 0})
const STAND = Object.freeze({kind: BlackjackActionKind.play, move: BlackjackMove.stand})

// Train Snake: a run whose first rider waits two cells ahead of the train, or out
// of its way, and which then goes on to the wall.
function trainRules({isRiderAhead}) {
  function trainSnakeNewRun(seed) {
    const run = binding.trainSnakeNewRun(seed)
    const [front] = run.train

    if (isRiderAhead) {
      return {...run, platform: front + RIDER_DISTANCE}
    }

    return {...run, platform: 0}
  }

  return {...binding, trainSnakeNewRun}
}

const DEPART = Object.freeze({kind: TrainSnakeActionKind.turn, heading: TrainSnakeHeading.right})
const TRAIN_RUN_MS = TRAIN_SNAKE_BOARD_SIDE * TRAIN_CELL_MS_MAX

function trainPage({storage, isRiderAhead = true}) {
  return openPage({name: GameName.trainSnake, storage, rules: trainRules({isRiderAhead})})
}

function runTrain(page) {
  page.act(DEPART)
  page.pass(TRAIN_RUN_MS)
  strictEqual(page.state().kind, TrainSnakeStateKind.over, "the run is over")
}

// The three games a browser keeps, each a step from its end: `end` makes that
// step, `idle` is what a page does with no change of the game, and `finished` is
// what storage holds of a game that is over.
const games = [
  {
    name: GameName.sudoku,
    list: HighScoreList.sudokuEasy,
    key: StorageKey.sudoku,
    inPlay: sudokuText(),
    finished: sudokuText({record: solvedSudokuRecord(CHANGE_COUNT + 1)}),
    // Another window has solved the level with more changes.
    ahead: sudokuText({record: solvedSudokuRecord(CHANGE_COUNT_AHEAD)}),
    begin(page) {
      page.act({kind: SudokuActionKind.resume})
      page.pass(PLAYED_ON_MS)
    },
    last: LAST_DIGIT,
    idle: [{kind: SudokuActionKind.reopen, date: DATE}, {kind: SudokuActionKind.resume}, {kind: SudokuActionKind.pause}, LAST_DIGIT, {kind: SudokuActionKind.undo}],
    isOver: ({phase}) => phase === SudokuPhase.solved,
    finishId: `${DATE} ${SudokuLevel.easy}`,
    score: PLAYED_SECONDS
  },
  {
    name: GameName.solitaire,
    list: HighScoreList.solitaire,
    key: StorageKey.solitaire,
    inPlay: JSON.stringify(solitaireRecord()),
    finished: JSON.stringify(solitaireRecord({codes: wonDeal.solution, isWon: true})),
    // Another window plays a later deal.
    ahead: JSON.stringify(solitaireRecord({dealNumber: 2, codes: wonDeal.solution.slice(0, 1)})),
    begin(page) {
      page.act({kind: SolitaireActionKind.resume})
      page.pass(PLAYED_ON_MS)
    },
    last: WINNING_MOVE,
    idle: [{kind: SolitaireActionKind.catchUp}, {kind: SolitaireActionKind.resume}, {kind: SolitaireActionKind.pause}, {kind: SolitaireActionKind.undo}, WINNING_MOVE],
    isOver: ({phase}) => phase === SolitairePhase.won,
    finishId: textOfCards(wonDeal.deal),
    score: PLAYED_SECONDS
  },
  {
    name: GameName.blackjack,
    list: HighScoreList.blackjack,
    key: StorageKey.blackjack,
    inPlay: JSON.stringify(richRun.before),
    finished: JSON.stringify(richRun.after),
    // Another window has begun another run.
    ahead: JSON.stringify({...richRun.before, runId: "another run"}),
    begin: beginAtOnce,
    last: STAND,
    idle: [{kind: BlackjackActionKind.reopen}, STAND, {kind: BlackjackActionKind.deal, bet: 10}, {kind: BlackjackActionKind.takeStored}],
    isOver: ({kind}) => kind === BlackjackStateKind.over,
    finishId: "the run",
    score: richRun.chips
  }
]

function drawAnySeed() {
  return FIRST_SEED
}

function beginAtOnce(page) {
  const isEnded = page.stores.some(isFinishStore)
  strictEqual(isEnded, false, "a game with no clock is still in play")
}

function isFinishStore({finish}) {
  return finish.kind === FinishKind.finished
}

function isOutdoneWrite({kind}) {
  return kind === BestWriteKind.outdone
}

for (const game of games) {
  const {name, list, key, inPlay, finished, ahead, begin, last, idle, isOver, finishId, score} = game

  function pageOver(storage) {
    return openPage({name, storage, drawSeed: drawAnySeed})
  }

  function assertOver({page: shown, text}) {
    const state = shown.state()
    strictEqual(isOver(state), true, text)
  }

  function idleOn(page) {
    for (const action of idle) {
      page.act(action)
    }

    page.pass(PLAYED_ON_MS)
  }

  // The game's end, which is a game in play as the release is made too.
  const storage = new SharedStorage({[key]: inPlay})
  const page = pageOver(storage)
  begin(page)
  assertNothingNoted({page, storage, name: `${name} in play`})
  const inPlayState = page.state()
  strictEqual(Object.hasOwn(inPlayState, "finishKey"), false, `${name}: a game in play is drawn with no finish key`)
  page.act(last)
  assertOver({page: page, text: `${name}: the last move ends the game`})
  const open = openIn(storage, list)
  match(open.entryId, /^\d{32}$/, `${name}: the finish has an entry id`)
  deepStrictEqual(open, {finishId, entryId: open.entryId, score}, `${name}: the end is kept once, with its score`)
  deepStrictEqual(keptIn(storage).noted[list], [finishId], `${name}: and its id is noted`)
  notStrictEqual(storage.getItem(key), inPlay, `${name}: beside the game itself`)
  const endStore = page.stores[page.stores.length - 1]
  deepStrictEqual(endStore.finish, {kind: FinishKind.finished, finishId, list, score}, `${name}: the worker says so with what it stores`)
  const keptText = storage.getItem(StorageKey.highScores)

  function assertKeyDrawn({page: shown, text}) {
    deepStrictEqual(shown.state().finishKey, {list, finishId}, text)
  }

  function assertKeptAsBefore(text) {
    strictEqual(storage.getItem(StorageKey.highScores), keptText, text)
  }

  // The same page, a page loaded again, and the page's worker started again.
  idleOn(page)
  assertKeptAsBefore(`${name}: a finished game that is opened again is no news`)
  assertKeyDrawn({page, text: `${name}: it is drawn with the key of its finish`})
  const reloaded = pageOver(storage)
  assertOver({page: reloaded, text: `${name}: a page loaded again draws the finished game`})
  idleOn(reloaded)
  assertKeptAsBefore(`${name}: and it is no news there`)
  assertKeyDrawn({page: reloaded, text: `${name}: by the same key there`})
  page.startWorkerAgain()
  idleOn(page)
  assertKeptAsBefore(`${name}: nor to another worker`)

  // Two windows on the same game, both at its last move.
  {
    const shared = new SharedStorage({[key]: inPlay})
    const first = pageOver(shared)
    const second = pageOver(shared)
    begin(first)
    begin(second)
    second.pass(PLAYED_ON_MS)
    first.actUnheard(last)
    second.actUnheard(last)
    first.run()
    second.run()
    strictEqual(openIn(shared, list).score, score, `${name}: two windows that end one game keep the first one's score`)
    deepStrictEqual(keptIn(shared).noted[list], [finishId], `${name}: once`)
  }

  // Another window is ahead as this one ends its game.
  {
    const shared = new SharedStorage({[key]: inPlay})
    const late = pageOver(shared)
    begin(late)
    late.actUnheard(last)
    shared.setItem(key, ahead)
    late.run()
    ok(late.writes.includes("behind"), `${name}: the write is behind`)
    strictEqual(shared.getItem(StorageKey.highScores), null, `${name}: an end that is not stored is not kept`)
  }

  // The worker stops with the end on its way, and the rider ends the game again.
  {
    const shared = new SharedStorage({[key]: inPlay})
    const stopped = pageOver(shared)
    begin(stopped)
    stopped.actUnheard(last)
    stopped.startWorkerAgain()
    strictEqual(shared.getItem(StorageKey.highScores), null, `${name}: an end that never arrived is not kept`)
    begin(stopped)
    stopped.act(last)
    deepStrictEqual(keptIn(shared).noted[list], [finishId], `${name}: the end of the game played on is`)
  }

  // The page's window closes with the end on its way.
  {
    const shared = new SharedStorage({[key]: inPlay})
    const closing = pageOver(shared)
    begin(closing)
    closing.actUnheard(last)
    closing.destroy()
    closing.run()
    strictEqual(openIn(shared, list).score, score, `${name}: an end is kept though its window is closed`)
  }

  // A game that was over before scores were kept.
  {
    const shared = new SharedStorage({[key]: finished})
    const old = pageOver(shared)
    assertOver({page: old, text: `${name}: a stored finished game is drawn`})
    idleOn(old)
    assertNothingNoted({page: old, storage: shared, name: `${name} over before`})
  }

  // Blocked storage: the page keeps the end for itself, once.
  {
    const shared = new SharedStorage({[key]: inPlay})
    const blocked = pageOver(shared)
    begin(blocked)
    shared.blockedKey = StorageKey.highScores
    blocked.act(last)
    strictEqual(blocked.unsentScores.read()[list].open.score, score, `${name}: with its key blocked, the end is kept in the page`)
    assertOver({page: blocked, text: `${name}: whose game goes on`})
    notStrictEqual(shared.getItem(key), inPlay, `${name}: and is stored`)
  }

  // The game's own key refuses its end, which is an end all the same.
  {
    const shared = new SharedStorage({[key]: inPlay})
    const refused = pageOver(shared)
    begin(refused)
    shared.blockedKey = key
    refused.act(last)
    strictEqual(openIn(shared, list).score, score, `${name}: an end whose game is not stored is kept`)
  }

  // Values of the scores' key that this release cannot read, or not whole.
  for (const damage of ["{", "null", "[]", `{"version":1,"unsent":{"${list}":7},"noted":7}`, "x".repeat(HIGH_NUMBER), `{"version":${LATER_VERSION}}`]) {
    const shared = new SharedStorage({[key]: inPlay, [StorageKey.highScores]: damage})
    const over = pageOver(shared)
    begin(over)
    over.act(last)
    const text = `${name}: over a value such as ${damage.slice(0, DAMAGE_SHOWN_LENGTH)}`
    assertOver({page: over, text: `${text} the game ends`})
    notStrictEqual(shared.getItem(key), inPlay, `${text} it is stored`)
    strictEqual(over.unsentScores.read()[list].open.score, score, `${text} its end is kept`)
    deepStrictEqual(over.warnings, [], `${text} nothing is warned of`)
  }
}

// Each level of Sudoku has a list of its own, and an end of another day is one too.
for (const [level, list] of [
  [SudokuLevel.easy, HighScoreList.sudokuEasy],
  [SudokuLevel.medium, HighScoreList.sudokuMedium],
  [SudokuLevel.hard, HighScoreList.sudokuHard]
]) {
  const storage = new SharedStorage({[StorageKey.sudoku]: sudokuText({level})})
  const page = openPage({name: GameName.sudoku, storage})
  page.act({kind: SudokuActionKind.openLevel, level})
  page.act({kind: SudokuActionKind.resume})
  const nextDay = JSON.stringify({date: NEXT_DATE, levels: {}})
  storage.setItem(StorageKey.sudoku, nextDay)
  page.act(LAST_DIGIT)
  strictEqual(storage.getItem(StorageKey.sudoku), nextDay, `${level}: a window left on a day stores nothing over the next`)
  strictEqual(openIn(storage, list).finishId, `${DATE} ${level}`, `${level}: whose end is kept all the same`)
  deepStrictEqual(page.state().finishKey, {list, finishId: `${DATE} ${level}`}, `${level}: and is drawn by the key of its own list`)
}

// A win whose first write is behind a record that the rules refuse is stored
// over it, and kept then.
{
  const storage = new SharedStorage({[StorageKey.solitaire]: JSON.stringify(solitaireRecord())})
  const page = openPage({name: GameName.solitaire, storage, drawSeed: drawAnySeed})
  const refused = solitaireRecord({dealNumber: HIGH_NUMBER, deal: "?"})
  page.act({kind: SolitaireActionKind.resume})
  storage.setItem(StorageKey.solitaire, JSON.stringify(refused))
  page.act(WINNING_MOVE)
  deepStrictEqual(page.writes.slice(LAST_TWO_INDEX), [GameWriteKind.behind, GameWriteKind.stored], "solitaire: a win goes over a refused record at the second write")
  strictEqual(openIn(storage, HighScoreList.solitaire).finishId, textOfCards(wonDeal.deal), "solitaire: and is kept then")
  page.act({kind: SolitaireActionKind.newDeal, agreed: NO_AGREEMENT})
  page.pass(PLAYED_ON_MS)
  const dealtText = storage.getItem(StorageKey.solitaire)
  strictEqual(JSON.parse(dealtText).dealNumber, SECOND_NUMBER, "solitaire: the deal after it is stored")
  deepStrictEqual(keptIn(storage).noted[HighScoreList.solitaire].length, 1, "solitaire: once")
}

// A run whose last write is behind a record that the rules refuse is stored over
// it, and its end kept then.
{
  const storage = new SharedStorage({[StorageKey.blackjack]: JSON.stringify(richRun.before)})
  const page = openPage({name: GameName.blackjack, storage})
  page.actUnheard(STAND)
  storage.setItem(StorageKey.blackjack, JSON.stringify({...richRun.before, runId: "another run", handNumber: HIGH_NUMBER}))
  page.run()
  deepStrictEqual(page.writes, [RunWriteKind.behind, RunWriteKind.stored], "blackjack: a run goes over a refused record at the second write")
  strictEqual(openIn(storage, HighScoreList.blackjack).score, richRun.chips, "blackjack: and its end is kept then")
}

// A finished game read from storage is stored again over a record that the rules
// refuse, and is no news then either.
for (const {name, key, finished, refused, action} of [
  {
    name: GameName.solitaire,
    key: StorageKey.solitaire,
    finished: solitaireRecord({codes: wonDeal.solution, isWon: true}),
    refused: solitaireRecord({dealNumber: HIGH_NUMBER, deal: "?"}),
    action: {kind: SolitaireActionKind.catchUp}
  },
  {
    name: GameName.blackjack,
    key: StorageKey.blackjack,
    finished: richRun.after,
    refused: {...richRun.before, runId: "another run", handNumber: HIGH_NUMBER},
    action: {kind: BlackjackActionKind.takeStored}
  }
]) {
  const storage = new SharedStorage({[key]: JSON.stringify(finished)})
  const page = openPage({name, storage, drawSeed: drawAnySeed})
  storage.setItem(key, JSON.stringify(refused))
  page.act(action)
  strictEqual(page.stores.length, 1, `${name}: a finished game goes over a refused record`)
  assertNothingNoted({page, storage, name: `${name} stored again`})
}

// A run that is broke has no score, though it is stored as any other, and the run
// after it has an end of its own.
{
  const storage = new SharedStorage({[StorageKey.blackjack]: JSON.stringify(poorRun.before)})
  const page = openPage({name: GameName.blackjack, storage})
  page.act(STAND)
  deepStrictEqual([page.state().kind, page.state().chips], [BlackjackStateKind.over, 0], "blackjack: a run ends with no chips")
  assertNothingNoted({page, storage, name: "blackjack with no chips"})
  deepStrictEqual(page.state().finishKey, {list: HighScoreList.blackjack, finishId: "the run"}, "blackjack: and is drawn with its key all the same")
  const text = storage.getItem(StorageKey.blackjack)
  deepStrictEqual(JSON.parse(text), poorRun.after, "blackjack: and is stored")
  ok(numbersOf(poorRun.after.hand.actions).length > 0 && cardsOf(poorRun.after.hand.cards).length > 0, "blackjack: the run here was played")
}

// Train Snake: a run's end is kept whether it beat the best run or not, and
// leaves the session and the best run as they are.
for (const {name, bestText, bestAfter} of [
  {name: "the best run", bestText: null, bestAfter: null},
  {name: "a run that is not the best", bestText: String(RIDERS_BEST), bestAfter: String(RIDERS_BEST)}
]) {
  const storage = new SharedStorage({[StorageKey.trainSnakeBest]: bestText})
  const page = trainPage({storage})
  runTrain(page)
  const {riderCount} = page.state()
  ok(riderCount > 0, `${name}: riders boarded`)
  const {finishId, score} = openIn(storage, HighScoreList.trainSnake)
  strictEqual(score, riderCount, `${name}: its riders are kept as its score`)
  strictEqual(page.actCount(), 1, `${name}: the end asks nothing more of the session`)
  const last = page.stores[page.stores.length - 1]
  deepStrictEqual(last, {value: {kind: "none"}, finish: {kind: FinishKind.finished, finishId, list: HighScoreList.trainSnake, score}}, `${name}: the end is a value that holds the finish alone`)
  strictEqual(page.stores.filter(isFinishStore).length, 1, `${name}: sent once`)
  const finishKey = {list: HighScoreList.trainSnake, finishId}
  deepStrictEqual(page.state().finishKey, finishKey, `${name}: and drawn by its key`)

  if (bestAfter === null) {
    strictEqual(storage.getItem(StorageKey.trainSnakeBest), String(riderCount), `${name}: the best run is stored as it was`)
  } else {
    strictEqual(storage.getItem(StorageKey.trainSnakeBest), bestAfter, `${name}: the best run stays`)
  }

  page.act({kind: TrainSnakeActionKind.reopen})
  page.act(DEPART)
  deepStrictEqual(keptIn(storage).noted[HighScoreList.trainSnake], [finishId], `${name}: a run that is opened again is no news`)
  deepStrictEqual(page.state().finishKey, finishKey, `${name}: and keeps its key`)
  page.act({kind: TrainSnakeActionKind.newRun})
  const inPlayState = page.state()
  strictEqual(Object.hasOwn(inPlayState, "finishKey"), false, `${name}: a run in play is drawn with none`)
  runTrain(page)
  const ids = keptIn(storage).noted[HighScoreList.trainSnake]
  strictEqual(new Set(ids).size, SECOND_NUMBER, `${name}: the run after it is another`)
}

// Another window's best run is stored as this one runs: the riders are outdone,
// the session is told, and the end still asks nothing of it.
{
  const storage = new SharedStorage()
  const page = trainPage({storage})
  storage.setItem(StorageKey.trainSnakeBest, String(RIDERS_BEST))
  runTrain(page)
  const isOutdone = page.writes.some(isOutdoneWrite)
  ok(isOutdone, "train: a rider is compared with the best run")
  strictEqual(page.writes[page.writes.length - 1].kind, BestWriteKind.settled, "train: and the end is not")
  strictEqual(page.actCount(), SECOND_NUMBER, "train: so the session is opened again once, for the rider")
  strictEqual(openIn(storage, HighScoreList.trainSnake).score, page.state().riderCount, "train: and the end is kept")
}

// No rider, no score.
{
  const storage = new SharedStorage()
  const page = trainPage({storage, isRiderAhead: false})
  runTrain(page)
  strictEqual(page.state().riderCount, 0, "train: a run ends with no rider")
  assertNothingNoted({page, storage, name: "train with no rider"})
  strictEqual(page.state().finishKey.list, HighScoreList.trainSnake, "train: which is drawn with a key all the same")
  deepStrictEqual(page.stores, [], "train: and nothing is sent to store")
}

// A finish is of a whole number, and of one.
{
  const finish = {finishId: "a finish", list: HighScoreList.trainSnake}
  deepStrictEqual(finishOf({...finish, score: 1}), {kind: FinishKind.finished, ...finish, score: 1}, "one is a score")
  deepStrictEqual(finishOf({...finish, score: 0}), {kind: FinishKind.none}, "zero is none")

  for (const score of [FRACTION, BELOW_ZERO, "7", null]) {
    throws(() => finishOf({...finish, score}), AssertionError, `a score of ${String(score)}`)
  }
}

console.log("high scores finish: all cases pass")
