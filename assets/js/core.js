// The core for the shell: the Rust core's WebAssembly, loaded once with a
// top-level await, so a module importing this one runs only once the core is
// ready. Each export carries the name of the JavaScript core's export it
// stands in for, so a caller moves to the Rust core by its import path alone.
//
// The module is fetched from the address of the document's preload of it,
// which the server writes under the file's digested name, so the fetch here
// takes the response the preload started. A document with no preload, or a
// module that fails to load, rejects this module and every module importing
// it, so the page's script never runs. This module first tells the rider, in
// the document's failure notice.

import initialize, {
  positionUnknownMicrodegrees,
  routingEngineLegKind,
  routingSnapshotDecodeKind,
  routingSnapshotFormatVersion,
  routingSnapshotRefusalReason
} from "../../priv/static/assets/core/gobusgo_core.js"
import {assertCondition} from "#core/assert.js"
import {writeMessage} from "./message.js"

export {
  coreVersion,
  createEngine,
  decodeConnections,
  decodePositions,
  decodeStops,
  decodeTransfers,
  decodeTrips,
  route,
  routeArrivingBy
} from "../../priv/static/assets/core/gobusgo_core.js"

const MODULE_PRELOAD_SELECTOR = "link[rel=preload][data-core-module]"
const MODULE_FETCH_TIMEOUT_MS = 20 * 1000
const MODULE_REFETCH_TIMEOUT_MS = 5 * 1000
const FAILURE_NOTICE_SELECTOR = "#core-failure [data-core-failure-notice]"
const FAILURE_MESSAGE_SELECTOR = "#core-failure [data-core-failure-message]"
const FAILURE_RELOAD_SELECTOR = "#core-failure [data-core-failure-reload]"
const NOT_LOADED_MESSAGE = Object.freeze({
  headline: "Gobusgo didn't start",
  caption: "Part of it didn't load. Check your connection, then select Reload."
})
const UNSUPPORTED_MESSAGE = Object.freeze({
  headline: "Gobusgo can't run in this browser",
  caption: "It needs WebAssembly, which is missing or turned off here. Update this browser, or try another."
})

const preload = document.querySelector(MODULE_PRELOAD_SELECTOR)

async function loadModule() {
  assertCondition(preload !== null, "core: the document must preload the core's module")
  const signal = AbortSignal.timeout(MODULE_FETCH_TIMEOUT_MS)
  // The request a preload without `crossorigin` makes, `no-cors` with credentials
  // included, so the browser hands it the preload's response; WebKit hands one
  // to no other mode. The module is of this origin, so the response is readable,
  // and streaming compilation takes it.
  const response = fetch(preload.href, {mode: "no-cors", credentials: "include", signal})
  await initialize({module_or_path: response})
}

// Fetches the module past the browser's caches, which replaces the failed
// answer WebKit keeps for the preload and hands the reloaded page's preload.
async function refetchModule() {
  const signal = AbortSignal.timeout(MODULE_REFETCH_TIMEOUT_MS)
  const response = await fetch(preload.href, {mode: "no-cors", credentials: "include", cache: "reload", signal})
  await response.arrayBuffer()
}

async function reloadClicked() {
  const reload = document.querySelector(FAILURE_RELOAD_SELECTOR)
  reload.disabled = true

  if (preload !== null) {
    try {
      await refetchModule()
    } catch (error) {
      console.warn("Core module not fetched before the reload", {err: {message: error.message, stack: error.stack}})
    }
  }

  window.location.reload()
}

// Tells the rider the core did not load, with Reload where a reload can load
// it. The box is shown before its text is written, so the alert around it is
// announced for the text. A page saved for offline use by a release whose
// layout had no notice holds none, and shows nothing.
function showFailure() {
  const notice = document.querySelector(FAILURE_NOTICE_SELECTOR)

  if (notice === null) {
    return
  }

  const element = document.querySelector(FAILURE_MESSAGE_SELECTOR)
  notice.hidden = false

  if (typeof WebAssembly === "undefined") {
    writeMessage({element, message: UNSUPPORTED_MESSAGE})
    return
  }

  const reload = document.querySelector(FAILURE_RELOAD_SELECTOR)
  writeMessage({element, message: NOT_LOADED_MESSAGE})
  reload.addEventListener("click", reloadClicked)
  reload.hidden = false
}

try {
  await loadModule()
} catch (error) {
  showFailure()
  throw error
}

// The constants of the routing snapshot reader and the routing engine. A
// constant crosses the binding as a function, since wasm-bindgen exports
// functions, so each is read once here, once the core is ready.
export const FORMAT_VERSION = routingSnapshotFormatVersion()
export const POSITION_UNKNOWN_MICRODEGREES = positionUnknownMicrodegrees()
export const DecodeKind = routingSnapshotDecodeKind()
export const RefusalReason = routingSnapshotRefusalReason()
export const LegKind = routingEngineLegKind()
