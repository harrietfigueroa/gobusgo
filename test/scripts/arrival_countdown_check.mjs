// Checks how the page counts a stop's arrivals down between the server's
// events, as pure functions of arrivals and a clock written out by hand:
// the minutes, "now", and a passed arrival at a given time, the rounding of
// a part of a minute, the most arrivals shown, and what an answer of a
// region with no live arrival source says as its departures pass and as its
// day turns. Run it with
// `node test/scripts/arrival_countdown_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual, throws} from "node:assert/strict"
import {ArrivalTimeKind, COUNTDOWN_INTERVAL_MS, ScheduleKind, arrivalTimeAt, isAnswerSpent, shownAt} from "../../assets/js/arrival_countdown.js"
import {AssertionError} from "../../assets/js/core/assert.js"

const NOW_MS = 1_794_250_000_000
const FRACTIONAL_NOW_MS = 1_794_250_000_000.5
const MINUTE_MS = 60 * 1000
const LAST_SECOND_OF_MINUTE_MS = 59 * 1000
const THREE_MINUTES_MS = 3 * 60 * 1000
const TEN_MINUTES_MS = 10 * 60 * 1000
const SHORT_OF_THREE_MINUTES = 2

const timeCases = [
  {name: "an arrival at the time it is", timeMs: NOW_MS, expected: {kind: ArrivalTimeKind.now}},
  {name: "an arrival 59 seconds away", timeMs: NOW_MS + LAST_SECOND_OF_MINUTE_MS, expected: {kind: ArrivalTimeKind.now}},
  {name: "an arrival a minute away", timeMs: NOW_MS + MINUTE_MS, expected: {kind: ArrivalTimeKind.minutes, minutes: 1}},
  {
    name: "an arrival a millisecond short of three minutes",
    timeMs: NOW_MS + THREE_MINUTES_MS - 1,
    expected: {kind: ArrivalTimeKind.minutes, minutes: SHORT_OF_THREE_MINUTES}
  },
  {name: "an arrival a millisecond past", timeMs: NOW_MS - 1, expected: {kind: ArrivalTimeKind.passed}},
  {name: "an arrival ten minutes past", timeMs: NOW_MS - TEN_MINUTES_MS, expected: {kind: ArrivalTimeKind.passed}}
]

for (const {name, timeMs, expected} of timeCases) {
  deepStrictEqual(arrivalTimeAt({timeMs, nowMs: NOW_MS}), expected, name)
}

const invalidTimeCases = [
  {name: "a time that is no integer", timeMs: FRACTIONAL_NOW_MS, nowMs: NOW_MS},
  {name: "a missing time", timeMs: undefined, nowMs: NOW_MS},
  {name: "a clock that is no integer", timeMs: NOW_MS, nowMs: Number.NaN}
]

for (const {name, timeMs, nowMs} of invalidTimeCases) {
  throws(() => arrivalTimeAt({timeMs, nowMs}), AssertionError, name)
}

// Four arrivals as the server sends them, the soonest first, each with the
// minutes it had at NOW_MS: route 7 in 30 seconds, 70 in 2 minutes 10
// seconds, 36 in 5 minutes, and 4 in 9 minutes.
const FIRST_IN_MS = 30 * 1000
const SECOND_IN_MS = 130 * 1000
const THIRD_IN_MS = 5 * 60 * 1000
const FOURTH_IN_MS = 9 * 60 * 1000
const SECOND_MINUTES = 2
const THIRD_MINUTES = 5
const FOURTH_MINUTES = 9
const AFTER_FIRST_MS = 31 * 1000
const VIEW_COUNT_MAX = 8
const TAB_COUNT_MAX = 3

function arrival({route, inMs, predicted}) {
  return {route, headsign: "Downtown", minutes: Math.floor(inMs / MINUTE_MS), time_ms: NOW_MS + inMs, predicted}
}

const arrivals = [
  arrival({route: "7", inMs: FIRST_IN_MS, predicted: true}),
  arrival({route: "70", inMs: SECOND_IN_MS, predicted: true}),
  arrival({route: "36", inMs: THIRD_IN_MS, predicted: false}),
  arrival({route: "4", inMs: FOURTH_IN_MS, predicted: true})
]
const shown = {stop_id: "1_430", status: "arrivals", age_minutes: 0, arrivals}

function routeAndMinutes({route, minutes}) {
  return [route, minutes]
}

function routesAndMinutes(counted) {
  return Array.from(counted.arrivals, routeAndMinutes)
}

const atEvent = [["7", 0], ["70", SECOND_MINUTES], ["36", THIRD_MINUTES], ["4", FOURTH_MINUTES]]
const aMinuteSooner = [["70", SECOND_MINUTES - 1], ["36", THIRD_MINUTES - 1], ["4", FOURTH_MINUTES - 1]]

const countdownCases = [
  {name: "at the time of the event", elapsedMs: 0, countMax: VIEW_COUNT_MAX, expected: atEvent},
  {name: "a tick later", elapsedMs: COUNTDOWN_INTERVAL_MS, countMax: VIEW_COUNT_MAX, expected: [["7", 0], ...aMinuteSooner]},
  {name: "after the first has passed", elapsedMs: AFTER_FIRST_MS, countMax: VIEW_COUNT_MAX, expected: aMinuteSooner},
  {name: "the most a list shows", elapsedMs: 0, countMax: TAB_COUNT_MAX, expected: atEvent.slice(0, TAB_COUNT_MAX)},
  {name: "the most a list shows once one has passed", elapsedMs: AFTER_FIRST_MS, countMax: TAB_COUNT_MAX, expected: aMinuteSooner},
  {name: "after every arrival has passed", elapsedMs: TEN_MINUTES_MS, countMax: VIEW_COUNT_MAX, expected: []}
]

for (const {name, elapsedMs, countMax, expected} of countdownCases) {
  const counted = shownAt({shown, nowMs: NOW_MS + elapsedMs, countMax})
  deepStrictEqual(routesAndMinutes(counted), expected, name)
}

const kept = shownAt({shown, nowMs: NOW_MS + MINUTE_MS, countMax: VIEW_COUNT_MAX})
deepStrictEqual(kept.arrivals[0], {...arrivals[1], minutes: 1}, "keeps an arrival's route, headsign, time, and kind")
deepStrictEqual({...kept, arrivals: []}, {...shown, arrivals: []}, "keeps the stop, the status, and the fetch's age")
deepStrictEqual(shown.arrivals, arrivals, "leaves the arrivals it is given unchanged")
const KEPT_CASE_COUNT = 3

const otherShownCases = [
  {name: "waiting", shown: {stop_id: "1_430", status: "waiting"}},
  {name: "refused", shown: {stop_id: "1_430", status: "refused"}},
  {name: "busy", shown: {stop_id: "1_430", status: "busy"}}
]

for (const {name, shown: other} of otherShownCases) {
  deepStrictEqual(shownAt({shown: other, nowMs: NOW_MS, countMax: TAB_COUNT_MAX}), other, name)
}

const FRACTIONAL_COUNT_MAX = 1.5

const invalidCountCases = [
  {name: "no arrival", countMax: 0},
  {name: "a part of an arrival", countMax: FRACTIONAL_COUNT_MAX}
]

for (const {name, countMax} of invalidCountCases) {
  throws(() => shownAt({shown, nowMs: NOW_MS, countMax}), AssertionError, name)
}

// The answers of a region with no live arrival source, at 11 pm on Monday
// December 28 in its own zone, and at the times after it.
const TIME_ZONE = "America/New_York"
const MONDAY = "2026-12-28"
const ELEVEN_PM_MS = Date.parse("2026-12-28T23:00:00-05:00")
const TEN_PAST_MIDNIGHT_MS = Date.parse("2026-12-29T00:10:00-05:00")
const FIVE_AM_MS = Date.parse("2026-12-29T05:00:00-05:00")
const TWELVE_PAST_FIVE_MS = Date.parse("2026-12-29T05:12:00-05:00")
const HALF_PAST_FIVE_MS = Date.parse("2026-12-29T05:30:00-05:00")
const LAST_BUS_MS = Date.parse("2026-12-29T00:05:00-05:00")
const LAST_BUS_MINUTES = 65
const MINUTES_TO_FIRST = 12
const MINUTES_FROM_MIDNIGHT = 302

function departureAt(timeMs) {
  return {route: "5", headsign: "Shoreline", minutes: 0, time_ms: timeMs, predicted: false}
}

function scheduled({schedule, departures}) {
  return {stop_id: "ART_1", status: "arrivals", arrivals: departures, schedule: {time_zone: TIME_ZONE, date: MONDAY, ...schedule}}
}

const lastBus = departureAt(LAST_BUS_MS)
const firstBus = departureAt(TWELVE_PAST_FIVE_MS)
const listed = scheduled({schedule: {kind: ScheduleKind.departures}, departures: [lastBus]})
const firstTomorrow = scheduled({schedule: {kind: ScheduleKind.firstTomorrow, departure: firstBus}, departures: []})
const noneLeft = scheduled({schedule: {kind: ScheduleKind.noneLeft}, departures: []})
const noRoute = scheduled({schedule: {kind: ScheduleKind.noRoute}, departures: []})
const holiday = scheduled({schedule: {kind: "holiday"}, departures: []})

function minutesOf({minutes}) {
  return minutes
}

const scheduleCases = [
  {name: "a departure left today", answer: listed, nowMs: ELEVEN_PM_MS, kind: ScheduleKind.departures, minutes: [LAST_BUS_MINUTES], isSpent: false},
  {name: "the last departure passed", answer: listed, nowMs: TEN_PAST_MIDNIGHT_MS, kind: ScheduleKind.departures, minutes: [], isSpent: true},
  {name: "tomorrow's first", answer: firstTomorrow, nowMs: ELEVEN_PM_MS, kind: ScheduleKind.firstTomorrow, minutes: [], isSpent: false},
  {name: "tomorrow's first once its day has come", answer: firstTomorrow, nowMs: TEN_PAST_MIDNIGHT_MS, kind: ScheduleKind.departures, minutes: [MINUTES_FROM_MIDNIGHT], isSpent: false},
  {name: "tomorrow's first a few minutes away", answer: firstTomorrow, nowMs: FIVE_AM_MS, kind: ScheduleKind.departures, minutes: [MINUTES_TO_FIRST], isSpent: false},
  {name: "tomorrow's first passed", answer: firstTomorrow, nowMs: HALF_PAST_FIVE_MS, kind: ScheduleKind.departures, minutes: [], isSpent: true},
  {name: "none today or tomorrow", answer: noneLeft, nowMs: ELEVEN_PM_MS, kind: ScheduleKind.noneLeft, minutes: [], isSpent: false},
  {name: "none today or tomorrow once the day has turned", answer: noneLeft, nowMs: TEN_PAST_MIDNIGHT_MS, kind: ScheduleKind.departures, minutes: [], isSpent: true},
  {name: "no route", answer: noRoute, nowMs: ELEVEN_PM_MS, kind: ScheduleKind.noRoute, minutes: [], isSpent: false},
  {name: "no route on the next day", answer: noRoute, nowMs: TEN_PAST_MIDNIGHT_MS, kind: ScheduleKind.noRoute, minutes: [], isSpent: false}
]

for (const {name, answer, nowMs, kind, minutes, isSpent} of scheduleCases) {
  const counted = shownAt({shown: answer, nowMs, countMax: VIEW_COUNT_MAX})
  const countedMinutes = Array.from(counted.arrivals, minutesOf)
  deepStrictEqual(counted.schedule.kind, kind, `kind: ${name}`)
  deepStrictEqual(counted.schedule.now_ms, nowMs, `clock: ${name}`)
  deepStrictEqual(counted.schedule.time_zone, TIME_ZONE, `zone: ${name}`)
  deepStrictEqual(countedMinutes, minutes, `minutes: ${name}`)
  deepStrictEqual(isAnswerSpent(counted), isSpent, `spent: ${name}`)
}

function countHoliday() {
  shownAt({shown: holiday, nowMs: ELEVEN_PM_MS, countMax: VIEW_COUNT_MAX})
}

throws(countHoliday, AssertionError, "a schedule of unknown kind")

const liveEmptied = shownAt({shown, nowMs: NOW_MS + TEN_MINUTES_MS, countMax: VIEW_COUNT_MAX})
deepStrictEqual(isAnswerSpent(liveEmptied), false, "live arrivals that have all passed are no spent answer")
const OTHER_SCHEDULE_CASE_COUNT = 2

const liveCaseCount = timeCases.length + invalidTimeCases.length + countdownCases.length + KEPT_CASE_COUNT + otherShownCases.length + invalidCountCases.length
const caseCount = liveCaseCount + scheduleCases.length + OTHER_SCHEDULE_CASE_COUNT
console.log(`${caseCount} arrival countdown cases passed`)
