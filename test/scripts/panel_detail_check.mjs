// Checks what the details view of the panel sheet decides as pure functions
// of values written out by hand: the next-arrival text the Favorites badge
// shows, which arrival rows carry the live dot, a stop's arrival rows or
// the note in their place for each arrivals status, the times and the notes
// of a region with no live arrival source on a device in its zone and on one
// elsewhere, and how far the map moves
// to bring the view's item out from under the sheet. Run it with
// `node test/scripts/panel_detail_check.mjs`; it exits
// non-zero on the first case that differs.

import {deepStrictEqual} from "node:assert/strict"
import {ScheduleKind, shownAt} from "../../assets/js/arrival_countdown.js"
import {revealOffset} from "../../assets/js/reveal_offset.js"
import {ArrivalRowsKind, arrivalRows, isNextArrivalLive, nextArrivalText, nextArrivalTimeText} from "../../assets/js/stop_arrivals.js"

const arrival = {route: "E", headsign: "Aurora Village", minutes: 2, predicted: true}

const arrivalCases = [
  {name: "waiting", shown: {status: "waiting"}, time: "", text: ""},
  {name: "busy", shown: {status: "busy"}, time: "", text: ""},
  {name: "no arrival soon", shown: {status: "arrivals", age_minutes: 0, arrivals: []}, time: "", text: ""},
  {name: "an arrival in minutes", shown: {status: "arrivals", age_minutes: 0, arrivals: [arrival]}, time: "2 min", text: "E 2 min"},
  {name: "an arrival now", shown: {status: "arrivals", age_minutes: 0, arrivals: [{...arrival, minutes: 0}]}, time: "now", text: "E now"},
  {name: "an arrival with no route", shown: {status: "arrivals", age_minutes: 0, arrivals: [{...arrival, route: null}]}, time: "2 min", text: "2 min"}
]

for (const {name, shown, time, text} of arrivalCases) {
  deepStrictEqual(nextArrivalTimeText(shown), time, `time: ${name}`)
  deepStrictEqual(nextArrivalText(shown), text, `text: ${name}`)
}

const scheduledArrival = {...arrival, route: "5", headsign: "Shoreline", minutes: 7, predicted: false}

const liveCases = [
  {
    name: "a predicted and a scheduled arrival",
    shown: {status: "arrivals", age_minutes: 0, arrivals: [arrival, scheduledArrival]},
    live: [true, false],
    isNextLive: true
  },
  {
    name: "a scheduled arrival first",
    shown: {status: "arrivals", age_minutes: 2, arrivals: [scheduledArrival, arrival]},
    live: [false, true],
    isNextLive: false
  },
  {
    name: "the saved schedules' arrivals",
    shown: {status: "arrivals", age_minutes: 0, scheduled: true, arrivals: [scheduledArrival]},
    live: [false],
    isNextLive: false
  },
  {
    name: "no arrival soon",
    shown: {status: "arrivals", age_minutes: 0, arrivals: []},
    live: [],
    isNextLive: false
  },
  {
    name: "waiting",
    shown: {status: "waiting"},
    live: [],
    isNextLive: false
  }
]

function rowIsLive(row) {
  return row.isLive
}

function rowsLive(shown) {
  const rows = arrivalRows(shown)

  if (rows.kind === "rows") {
    return Array.from(rows.rows, rowIsLive)
  }

  return []
}

for (const {name, shown, live, isNextLive} of liveCases) {
  deepStrictEqual(rowsLive(shown), live, `live dots: ${name}`)
  deepStrictEqual(isNextArrivalLive(shown), isNextLive, `next live: ${name}`)
}

const liveRow = {route: "E Line", color: "#b91c1c", headsign: "Aurora Village", minutes: 2, predicted: true}
const scheduledRow = {route: "49", color: null, headsign: "University District", minutes: 11, predicted: false}

const rowCases = [
  {name: "rows while waiting", shown: {status: "waiting"}, rows: {kind: ArrivalRowsKind.note, text: "Waiting for this stop's arrivals"}},
  {name: "rows of a refused stop", shown: {status: "refused"}, rows: {kind: ArrivalRowsKind.note, text: "No arrivals for this stop"}},
  {
    name: "rows of a busy page",
    shown: {status: "busy"},
    rows: {kind: ArrivalRowsKind.note, text: "Too many stops open; close one to see this stop's arrivals"}
  },
  {
    name: "rows with no arrival soon",
    shown: {status: "arrivals", age_minutes: 0, arrivals: []},
    rows: {kind: ArrivalRowsKind.note, text: "No arrivals soon"}
  },
  {
    name: "a live arrival on a route with a color and a scheduled one on a route with none",
    shown: {status: "arrivals", age_minutes: 0, arrivals: [liveRow, scheduledRow]},
    rows: {
      kind: ArrivalRowsKind.rows,
      rows: [
        {route: "E Line", color: "#b91c1c", headsign: "Aurora Village", time: "2 min", isLive: true, vehicleId: null},
        {route: "49", color: null, headsign: "University District", time: "11 min", isLive: false, vehicleId: null}
      ]
    }
  },
  {
    name: "an arrival now, with no route and no headsign",
    shown: {status: "arrivals", age_minutes: 0, arrivals: [{route: null, color: null, headsign: null, minutes: 0, predicted: true}]},
    rows: {kind: ArrivalRowsKind.rows, rows: [{route: null, color: null, headsign: null, time: "now", isLive: true, vehicleId: null}]}
  },
  {
    name: "a saved schedule's arrival, which names no color",
    shown: {status: "arrivals", age_minutes: 0, scheduled: true, arrivals: [{route: "49", headsign: null, minutes: 3, predicted: false}]},
    rows: {kind: ArrivalRowsKind.rows, rows: [{route: "49", color: null, headsign: null, time: "3 min", isLive: false, vehicleId: null}]}
  },
  {
    name: "a live arrival names its vehicle, which a scheduled one does not, whatever its feed names",
    shown: {
      status: "arrivals",
      age_minutes: 0,
      arrivals: [
        {...liveRow, vehicle_id: "1_4342"},
        {...scheduledRow, vehicle_id: "1_77"},
        {...liveRow, vehicle_id: null},
        {...liveRow, vehicle_id: ""}
      ]
    },
    rows: {
      kind: ArrivalRowsKind.rows,
      rows: [
        {route: "E Line", color: "#b91c1c", headsign: "Aurora Village", time: "2 min", isLive: true, vehicleId: "1_4342"},
        {route: "49", color: null, headsign: "University District", time: "11 min", isLive: false, vehicleId: null},
        {route: "E Line", color: "#b91c1c", headsign: "Aurora Village", time: "2 min", isLive: true, vehicleId: null},
        {route: "E Line", color: "#b91c1c", headsign: "Aurora Village", time: "2 min", isLive: true, vehicleId: null}
      ]
    }
  }
]

for (const {name, shown, rows} of rowCases) {
  deepStrictEqual(arrivalRows(shown), rows, name)
}

// The answers of a region with no live arrival source, at 3 pm on Monday
// December 28 on its own clock.
const EASTERN = "America/New_York"
const PACIFIC = "America/Los_Angeles"
const SCHEDULE_NOW_MS = Date.parse("2026-12-28T15:00:00-05:00")
const SCHEDULE_COUNT_MAX = 8

function departureAt(at) {
  return {route: "5", color: null, headsign: "Shoreline", minutes: 0, time_ms: Date.parse(at), predicted: false, vehicle_id: null}
}

function scheduleAnswer({kind, departures, departure}) {
  const schedule = {kind, time_zone: EASTERN, date: "2026-12-28"}

  if (departure !== undefined) {
    schedule.departure = departure
  }

  const answer = {stop_id: "ART_1", status: "arrivals", arrivals: departures, schedule}
  return shownAt({shown: answer, nowMs: SCHEDULE_NOW_MS, countMax: SCHEDULE_COUNT_MAX})
}

function rowOf(time) {
  return {route: "5", color: null, headsign: "Shoreline", time, isLive: false, vehicleId: null}
}

const afterMidnight = departureAt("2026-12-29T00:40:00-05:00")
const lateDepartures = [
  departureAt("2026-12-28T15:07:00-05:00"),
  departureAt("2026-12-28T16:00:00-05:00"),
  departureAt("2026-12-28T16:01:00-05:00"),
  afterMidnight
]
const tomorrowsFirst = departureAt("2026-12-29T05:12:00-05:00")
const waitingRows = {kind: ArrivalRowsKind.note, text: "Waiting for this stop's arrivals"}
const listedAnswer = scheduleAnswer({kind: ScheduleKind.departures, departures: lateDepartures})
const afterMidnightAnswer = scheduleAnswer({kind: ScheduleKind.departures, departures: [afterMidnight]})
const tomorrowAnswer = scheduleAnswer({kind: ScheduleKind.firstTomorrow, departures: [], departure: tomorrowsFirst})
const passedAnswer = scheduleAnswer({kind: ScheduleKind.departures, departures: [departureAt("2026-12-28T14:59:00-05:00")]})
const noneLeftAnswer = scheduleAnswer({kind: ScheduleKind.noneLeft, departures: []})
const noRouteAnswer = scheduleAnswer({kind: ScheduleKind.noRoute, departures: []})

const scheduleCases = [
  {
    name: "departures in minutes up to an hour and on the clock after it",
    shown: listedAnswer,
    deviceTimeZone: EASTERN,
    rows: {kind: ArrivalRowsKind.rows, rows: [rowOf("7 min"), rowOf("60 min"), rowOf("4:01 pm"), rowOf("Tue 12:40 am")]},
    badge: "5 7 min"
  },
  {
    name: "departures on a device in another zone",
    shown: listedAnswer,
    deviceTimeZone: PACIFIC,
    rows: {kind: ArrivalRowsKind.rows, rows: [rowOf("7 min"), rowOf("60 min"), rowOf("4:01 pm EST"), rowOf("Tue 12:40 am EST")]},
    badge: "5 7 min"
  },
  {
    name: "a bus after midnight alone",
    shown: afterMidnightAnswer,
    deviceTimeZone: EASTERN,
    rows: {kind: ArrivalRowsKind.rows, rows: [rowOf("Tue 12:40 am")]},
    badge: "5 12:40 am"
  },
  {
    name: "a bus after midnight alone on a device in another zone",
    shown: afterMidnightAnswer,
    deviceTimeZone: PACIFIC,
    rows: {kind: ArrivalRowsKind.rows, rows: [rowOf("Tue 12:40 am EST")]},
    badge: "5 12:40 am EST"
  },
  {
    name: "none left today",
    shown: tomorrowAnswer,
    deviceTimeZone: EASTERN,
    rows: {kind: ArrivalRowsKind.message, message: {headline: "No more today", caption: "Next: Tue 5:12 am"}},
    badge: ""
  },
  {
    name: "none left today on a device in another zone",
    shown: tomorrowAnswer,
    deviceTimeZone: PACIFIC,
    rows: {kind: ArrivalRowsKind.message, message: {headline: "No more today", caption: "Next: Tue 5:12 am EST"}},
    badge: ""
  },
  {name: "every departure passed", shown: passedAnswer, deviceTimeZone: EASTERN, rows: waitingRows, badge: ""},
  {
    name: "none today or tomorrow",
    shown: noneLeftAnswer,
    deviceTimeZone: EASTERN,
    rows: {kind: ArrivalRowsKind.message, message: {headline: "No more service today or tomorrow", caption: "Times are shown through tomorrow."}},
    badge: ""
  },
  {
    name: "no route",
    shown: noRouteAnswer,
    deviceTimeZone: EASTERN,
    rows: {kind: ArrivalRowsKind.note, text: "The schedules list no route at this stop"},
    badge: ""
  }
]

// The device's zone is the process's, which Node reads from TZ at each use.
for (const {name, shown, deviceTimeZone, rows, badge} of scheduleCases) {
  process.env.TZ = deviceTimeZone
  deepStrictEqual(arrivalRows(shown), rows, name)
  deepStrictEqual(nextArrivalText(shown), badge, `badge: ${name}`)
  deepStrictEqual(isNextArrivalLive(shown), false, `next live: ${name}`)
}

const MARGIN_PIXELS = 96
const phone = {viewWidth: 390, viewHeight: 844, insets: {left: 0, bottom: 506}}
const desktop = {viewWidth: 1280, viewHeight: 800, insets: {left: 372, bottom: 0}}

const revealCases = [
  {name: "a point above a phone's sheet", view: phone, point: {x: 200, y: 150}, expected: {x: 0, y: 0}},
  {name: "a point under a phone's sheet", view: phone, point: {x: 200, y: 600}, expected: {x: 0, y: 431}},
  {name: "a point just above a phone's sheet", view: phone, point: {x: 200, y: 300}, expected: {x: 0, y: 131}},
  {name: "a point beside a desktop's panel", view: desktop, point: {x: 800, y: 400}, expected: {x: 0, y: 0}},
  {name: "a point under a desktop's panel", view: desktop, point: {x: 200, y: 400}, expected: {x: -626, y: 0}}
]

for (const {name, view, point, expected} of revealCases) {
  deepStrictEqual(revealOffset({...view, point, marginPixels: MARGIN_PIXELS}), expected, name)
}

const caseCount = arrivalCases.length + liveCases.length + rowCases.length + scheduleCases.length + revealCases.length
console.log(`${caseCount} cases passed`)
