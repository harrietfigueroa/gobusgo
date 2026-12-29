// Checks that a distance refused 1,100 times leaves an implementation of the
// core working: the case asks for the distance from a position of null past
// the 1,024 slots of wasm-bindgen's table of JavaScript values, and then for
// one known by construction, a degree of a meridian.

import {describe, expect, test} from "vitest"
import {fixtureJson} from "../fixtures.mjs"
import {bothImplementationsWith} from "../implementations.mjs"
import {REFUSED_CALL_COUNT, refusedCallTimeoutMs, refusedCount} from "../repeated_failures.mjs"

const {places, toleranceMeters} = await fixtureJson("math/geodesy.json")

describe.for(bothImplementationsWith("geodesy"))("geodesy ($name)", ({geodesy}) => {
  // A position of null throws a TypeError in JavaScript and an AssertionError
  // through the binding, so any error counts as a refusal.
  test("a distance after many positions of null", () => {
    const count = refusedCount({call: () => geodesy.distanceMeters(null, places.origin), errorClass: Error})
    const meters = geodesy.distanceMeters(places.origin, places.oneNorth)

    expect(count).toBe(REFUSED_CALL_COUNT)
    expect(Math.abs(meters - geodesy.METERS_PER_DEGREE)).toBeLessThanOrEqual(toleranceMeters)
  }, refusedCallTimeoutMs)
})
