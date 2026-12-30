// The games' worker: a module script of its own, which holds every game's
// state and runs every rule and clock, off the page's thread. It loads the
// games' WebAssembly from the address its first message names, says it is
// ready, and then plays what the page asks for.
//
// Whatever fails here, the module's fetch or a rule, is told to the page,
// which ends this worker.

import initialize, * as binding from "../../priv/static/assets/games/gobusgo_games.js"
import {assertCondition} from "#core/assert.js"
import {blackjackGame} from "./blackjack_session.js"
import {AnswerKind, GAME_START_MS_MAX, GameName, RequestKind} from "./games_messages.js"
import {createWorkerSessions} from "./games_worker_sessions.js"
import {solitaireGame} from "./solitaire_session.js"
import {sudokuGame} from "./sudoku_session.js"
import {trainSnakeGame} from "./train_snake_session.js"

const StageKind = Object.freeze({unloaded: "unloaded", loading: "loading", ready: "ready"})
// 128 bits at random, which no two runs of a browser share.
const RUN_ID_NUMBER_COUNT = 4
let stage = Object.freeze({kind: StageKind.unloaded})

function post(answer) {
  self.postMessage(answer)
}

function fail(error) {
  post({kind: AnswerKind.failed, err: {message: error.message, stack: error.stack}})
}

function now() {
  return performance.now()
}

function drawSeed() {
  const [seed] = crypto.getRandomValues(new Uint32Array(1))
  return seed
}

function drawRunId() {
  const numbers = crypto.getRandomValues(new Uint32Array(RUN_ID_NUMBER_COUNT))
  return numbers.join("-")
}

function setTimer(callback, delayMs) {
  function guarded() {
    try {
      callback()
    } catch (error) {
      fail(error)
    }
  }

  return setTimeout(guarded, delayMs)
}

function clearTimer(timer) {
  clearTimeout(timer)
}

async function load(moduleAddress) {
  assertCondition(stage.kind === StageKind.unloaded, "games worker: the module is loaded twice")
  stage = {kind: StageKind.loading}
  const signal = AbortSignal.timeout(GAME_START_MS_MAX)
  // The loader takes the response as it comes, and refuses one that is no success.
  const response = fetch(moduleAddress, {signal})
  await initialize({module_or_path: response})
  const games = {
    [GameName.sudoku]: sudokuGame(binding),
    [GameName.trainSnake]: trainSnakeGame({binding, drawSeed, drawRunId}),
    [GameName.solitaire]: solitaireGame(binding, drawSeed),
    [GameName.blackjack]: blackjackGame({binding, drawSeed, drawRunId})
  }
  stage = {kind: StageKind.ready, sessions: createWorkerSessions({games, post, now, setTimer, clearTimer})}
  post({kind: AnswerKind.ready})
}

async function receive(request) {
  if (request.kind === RequestKind.load) {
    await load(request.moduleAddress)
    return
  }

  assertCondition(stage.kind === StageKind.ready, `games worker: a ${String(request.kind)} before the module is loaded`)
  stage.sessions.receive(request)
}

async function messaged(event) {
  try {
    await receive(event.data)
  } catch (error) {
    fail(error)
  }
}

self.addEventListener("message", messaged)
