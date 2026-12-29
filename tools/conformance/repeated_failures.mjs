// What the cases that repeat a refused call share: how often a call is made
// and how long that may take, the values whose reading throws, and the count
// of the calls refused.

// About three times the 16 ms a refusal through the WebAssembly binding took
// on CI's WebKit, measured 2026-11-20 in
// https://github.com/harrietfigueroa/gobusgo/actions/runs/44824925872.
export const FAILURE_BUDGET_MS = 50

// About ten times the 1.5 ms a refusal took in the slowest refused case of
// WebKit without its fast memories, in Playwright's Linux image on four
// processors, measured 2026-12-28.
const REFUSED_CALL_BUDGET_MS = 15

/** More calls than the 1,024 slots of wasm-bindgen's table of JavaScript values. */
export const REFUSED_CALL_COUNT = 1100

/** The time a case that refuses `REFUSED_CALL_COUNT` calls is given. */
export const refusedCallTimeoutMs = REFUSED_CALL_COUNT * REFUSED_CALL_BUDGET_MS

/** A value every read of which throws, `Object.prototype.toString` included. */
export function revokedProxy() {
  const {proxy, revoke} = Proxy.revocable({}, {})
  revoke()
  return proxy
}

/** An error whose conversion to text throws too. */
export function unwritableError() {
  return {toString: throwUnwritable}
}

function throwUnwritable() {
  throw new Error("refused calls: this error cannot be written")
}

/** Makes `call` `REFUSED_CALL_COUNT` times and counts the ones refused with an `errorClass`. */
export function refusedCount({call, errorClass}) {
  let count = 0

  for (let attempt = 0; attempt < REFUSED_CALL_COUNT; attempt += 1) {
    try {
      call()
    } catch (error) {
      if (error instanceof errorClass) {
        count += 1
      }
    }
  }

  return count
}
