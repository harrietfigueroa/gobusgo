// The games' worker as the page's games reach it. The page opens the worker
// at a game's first start, never when it loads, and keeps it here, outside
// any hook, so a game in play goes on when another instance of the hook takes
// its session over. The document names the worker's script and the games'
// WebAssembly module in two meta elements, since the server knows the names
// of the build it belongs to.

import {assertCondition} from "#core/assert.js"
import {createGamesLink} from "./games_link.js"
import {RequestKind} from "./games_messages.js"

const WORKER_META_NAME = "gobusgo:games-worker"
const MODULE_META_NAME = "gobusgo:games-module"
const WORKER_NAME = "games"

function addressIn(name) {
  const meta = document.querySelector(`meta[name="${name}"]`)
  assertCondition(meta !== null, `games client: the document has no meta element named ${name}`)
  assertCondition(meta.content !== "", `games client: the meta element ${name} names no address`)
  return meta.content
}

// A script that does not load is an error event with no message of its own.
function errorOf(event) {
  if (event.error instanceof Error) {
    return {message: event.error.message, stack: event.error.stack}
  }

  const {message, filename, lineno} = event
  return {message: `the worker's script failed: ${String(message)}`, stack: `${String(filename)}:${String(lineno)}`}
}

function openWorker({answered, failed}) {
  const workerAddress = addressIn(WORKER_META_NAME)
  const moduleAddress = addressIn(MODULE_META_NAME)
  const worker = new Worker(workerAddress, {type: "module", name: WORKER_NAME})
  worker.addEventListener("message", (event) => { answered(event.data) })
  worker.addEventListener("error", (event) => { failed(errorOf(event)) })
  worker.addEventListener("messageerror", () => { failed(new Error("an answer could not be read")) })
  worker.postMessage({kind: RequestKind.load, moduleAddress})
  return {
    post(request) { worker.postMessage(request) },
    terminate() { worker.terminate() }
  }
}

function reportFailure({reason, err}) {
  console.error("Games worker failed", {reason, err: {message: err.message, stack: err.stack}})
}

const link = createGamesLink({
  openWorker,
  now: () => performance.now(),
  setTimer: (callback, delayMs) => window.setTimeout(callback, delayMs),
  clearTimer: (timer) => { window.clearTimeout(timer) },
  reportFailure
})

/**
 * Starts a session of a game, `{game, options, onState, onStore, onFailure}`,
 * and returns `{act, destroy}` at once, before any of its callbacks is called.
 * `act` sends what the rider did, an action of the game's. The first start
 * opens the worker, and the last destroy ends it once `onStore` has been given
 * what its session stored last, within a bound. Local storage is reached
 * from the page alone, so the value read from it is handed over in the options,
 * and the one to write comes back through `onStore` as `{value, finish}`.
 */
export function startGame({game, options, onState, onStore, onFailure}) {
  return link.start({game, options, onState, onStore, onFailure})
}
