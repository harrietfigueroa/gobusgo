// Checks that a check refused 1,100 times leaves an implementation of the core
// working: the case refuses a reversed pair past the 1,024 slots of
// wasm-bindgen's table of JavaScript values, and then passes an ordered one.

import {describe, expect, test} from "vitest"
import {bothImplementationsWith} from "../implementations.mjs"
import {REFUSED_CALL_COUNT, refusedCallTimeoutMs, refusedCount} from "../repeated_failures.mjs"

describe.for(bothImplementationsWith("checks"))("checks ($name)", ({AssertionError, checks}) => {
  test("a pass after many refusals", () => {
    const count = refusedCount({call: () => checks.assertOrdered({low: 1, high: 0}), errorClass: AssertionError})

    expect(count).toBe(REFUSED_CALL_COUNT)
    expect(() => checks.assertOrdered({low: 0, high: 1, label: "a pair"})).not.toThrow()
  }, refusedCallTimeoutMs)
})
