// How a stop's arrivals count down between the server's events, as pure
// functions of the arrivals and a clock they are given. Nothing here reads
// the time, the document, or a timer, so a check replays any moment.

import {assertCondition, unreachable} from "#core/assert.js"
import {localDateOf} from "./region_clock.js"

/** How often a page writes its arrivals again from the clock while it is visible. */
export const COUNTDOWN_INTERVAL_MS = 15 * 1000

const MINUTE_MS = 60 * 1000

/** The kinds of an arrival's time at a moment. */
export const ArrivalTimeKind = Object.freeze({passed: "passed", now: "now", minutes: "minutes"})

/**
 * The kinds of what the schedules say of a stop in a region with no live
 * arrival source, as the answer's `schedule` names them: departures left
 * today, tomorrow's first where none is left, none today or tomorrow, and
 * no route at the stop.
 */
export const ScheduleKind = Object.freeze({departures: "departures", firstTomorrow: "first_tomorrow", noneLeft: "none_left", noRoute: "no_route"})

/**
 * An arrival at `timeMs` as seen at `nowMs`, both Unix milliseconds: passed
 * once its time is behind the clock, now inside its last minute, and
 * otherwise its whole minutes away, the part of a minute left out, as the
 * server counts them.
 */
export function arrivalTimeAt({timeMs, nowMs}) {
  assertCondition(Number.isSafeInteger(timeMs), "an arrival's time must be an integer, got: " + String(timeMs))
  assertCondition(Number.isSafeInteger(nowMs), "the clock must be an integer, got: " + String(nowMs))

  if (timeMs < nowMs) {
    return {kind: ArrivalTimeKind.passed}
  }

  const minutes = Math.floor((timeMs - nowMs) / MINUTE_MS)

  if (minutes === 0) {
    return {kind: ArrivalTimeKind.now}
  }

  return {kind: ArrivalTimeKind.minutes, minutes}
}

// The arrivals of `arrivals` whose time has not passed at `nowMs`, in the
// order given, at most `countMax` of them, each with its minutes counted
// from its `time_ms`.
function arrivalsAt({arrivals, nowMs, countMax}) {
  const upcoming = []

  for (const arrival of arrivals) {
    if (upcoming.length === countMax) {
      break
    }

    const time = arrivalTimeAt({timeMs: arrival.time_ms, nowMs})

    switch (time.kind) {
      case ArrivalTimeKind.passed:
        break
      case ArrivalTimeKind.now:
        upcoming.push({...arrival, minutes: 0})
        break
      case ArrivalTimeKind.minutes:
        upcoming.push({...arrival, minutes: time.minutes})
        break
      default:
        unreachable(time.kind, "arrival time kind")
    }
  }

  return upcoming
}

// `shown`, an answer with a `schedule`, as of `nowMs`. What it says of today
// and tomorrow holds on the `date` it was given for: tomorrow's first
// departure is one of today's once its day has come, and none today or
// tomorrow is no longer known.
function scheduleShownAt({shown, nowMs, countMax}) {
  const {schedule} = shown
  const today = localDateOf({ms: nowMs, timeZone: schedule.time_zone})
  const isCurrent = schedule.date === today
  const arrivals = arrivalsAt({arrivals: shown.arrivals, nowMs, countMax})
  const asGiven = {...shown, arrivals, schedule: {...schedule, now_ms: nowMs}}
  const listing = {kind: ScheduleKind.departures, time_zone: schedule.time_zone, date: schedule.date, now_ms: nowMs}

  switch (schedule.kind) {
    case ScheduleKind.departures:
    case ScheduleKind.noRoute:
      return asGiven
    case ScheduleKind.noneLeft:
      if (isCurrent) {
        return asGiven
      }

      return {...shown, arrivals, schedule: listing}
    case ScheduleKind.firstTomorrow: {
      const {departure} = schedule
      const departureDate = localDateOf({ms: departure.time_ms, timeZone: schedule.time_zone})
      const isLater = isCurrent && departureDate !== today

      if (isLater) {
        return asGiven
      }

      return {...shown, arrivals: arrivalsAt({arrivals: [departure], nowMs, countMax}), schedule: listing}
    }
    default:
      return unreachable(schedule.kind, "schedule kind")
  }
}

/**
 * `shown`, a stop's arrivals in the shape of the "stop-arrivals:arrivals"
 * event, as of `nowMs`: the arrivals whose time has not passed, in the
 * order given, at most `countMax` of them, each with its minutes counted
 * from its `time_ms`. An answer with a `schedule` also carries the clock as
 * its `now_ms`, and says what it still knows at that time: a departure of
 * tomorrow is a row once its day has come, and an answer for a day that has
 * ended is spent. Any other status is returned as it is.
 */
export function shownAt({shown, nowMs, countMax}) {
  assertCondition(Number.isSafeInteger(countMax), "the most arrivals shown must be an integer, got: " + String(countMax))
  assertCondition(countMax >= 1, "the most arrivals shown must be at least one, got: " + String(countMax))

  if (shown.status !== "arrivals") {
    return shown
  }

  if (shown.schedule !== undefined) {
    return scheduleShownAt({shown, nowMs, countMax})
  }

  return {...shown, arrivals: arrivalsAt({arrivals: shown.arrivals, nowMs, countMax})}
}

/**
 * Whether `shown`, a `shownAt` answer, has a `schedule` whose departures
 * have all passed, so it says nothing of the next one: only the answer after
 * it says whether one is left.
 */
export function isAnswerSpent(shown) {
  const isListing = shown.schedule !== undefined && shown.schedule.kind === ScheduleKind.departures
  return isListing && shown.arrivals.length === 0
}
