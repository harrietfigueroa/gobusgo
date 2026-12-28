// Checks what the rider is told when the core does not load. Each case writes
// the root layout's failure notice and a preload into the document as the
// layout does, or leaves one out, imports the facade, and reads the notice. A
// query of its own on each import has the page evaluate the facade anew, and
// the loader starts over after a load that failed, so the cases share a page.

import {afterEach, expect, test} from "vitest"
import {AssertionError} from "../../../assets/js/core/assert.js"

const MODULE_URL = new URL("../../../priv/static/assets/core/gobusgo_core_bg.wasm", import.meta.url)
const MISSING_MODULE_URL = new URL("../../../priv/static/assets/core/missing_bg.wasm", import.meta.url)
const NOTICE_MARKUP = `
  <div id="core-failure" role="alert" aria-live="assertive">
    <div data-core-failure-notice hidden>
      <div data-core-failure-message></div>
      <button type="button" data-core-failure-reload hidden>Reload</button>
    </div>
  </div>
`
const NOT_LOADED_TEXT = "Gobusgo didn't start. Part of it didn't load. Check your connection, then select Reload."
const UNSUPPORTED_TEXT =
  "Gobusgo can't run in this browser. It needs WebAssembly, which is missing or turned off here. Update this browser, or try another."
const WEBASSEMBLY_DESCRIPTOR = Object.getOwnPropertyDescriptor(globalThis, "WebAssembly")
const browserFetch = globalThis.fetch

function writePreload(url) {
  const preload = document.createElement("link")
  preload.rel = "preload"
  preload.as = "fetch"
  preload.type = "application/wasm"
  preload.href = url.href
  preload.dataset.coreModule = ""
  document.head.append(preload)
}

function writeNotice() {
  document.body.insertAdjacentHTML("beforeend", NOTICE_MARKUP)
}

function shownNotice() {
  const alert = document.getElementById("core-failure")
  const notice = alert.querySelector("[data-core-failure-notice]")
  const message = alert.querySelector("[data-core-failure-message]")
  const reload = alert.querySelector("[data-core-failure-reload]")
  return {isShown: !notice.hidden, text: message.textContent, offersReload: !reload.hidden}
}

afterEach(() => {
  globalThis.fetch = browserFetch
  Object.defineProperty(globalThis, "WebAssembly", WEBASSEMBLY_DESCRIPTOR)
  document.querySelector("link[data-core-module]")?.remove()
  document.getElementById("core-failure")?.remove()
})

test("a module the server does not have shows the failure with Reload", async () => {
  writePreload(MISSING_MODULE_URL)
  writeNotice()

  const importing = import("../../../assets/js/core.js?case=module-missing")

  await expect(importing).rejects.toThrow("failed to fetch Wasm: 404")
  expect(shownNotice()).toStrictEqual({isShown: true, text: NOT_LOADED_TEXT, offersReload: true})
})

test("a browser with no WebAssembly shows that it can't run, without Reload", async () => {
  writePreload(MODULE_URL)
  writeNotice()
  Reflect.deleteProperty(globalThis, "WebAssembly")

  const importing = import("../../../assets/js/core.js?case=webassembly-missing")

  await expect(importing).rejects.toThrow(ReferenceError)
  expect(shownNotice()).toStrictEqual({isShown: true, text: UNSUPPORTED_TEXT, offersReload: false})
})

test("a document with no preload shows the failure with Reload", async () => {
  writeNotice()

  const importing = import("../../../assets/js/core.js?case=preload-missing")

  await expect(importing).rejects.toThrow(AssertionError)
  expect(shownNotice()).toStrictEqual({isShown: true, text: NOT_LOADED_TEXT, offersReload: true})
})

test("a page with no notice rejects with the module's own failure", async () => {
  writePreload(MISSING_MODULE_URL)

  const importing = import("../../../assets/js/core.js?case=notice-missing")

  await expect(importing).rejects.toThrow("failed to fetch Wasm: 404")
})

// WebKit answers a reloaded page's preload with the failure it kept of the
// last one. The fake hands back a promise that never settles, a race of
// nothing, so the page under test is never reloaded.
test("Reload fetches the module past the browser's caches before it reloads", async () => {
  writePreload(MISSING_MODULE_URL)
  writeNotice()
  const importing = import("../../../assets/js/core.js?case=reload")
  await Promise.allSettled([importing])
  const requests = []
  globalThis.fetch = (url, {cache}) => {
    requests.push({url, cache})
    return Promise.race([])
  }

  document.querySelector("[data-core-failure-reload]").click()

  expect(requests).toStrictEqual([{url: MISSING_MODULE_URL.href, cache: "reload"}])
})
