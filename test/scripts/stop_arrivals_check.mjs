// Checks which of a stop's arrivals `writeArrivals` leaves shown while the
// page is offline, and that it writes an element again where an answer from
// another source has the same rows. It writes into elements of a stand-in
// for the document written out here, which holds what an element is given,
// and reads the class the stylesheet hides offline and the note it shows
// only then. Run it with `node test/scripts/stop_arrivals_check.mjs`; it
// exits non-zero on the first case that differs.

import {deepStrictEqual} from "node:assert/strict"
import {ScheduleKind, shownAt} from "../../assets/js/arrival_countdown.js"
import {NO_YOUR_BUS} from "../../assets/js/journey_stop_marks.js"
import {OFFLINE_NOTE_CLASS_NAME, writeArrivals} from "../../assets/js/stop_arrivals.js"

const NEEDS_CONNECTION_CLASS_NAME = "needs-connection"
const NOW_MS = Date.parse("2026-12-28T15:00:00-05:00")
const ARRIVAL_COUNT_MAX = 8

class StandInElement {
  className = ""
  style = {}
  dataset = {}
  children = []

  constructor(tagName) {
    this.tagName = tagName
    this.classList = {
      toggle: (name, isSet) => {
        const kept = this.className.split(" ").filter((held) => held !== name && held !== "")

        if (isSet) {
          kept.push(name)
        }

        this.className = kept.join(" ")
      }
    }
  }

  get childElementCount() {
    return this.children.filter((child) => child instanceof StandInElement).length
  }

  get textContent() {
    return this.children.map((child) => {
      if (child instanceof StandInElement) {
        return child.textContent
      }

      return child
    }).join("")
  }

  set textContent(text) {
    this.children = [text]
  }

  append(...children) {
    this.children.push(...children)
  }

  replaceChildren(...children) {
    this.children = children
  }

  setAttribute() {}
}

globalThis.document = {activeElement: null, createElement: (tagName) => new StandInElement(tagName)}

const departure = {route: "5", color: null, headsign: "Shoreline", minutes: 7, time_ms: NOW_MS + 7 * 60 * 1000 + 1, predicted: false, vehicle_id: null}

function scheduleAnswer(arrivals) {
  const schedule = {kind: ScheduleKind.departures, time_zone: "America/New_York", date: "2026-12-28"}
  return shownAt({shown: {stop_id: "art_7", status: "arrivals", arrivals, schedule}, nowMs: NOW_MS, countMax: ARRIVAL_COUNT_MAX})
}

const waiting = {stop_id: "art_7", status: "waiting"}
const live = {stop_id: "art_7", status: "arrivals", age_minutes: 0, arrivals: [departure]}
const saved = {...live, scheduled: true}
const scheduled = scheduleAnswer([departure])
const spent = scheduleAnswer([{...departure, time_ms: NOW_MS - 1}])

const LIVE_NOTE = "Live arrivals need a connection. They come back when you're online."
const MORE_NOTE = "More times need a connection. They come back when you're online."

function write({element, shown}) {
  writeArrivals({element, shown, withKey: true, yourBus: NO_YOUR_BUS, canFollow: false})
}

// What the stylesheet hides of `element` while the page is offline, what it
// leaves shown, and the texts of the notes it shows only then.
function reading(element) {
  const hiddenOffline = []
  const shownOffline = []
  const notes = []

  for (const child of element.children) {
    const classNames = child.className.split(" ")

    if (classNames.includes(OFFLINE_NOTE_CLASS_NAME)) {
      notes.push(child.textContent)
    } else if (classNames.includes(NEEDS_CONNECTION_CLASS_NAME)) {
      hiddenOffline.push(child.tagName)
    } else {
      shownOffline.push(child.tagName)
    }
  }

  return {hiddenOffline, shownOffline, notes}
}

const offlineCases = [
  {name: "live arrivals", shown: live, expected: {hiddenOffline: ["ul", "p"], shownOffline: [], notes: [LIVE_NOTE]}},
  {name: "saved schedules' arrivals", shown: saved, expected: {hiddenOffline: [], shownOffline: ["ul", "p"], notes: []}},
  {name: "scheduled departures", shown: scheduled, expected: {hiddenOffline: [], shownOffline: ["ul", "p"], notes: []}},
  {name: "scheduled departures that have all passed", shown: spent, expected: {hiddenOffline: ["p"], shownOffline: [], notes: [MORE_NOTE]}}
]

for (const {name, shown, expected} of offlineCases) {
  const element = new StandInElement("div")
  write({element, shown})
  deepStrictEqual(reading(element), expected, `offline: ${name}`)
}

// Each pair has rows that read the same, so only where they come from differs.
const rewriteCases = [
  {name: "live arrivals, then the saved schedules'", first: live, second: saved},
  {name: "a stop awaited, then departures that have all passed", first: waiting, second: spent}
]

for (const {name, first, second} of rewriteCases) {
  const rewritten = new StandInElement("div")
  const fresh = new StandInElement("div")
  write({element: rewritten, shown: first})
  write({element: rewritten, shown: second})
  write({element: fresh, shown: second})
  deepStrictEqual(reading(rewritten), reading(fresh), `offline after another source: ${name}`)
  deepStrictEqual(rewritten.textContent, fresh.textContent, `texts after another source: ${name}`)
}

const caseCount = offlineCases.length + rewriteCases.length
console.log(`${caseCount} cases passed`)
