// Runs every conformance case in browser mode, headless, in each of the three
// engines a rider's browser is built on; WebKit is the nearest test of iOS
// Safari. Vite serves the whole repository, so a case imports the modules
// under assets/js/ and reads a fixture outside this package.
// https://vitest.dev/guide/browser/multiple-setups — checked 2026-12-28
// https://vitest.dev/api/browser/commands — checked 2026-11-14

import {fileURLToPath} from "node:url"
import {playwright} from "@vitest/browser-playwright"
import {defineConfig} from "vitest/config"

const REPOSITORY_ROOT = fileURLToPath(new URL("../..", import.meta.url))

// The files whose cases refuse a call over and over, taken up by their name.
const REFUSED_CALL_FILES = "tests/**/*refused_calls.test.mjs"

// A refused call gives the binding a new WebAssembly memory. WebKit holds a
// few of its fast memories at a time and, as it nears that count, runs a full
// garbage collection for each new one, whose cost follows the page's live
// heap. This turns the fast memories off. It is WebKit's own setting for its
// developers, undocumented, and riders' browsers run without it, so it is
// given to the refused calls alone.
// https://github.com/WebKit/WebKit/blob/c2f2f8ec0286cf107a71de6135deb322d3cc283d/Source/JavaScriptCore/wasm/WasmMemory.cpp — checked 2026-12-28
// macOS starts WebKit's web process as an XPC service, which receives only the
// variables named with `__XPC_`, less that prefix.
// `env` replaces the environment the browser would inherit, so it is spread.
// https://playwright.dev/python/docs/api/class-browsertype#browser-type-launch-option-env — checked 2026-12-28
// An instance's own provider replaces the shared one, options included.
// https://vitest.dev/config/browser/playwright — checked 2026-12-28
const slowMemoryWebKit = playwright({
  launchOptions: {
    env: {
      ...process.env,
      JSC_useWasmFastMemory: "0",
      __XPC_JSC_useWasmFastMemory: "0"
    }
  }
})

export default defineConfig({
  server: {fs: {allow: [REPOSITORY_ROOT]}},
  test: {
    include: ["tests/**/*.test.mjs"],
    browser: {
      enabled: true,
      provider: playwright(),
      headless: true,
      instances: [
        {browser: "chromium"},
        {browser: "firefox"},
        {browser: "webkit", exclude: [REFUSED_CALL_FILES]},
        {
          browser: "webkit",
          name: "webkit (refused calls, JSC_useWasmFastMemory=0)",
          include: [REFUSED_CALL_FILES],
          provider: slowMemoryWebKit
        }
      ]
    }
  }
})
