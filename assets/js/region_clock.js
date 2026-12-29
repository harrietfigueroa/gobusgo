// How a time reads on the clock of a region, as pure functions of the
// instant, the region's time zone, and the device's. Nothing here reads the
// time, the device's zone, or the document.

import {assertCondition} from "#core/assert.js"
import {clockText} from "#core/trip_plan.js"

// The value of the part `type` of `ms` as `format` writes it.
function partOf({format, ms, type}) {
  for (const part of format.formatToParts(new Date(ms))) {
    if (part.type === type) {
      return part.value
    }
  }

  return ""
}

/** The date of `ms`, Unix milliseconds, on the calendar of `timeZone`, an IANA name, as "YYYY-MM-DD". */
export function localDateOf({ms, timeZone}) {
  assertCondition(Number.isSafeInteger(ms), "region clock: a time that is no integer: " + String(ms))
  assertCondition(typeof timeZone === "string", "region clock: a time zone that is no text: " + String(timeZone))
  // The parts are joined here, since the order a locale writes them in moves
  // with the browser's locale data.
  const format = new Intl.DateTimeFormat("en-US", {year: "numeric", month: "2-digit", day: "2-digit", timeZone})
  const year = partOf({format, ms, type: "year"})
  const month = partOf({format, ms, type: "month"})
  const day = partOf({format, ms, type: "day"})
  return [year, month, day].join("-")
}

/** The weekday of `ms` on the calendar of `timeZone`, such as "Tue", where its day is not the day of `referenceMs`, and an empty text on that day. */
export function dayText({ms, referenceMs, timeZone}) {
  const isSameDay = localDateOf({ms, timeZone}) === localDateOf({ms: referenceMs, timeZone})

  if (isSameDay) {
    return ""
  }

  return new Intl.DateTimeFormat("en-US", {weekday: "short", timeZone}).format(new Date(ms))
}

// The short name of `timeZone` at `ms`, such as "EST".
function zoneName({ms, timeZone}) {
  const format = new Intl.DateTimeFormat("en-US", {timeZoneName: "short", timeZone})
  return partOf({format, ms, type: "timeZoneName"})
}

/**
 * `ms` as a clock time in the region's `timeZone`, such as "5:12 am", with
 * the zone's name after it where the device's clock, `deviceTimeZone`, goes
 * by another name at that time: "5:12 am EST".
 */
export function regionClockText({ms, timeZone, deviceTimeZone}) {
  const clock = clockText({ms, timeZone})
  const zone = zoneName({ms, timeZone})

  if (zone === zoneName({ms, timeZone: deviceTimeZone})) {
    return clock
  }

  return `${clock} ${zone}`
}

/**
 * `ms` as `regionClockText` writes it, with the weekday before it where it
 * is another day in the region than `nowMs`: "Tue 5:12 am EST".
 */
export function regionTimeText({ms, nowMs, timeZone, deviceTimeZone}) {
  const clock = regionClockText({ms, timeZone, deviceTimeZone})
  const day = dayText({ms, referenceMs: nowMs, timeZone})

  if (day === "") {
    return clock
  }

  return `${day} ${clock}`
}
