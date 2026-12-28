// Checks how a time reads on a region's own clock, as pure functions of
// instants and time zones written out by hand: the date there, the weekday
// of another day, and the zone's name where the device's clock is another.
// Run it with `node test/scripts/region_clock_check.mjs`; it exits non-zero
// on the first case that differs.

import {deepStrictEqual, throws} from "node:assert/strict"
import {AssertionError} from "../../assets/js/core/assert.js"
import {dayText, localDateOf, regionTimeText} from "../../assets/js/region_clock.js"

const EASTERN = "America/New_York"
const PACIFIC = "America/Los_Angeles"
const MONDAY_3_PM_MS = Date.parse("2026-12-28T15:00:00-05:00")

const dateCases = [
  {name: "an afternoon", ms: MONDAY_3_PM_MS, timeZone: EASTERN, date: "2026-12-28"},
  {name: "the last minute of a day", ms: Date.parse("2026-12-28T23:59:00-05:00"), timeZone: EASTERN, date: "2026-12-28"},
  {name: "midnight", ms: Date.parse("2026-12-29T00:00:00-05:00"), timeZone: EASTERN, date: "2026-12-29"},
  {name: "that midnight further west", ms: Date.parse("2026-12-29T00:00:00-05:00"), timeZone: PACIFIC, date: "2026-12-28"},
  {name: "a month and a day of one digit", ms: Date.parse("2027-01-02T12:00:00-05:00"), timeZone: EASTERN, date: "2027-01-02"}
]

for (const {name, ms, timeZone, date} of dateCases) {
  deepStrictEqual(localDateOf({ms, timeZone}), date, `the date of ${name}`)
}

const dayCases = [
  {name: "the same day", ms: Date.parse("2026-12-28T23:10:00-05:00"), day: ""},
  {name: "after midnight", ms: Date.parse("2026-12-29T00:40:00-05:00"), day: "Tue"}
]

for (const {name, ms, day} of dayCases) {
  deepStrictEqual(dayText({ms, referenceMs: MONDAY_3_PM_MS, timeZone: EASTERN}), day, `the day of ${name}`)
}

const timeCases = [
  {name: "later today on a device of the zone", at: "2026-12-28T17:12:00-05:00", deviceTimeZone: EASTERN, text: "5:12 pm"},
  {name: "after midnight on a device of the zone", at: "2026-12-29T00:40:00-05:00", deviceTimeZone: EASTERN, text: "Tue 12:40 am"},
  {name: "later today on a device further west", at: "2026-12-28T17:12:00-05:00", deviceTimeZone: PACIFIC, text: "5:12 pm EST"},
  {name: "tomorrow on a device further west", at: "2026-12-29T05:12:00-05:00", deviceTimeZone: PACIFIC, text: "Tue 5:12 am EST"},
  {name: "a zone of another name with the same clock", at: "2026-12-28T17:12:00-05:00", deviceTimeZone: "America/Detroit", text: "5:12 pm"},
  {name: "a zone whose clock agrees in winter", at: "2026-12-28T17:12:00-05:00", deviceTimeZone: "America/Cancun", text: "5:12 pm"}
]

for (const {name, at, deviceTimeZone, text} of timeCases) {
  const ms = Date.parse(at)
  deepStrictEqual(regionTimeText({ms, nowMs: MONDAY_3_PM_MS, timeZone: EASTERN, deviceTimeZone}), text, name)
}

const summerNowMs = Date.parse("2027-07-05T15:00:00-04:00")
const summerMs = Date.parse("2027-07-05T17:12:00-04:00")
const summerText = regionTimeText({ms: summerMs, nowMs: summerNowMs, timeZone: EASTERN, deviceTimeZone: "America/Cancun"})
deepStrictEqual(summerText, "5:12 pm EDT", "a zone whose clock agrees in winter alone, in summer")

function dateOfNoNumber() {
  localDateOf({ms: Number.NaN, timeZone: EASTERN})
}

function dateInNoZone() {
  localDateOf({ms: MONDAY_3_PM_MS, timeZone: undefined})
}

throws(dateOfNoNumber, AssertionError, "a time that is no number")
throws(dateInNoZone, AssertionError, "a region with no time zone")

const OTHER_CASE_COUNT = 3
const caseCount = dateCases.length + dayCases.length + timeCases.length + OTHER_CASE_COUNT
console.log(`${caseCount} region clock cases passed`)
