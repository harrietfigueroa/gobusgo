// Checks what the arrivals board reads from the answers of the `arrivals`
// tool, as pure functions of a tool result written out by hand: each status,
// a result the tool flagged as an error, a result that is no answer, the
// arrivals as the page's rows take them, the stop's name kept across answers
// that carry none, the arrivals kept across answers that carry none, and the
// texts of the status line and the fetch time. Run it with
// `node test/scripts/mcp_board_answer_check.mjs`; it exits non-zero on the
// first case that differs.

import {deepStrictEqual} from "node:assert/strict"
import {OutcomeKind} from "../../assets/js/mcp_host.js"
import {ScheduleKind, isAnswerSpent} from "../../assets/js/arrival_countdown.js"
import {AnswerKind, answerOf, answerOfOutcome, boardAfter, fetchedText, passedText, shownOf, statusText} from "../../assets/js/mcp_board_answer.js"

const FETCHED_AT = "2026-11-11T23:04:00Z"
const FETCHED_AT_MS = Date.parse(FETCHED_AT)
const MINUTE_MS = 60 * 1000
const SOON_MINUTES = 4
const LATER_MINUTES = 14
const SOON_MS = FETCHED_AT_MS + SOON_MINUTES * MINUTE_MS
const LATER_MS = FETCHED_AT_MS + LATER_MINUTES * MINUTE_MS
const COUNT_MAX = 100
const RETRY_AFTER_SECONDS = 5

function minutesOf(arrival) {
  return arrival.minutes
}

function timeMsOf(arrival) {
  return arrival.time_ms
}

function arrivalJson({route, minutes, time, predicted}) {
  return {route, color: "#336699", headsign: "Capitol Hill", minutes, time, predicted, tripId: "1_trip", scheduledTime: time}
}

function resultOf(data, fetchedAt) {
  return {content: [{type: "text", text: "{}"}], structuredContent: {data, meta: {fetchedAt, requestId: "r", count: 0}}}
}

const SOON = arrivalJson({route: "8", minutes: 4, time: new Date(SOON_MS).toISOString(), predicted: true})
const LATER = arrivalJson({route: null, minutes: 14, time: new Date(LATER_MS).toISOString(), predicted: false})

const arrivalsResult = resultOf({status: "arrivals", stopId: "1_1", stopName: "Westlake Station", arrivals: [SOON, LATER]}, FETCHED_AT)
const arrivalsAnswer = answerOf(arrivalsResult)

deepStrictEqual(
  arrivalsAnswer,
  {
    kind: AnswerKind.arrivals,
    stopId: "1_1",
    stopName: "Westlake Station",
    fetchedAtMs: FETCHED_AT_MS,
    arrivals: [
      {route: "8", color: "#336699", headsign: "Capitol Hill", minutes: 4, time_ms: SOON_MS, predicted: true},
      {route: null, color: "#336699", headsign: "Capitol Hill", minutes: 14, time_ms: LATER_MS, predicted: false}
    ]
  },
  "an arrivals answer"
)

const answerCases = [
  {
    name: "an arrivals answer with no stop name",
    result: resultOf({status: "arrivals", stopId: "1_1", arrivals: []}, FETCHED_AT),
    expected: {kind: AnswerKind.arrivals, stopId: "1_1", stopName: null, fetchedAtMs: FETCHED_AT_MS, arrivals: []}
  },
  {
    name: "a fetching answer",
    result: resultOf({status: "fetching", stopId: "1_1", retryAfterSeconds: RETRY_AFTER_SECONDS}, null),
    expected: {kind: AnswerKind.fetching, stopId: "1_1", retryAfterSeconds: RETRY_AFTER_SECONDS}
  },
  {
    name: "a capacity_reached answer",
    result: resultOf({status: "capacity_reached", stopId: "1_1", retryAfterSeconds: 60}, null),
    expected: {kind: AnswerKind.capacityReached, stopId: "1_1", retryAfterSeconds: 60}
  },
  {
    name: "an unknown_stop answer",
    result: resultOf({status: "unknown_stop", stopId: "9_9"}, null),
    expected: {kind: AnswerKind.unknownStop, stopId: "9_9"}
  },
  {
    name: "a result flagged as an error",
    result: {isError: true, content: [{type: "text", text: "The demand registry is not answering."}]},
    expected: {kind: AnswerKind.refused, text: "The demand registry is not answering."}
  },
  {name: "a result flagged as an error with no text", result: {isError: true, content: []}, expected: {kind: AnswerKind.refused, text: ""}},
  {name: "a result with no structured content", result: {content: []}, expected: {kind: AnswerKind.invalid}},
  {name: "no result", result: undefined, expected: {kind: AnswerKind.invalid}},
  {name: "an unknown status", result: resultOf({status: "lost", stopId: "1_1"}, null), expected: {kind: AnswerKind.invalid}},
  {name: "a fetching answer with no wait", result: resultOf({status: "fetching", stopId: "1_1"}, null), expected: {kind: AnswerKind.invalid}},
  {name: "a fetching answer with a fractional wait", result: resultOf({status: "fetching", stopId: "1_1", retryAfterSeconds: 1.5}, null), expected: {kind: AnswerKind.invalid}},
  {name: "an arrivals answer with no fetch time", result: resultOf({status: "arrivals", stopId: "1_1", arrivals: []}, null), expected: {kind: AnswerKind.invalid}},
  {name: "an arrivals answer with a time that is no instant", result: resultOf({status: "arrivals", stopId: "1_1", arrivals: [{...SOON, time: "soon"}]}, FETCHED_AT), expected: {kind: AnswerKind.invalid}},
  {name: "an arrivals answer whose arrival has no minutes", result: resultOf({status: "arrivals", stopId: "1_1", arrivals: [{...SOON, minutes: undefined}]}, FETCHED_AT), expected: {kind: AnswerKind.invalid}},
  {name: "an arrivals answer with no stop", result: resultOf({status: "arrivals", arrivals: []}, FETCHED_AT), expected: {kind: AnswerKind.invalid}}
]

for (const {name, result, expected} of answerCases) {
  deepStrictEqual(answerOf(result), expected, name)
}

// A call through the host ends in the tool's result, or in the host's refusal or timeout.
deepStrictEqual(answerOfOutcome({kind: OutcomeKind.answered, result: arrivalsResult}), arrivalsAnswer, "an answered call")
deepStrictEqual(answerOfOutcome({kind: OutcomeKind.refused, message: "no"}), {kind: AnswerKind.refused, text: ""}, "a refused call")
deepStrictEqual(answerOfOutcome({kind: OutcomeKind.timedOut}), {kind: AnswerKind.refused, text: ""}, "a call that timed out")

// The rows the page draws, counted from the clock, with a passed arrival gone.
const shownBefore = shownOf({answer: arrivalsAnswer, nowMs: FETCHED_AT_MS + MINUTE_MS, countMax: COUNT_MAX})
deepStrictEqual(shownBefore.status, "arrivals", "the shown status")
deepStrictEqual(shownBefore.age_minutes, 1, "the age of the fetch")
const minutesShown = Array.from(shownBefore.arrivals, minutesOf)
deepStrictEqual(minutesShown, [SOON_MINUTES - 1, LATER_MINUTES - 1], "the minutes counted from the clock")

const shownAfter = shownOf({answer: arrivalsAnswer, nowMs: SOON_MS + MINUTE_MS, countMax: COUNT_MAX})
const timesShown = Array.from(shownAfter.arrivals, timeMsOf)
deepStrictEqual(timesShown, [LATER_MS], "an arrival that has passed leaves the rows")

// The board keeps the stop's name and the last arrivals across answers that carry neither.
const fetching = answerOf(resultOf({status: "fetching", stopId: "1_1", retryAfterSeconds: RETRY_AFTER_SECONDS}, null))
const unknown = answerOf(resultOf({status: "unknown_stop", stopId: "1_1"}, null))
const refresh = answerOf(resultOf({status: "arrivals", stopId: "1_1", arrivals: [SOON]}, FETCHED_AT))
const first = boardAfter({board: {stopName: null, arrivals: null, latest: null}, answer: arrivalsAnswer})
deepStrictEqual(first, {stopName: "Westlake Station", arrivals: arrivalsAnswer, latest: arrivalsAnswer}, "the first answer")

const kept = boardAfter({board: first, answer: fetching})
deepStrictEqual(kept, {stopName: "Westlake Station", arrivals: arrivalsAnswer, latest: fetching}, "a fetching answer keeps the arrivals")

const refreshed = boardAfter({board: kept, answer: refresh})
deepStrictEqual(refreshed, {stopName: "Westlake Station", arrivals: refresh, latest: refresh}, "a refresh with no name keeps the name")

const cleared = boardAfter({board: refreshed, answer: unknown})
deepStrictEqual(cleared, {stopName: "Westlake Station", arrivals: null, latest: unknown}, "an unknown stop leaves no arrivals")

// The status line.
const statusCases = [
  {name: "arrivals", answer: arrivalsAnswer, isRefreshing: true, expected: ""},
  {name: "fetching while refreshing", answer: fetching, isRefreshing: true, expected: "Fetching this stop's arrivals. Trying again in 5 seconds."},
  {name: "fetching with no refresh", answer: fetching, isRefreshing: false, expected: "This stop's arrivals are being fetched. Ask again in 5 seconds."},
  {
    name: "one second",
    answer: {kind: AnswerKind.fetching, stopId: "1_1", retryAfterSeconds: 1},
    isRefreshing: true,
    expected: "Fetching this stop's arrivals. Trying again in 1 second."
  },
  {
    name: "capacity_reached while refreshing",
    answer: {kind: AnswerKind.capacityReached, stopId: "1_1", retryAfterSeconds: 60},
    isRefreshing: true,
    expected: "Too many stops are held to show this one. Trying again in 60 seconds."
  },
  {
    name: "capacity_reached with no refresh",
    answer: {kind: AnswerKind.capacityReached, stopId: "1_1", retryAfterSeconds: 60},
    isRefreshing: false,
    expected: "Too many stops are held to show this one. Ask again in 60 seconds."
  },
  {name: "an unknown stop", answer: unknown, isRefreshing: true, expected: "This stop is not known."},
  {name: "a refusal while refreshing", answer: {kind: AnswerKind.refused, text: ""}, isRefreshing: true, expected: "The arrivals could not be fetched. Trying again soon."},
  {name: "a refusal with no refresh", answer: {kind: AnswerKind.refused, text: ""}, isRefreshing: false, expected: "The arrivals could not be fetched."},
  {name: "an answer that is none", answer: {kind: AnswerKind.invalid}, isRefreshing: true, expected: "The arrivals could not be fetched. Trying again soon."}
]

for (const {name, answer, isRefreshing, expected} of statusCases) {
  deepStrictEqual(statusText({answer, isRefreshing}), expected, "the status line of " + name)
}

// The answers of a region with no live arrival source, at 6:04 pm on its
// own clock.
const EASTERN = "America/New_York"
const DATE = "2026-11-11"
const TOMORROWS_FIRST_MS = Date.parse("2026-11-12T10:12:00Z")
const TOMORROWS_FIRST = arrivalJson({route: "5", minutes: 668, time: new Date(TOMORROWS_FIRST_MS).toISOString(), predicted: false})

function scheduledResult({schedule, arrivals}) {
  return resultOf({status: "arrivals", stopId: "ART_1", stopName: "Wilson Blvd", arrivals, schedule: {timeZone: EASTERN, date: DATE, ...schedule}}, null)
}

const listed = answerOf(scheduledResult({schedule: {kind: "departures"}, arrivals: [LATER]}))
const tomorrow = answerOf(scheduledResult({schedule: {kind: "first_tomorrow", departure: TOMORROWS_FIRST}, arrivals: []}))

deepStrictEqual(
  listed,
  {
    kind: AnswerKind.scheduled,
    stopId: "ART_1",
    stopName: "Wilson Blvd",
    arrivals: [{route: null, color: "#336699", headsign: "Capitol Hill", minutes: 14, time_ms: LATER_MS, predicted: false}],
    schedule: {kind: ScheduleKind.departures, time_zone: EASTERN, date: DATE}
  },
  "scheduled departures, whose answer reads no fetch time"
)

deepStrictEqual(
  tomorrow.schedule,
  {
    kind: ScheduleKind.firstTomorrow,
    time_zone: EASTERN,
    date: DATE,
    departure: {route: "5", color: "#336699", headsign: "Capitol Hill", minutes: 668, time_ms: TOMORROWS_FIRST_MS, predicted: false}
  },
  "tomorrow's first departure"
)

for (const kind of ["none_left", "no_route"]) {
  const {schedule} = answerOf(scheduledResult({schedule: {kind}, arrivals: []}))
  deepStrictEqual(schedule, {kind, time_zone: EASTERN, date: DATE}, "a schedule that is " + kind)
}

const unreadableSchedules = [
  {name: "no object", result: resultOf({status: "arrivals", stopId: "ART_1", arrivals: [], schedule: "departures"}, FETCHED_AT)},
  {name: "an unknown kind", result: scheduledResult({schedule: {kind: "holiday"}, arrivals: []})},
  {name: "no time zone", result: scheduledResult({schedule: {kind: "none_left", timeZone: null}, arrivals: []})},
  {name: "no date", result: scheduledResult({schedule: {kind: "none_left", date: null}, arrivals: []})},
  {name: "no first departure of tomorrow", result: scheduledResult({schedule: {kind: "first_tomorrow"}, arrivals: []})},
  {name: "an unreadable departure", result: scheduledResult({schedule: {kind: "departures"}, arrivals: [{...LATER, time: "soon"}]})}
]

for (const {name, result} of unreadableSchedules) {
  deepStrictEqual(answerOf(result), {kind: AnswerKind.invalid}, "a schedule with " + name)
}

const listedShown = shownOf({answer: listed, nowMs: FETCHED_AT_MS, countMax: COUNT_MAX})
const listedMinutes = Array.from(listedShown.arrivals, minutesOf)
deepStrictEqual(listedMinutes, [LATER_MINUTES], "scheduled departures counted from the clock")
deepStrictEqual(Object.hasOwn(listedShown, "age_minutes"), false, "scheduled departures carry no age of a fetch")

const passedShown = shownOf({answer: listed, nowMs: LATER_MS + MINUTE_MS, countMax: COUNT_MAX})
deepStrictEqual(isAnswerSpent(passedShown), true, "departures that have all passed leave the answer spent")
deepStrictEqual(statusText({answer: listed, isRefreshing: false}), "", "the status line of scheduled departures")
deepStrictEqual(passedText(), "These departures have passed. Ask your assistant for the stop again.", "the line of a board that asks for none again")

const scheduledBoard = boardAfter({board: {stopName: null, arrivals: null, latest: null}, answer: listed})
deepStrictEqual(scheduledBoard, {stopName: "Wilson Blvd", arrivals: listed, latest: listed}, "the board keeps scheduled departures")
const scheduledKept = boardAfter({board: scheduledBoard, answer: fetching})
deepStrictEqual(scheduledKept.arrivals, listed, "a fetching answer keeps the scheduled departures")

// The fetch time on the rider's clock.
deepStrictEqual(fetchedText({fetchedAtMs: FETCHED_AT_MS, timeZone: "America/Los_Angeles"}), "Fetched at 3:04 PM", "the fetch time in Pacific time")
deepStrictEqual(fetchedText({fetchedAtMs: FETCHED_AT_MS, timeZone: "UTC"}), "Fetched at 11:04 PM", "the fetch time in UTC")

console.log("mcp_board_answer_check: all cases passed")
