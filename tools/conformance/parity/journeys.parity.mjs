// Checks that the engine of every implementation of the core answers the
// same journey queries alike over a real routing snapshot. The queries are
// seeded, drawn as the routing benchmark draws them, each leaving at a time
// and arriving by one: 200 between stops of the date running now, 100 from a
// position beside a stop of it, and 100 at the edge of a date, late on the
// date running now or early on the next, which go on into the other date
// where the first has no journey. The JavaScript journeys drive each query
// through startQuery and resumeQuery over the same fetched files with the
// engine of each implementation, and each answer must equal the first
// implementation's. The files come from the site GOBUSGO_FILE_ORIGIN names,
// through the test server, and each browser fetches a file once.

import {beforeAll, describe, expect, test} from "vitest"
import {commands} from "vitest/browser"
import {unreachable} from "../../../assets/js/core/assert.js"
import {bothImplementationsWith, implementationsWith} from "../implementations.mjs"

const MANIFEST_PATH = "/api/routing/manifest"
const QUERY_COUNT = 200
const ADDED_QUERY_COUNT = 100
const QUERY_SEED = 232
const HOUR_SECONDS = 60 * 60
const DEPARTURE_HOUR_MIN = 6
const DEPARTURE_HOUR_SPAN = 16
const LATE_HOUR_MIN = 22
const LATE_HOUR_SPAN = 2
const EARLY_HOUR_SPAN = 5
const MICRODEGREES_PER_DEGREE = 1000000
// About 44 m, so a walk from the position takes time and the stop it stands
// beside stays within the walking radius.
const POSITION_NORTH_MICRODEGREES = 400
const LCG_MULTIPLIER = 1664525
const LCG_INCREMENT = 1013904223
const LCG_MODULUS = 4294967296
const TEXT_DECODER = new TextDecoder()

const [{routingJourneys, routingSnapshot}] = implementationsWith("routingJourneys", "routingSnapshot")
const {FetchKind, FromKind, JourneysKind, StepKind, TimeKind} = routingJourneys
// The reference every other engine is compared with.
const [reference, ...others] = bothImplementationsWith("routingEngine")

const SearchKind = Object.freeze({stop: "stop", position: "position", dateEdge: "dateEdge"})

// The benchmark's generator: the same draws in every run, as fractions of the
// date's stop count and of the hours a search draws its time from.
function seededQueries() {
  let state = QUERY_SEED
  const result = []

  function next() {
    state = (state * LCG_MULTIPLIER + LCG_INCREMENT) % LCG_MODULUS
    return state / LCG_MODULUS
  }

  for (let index = 0; index < QUERY_COUNT; index++) {
    const sourceFraction = next()
    const targetFraction = next()
    const timeFraction = next()
    result.push({index, sourceFraction, targetFraction, timeFraction})
  }

  return result
}

const queries = seededQueries()
const fetchedByPath = new Map()
const shared = {}

function bufferOf(encoded) {
  const text = atob(encoded)
  const bytes = Uint8Array.from(text, charCode)
  return bytes.buffer
}

function charCode(character) {
  return character.charCodeAt(0)
}

// The bytes of `path`, fetched once for this browser.
async function fileBuffer(path) {
  if (fetchedByPath.has(path)) {
    return fetchedByPath.get(path)
  }

  const encoded = await commands.fileFromOrigin(path)
  const buffer = bufferOf(encoded)
  fetchedByPath.set(path, buffer)
  return buffer
}

async function decodedFile({path, decode}) {
  const buffer = await fileBuffer(path)
  const result = decode(buffer)
  expect(result.kind).toBe(routingSnapshot.DecodeKind.decoded)
  return result.records
}

function byServiceDayStart(left, right) {
  return left.serviceDayStartMs - right.serviceDayStartMs
}

// The date running now, and the one after it, which the site publishes ahead.
async function loadSnapshot() {
  const manifestBuffer = await fileBuffer(MANIFEST_PATH)
  const manifestText = TEXT_DECODER.decode(manifestBuffer)
  shared.manifest = JSON.parse(manifestText)
  const now = routingJourneys.serviceDateAt({manifest: shared.manifest, departureMs: Date.now()})
  expect(now.kind).toBe(routingJourneys.ServiceDateKind.found)
  // `sort` orders in place, so it is given a copy and the manifest stays as fetched.
  const entries = Array.from(shared.manifest.snapshots).sort(byServiceDayStart)
  const entryIndex = entries.findIndex((entry) => entry.serviceDate === now.serviceDate)
  const entry = entries[entryIndex]
  const nextEntry = entries[entryIndex + 1]
  expect(nextEntry, "the site publishes the date after the one running now").toBeDefined()
  shared.serviceDate = entry.serviceDate
  shared.nextServiceDate = nextEntry.serviceDate
  shared.stopIds = await decodedFile({path: entry.files.stops.path, decode: routingSnapshot.decodeStops})
  shared.positions = await decodedFile({path: entry.files.positions.path, decode: routingSnapshot.decodePositions})
}

beforeAll(loadSnapshot)

function pathOf(file) {
  return file.path
}

// How many dates' snapshots a query read, by the stops files it held.
function dateCountOf(held) {
  let dateCount = 0

  for (const entry of shared.manifest.snapshots) {
    if (held.has(entry.files.stops.path)) {
      dateCount += 1
    }
  }

  return dateCount
}

// The answer with one implementation's engine, the query driven over the
// fetched files, and the count of dates it read.
async function answerOf({engine, request}) {
  const {manifest} = shared
  const held = new Map()
  let {state, step} = routingJourneys.startQuery({manifest, request, engine})

  for (let round = 0; round < routingJourneys.ROUND_COUNT_MAX; round++) {
    if (step.kind === StepKind.done) {
      return {answer: step.answer, dateCount: dateCountOf(held)}
    }

    const paths = Array.from(step.files, pathOf)
    const fetched = []

    for (const path of paths) {
      const buffer = await fileBuffer(path)
      held.set(path, buffer)
      fetched.push({kind: FetchKind.fetched, buffer})
    }

    const resumed = routingJourneys.resumeQuery({manifest, state, fetched, files: held, engine})
    state = resumed.state
    step = resumed.step
  }

  return expect.unreachable("parity: a query asked for files past the round bound")
}

function stopIdAt(fraction) {
  const {stopIds} = shared
  return stopIds[Math.floor(fraction * stopIds.length)]
}

// The position just north of the first stop at or after `fraction` of the
// stops whose position the snapshot knows.
function positionBeside(fraction) {
  const {latMicrodegrees, lonMicrodegrees} = shared.positions
  const firstStop = Math.floor(fraction * latMicrodegrees.length)

  for (let stop = firstStop; stop < latMicrodegrees.length; stop++) {
    if (latMicrodegrees[stop] !== routingSnapshot.POSITION_UNKNOWN_MICRODEGREES) {
      const lat = (latMicrodegrees[stop] + POSITION_NORTH_MICRODEGREES) / MICRODEGREES_PER_DEGREE
      const lon = lonMicrodegrees[stop] / MICRODEGREES_PER_DEGREE
      return {kind: FromKind.position, lat, lon}
    }
  }

  return expect.unreachable("parity: no stop after the one drawn has a known position")
}

function secondsAt({hourMin, hourSpan, fraction}) {
  const hours = hourMin + fraction * hourSpan
  return Math.floor(hours * HOUR_SECONDS)
}

function daytimeRequest({query, kind, from}) {
  const seconds = secondsAt({hourMin: DEPARTURE_HOUR_MIN, hourSpan: DEPARTURE_HOUR_SPAN, fraction: query.timeFraction})
  return {kind, serviceDate: shared.serviceDate, seconds, from, toStopId: stopIdAt(query.targetFraction)}
}

// Late on the date running now for a query leaving at a time, and early on
// the next date for one arriving by a time, so either crosses the same midnight.
function dateEdgeRequest({query, kind, from}) {
  const toStopId = stopIdAt(query.targetFraction)

  switch (kind) {
    case TimeKind.leaving: {
      const seconds = secondsAt({hourMin: LATE_HOUR_MIN, hourSpan: LATE_HOUR_SPAN, fraction: query.timeFraction})
      return {kind, serviceDate: shared.serviceDate, seconds, from, toStopId}
    }
    case TimeKind.arrivingBy: {
      const seconds = secondsAt({hourMin: 0, hourSpan: EARLY_HOUR_SPAN, fraction: query.timeFraction})
      return {kind, serviceDate: shared.nextServiceDate, seconds, from, toStopId}
    }
    default:
      return unreachable(kind, "parity: a time of unknown kind")
  }
}

function requestOf({query, search, kind}) {
  const fromStop = {kind: FromKind.stop, stopId: stopIdAt(query.sourceFraction)}

  switch (search) {
    case SearchKind.stop:
      return daytimeRequest({query, kind, from: fromStop})
    case SearchKind.position:
      return daytimeRequest({query, kind, from: positionBeside(query.sourceFraction)})
    case SearchKind.dateEdge:
      return dateEdgeRequest({query, kind, from: fromStop})
    default:
      return unreachable(search, "parity: a search of unknown kind")
  }
}

const searches = [
  {name: "from a stop, leaving", search: SearchKind.stop, kind: TimeKind.leaving, queryCount: QUERY_COUNT, dateCountMin: 1},
  {name: "from a stop, arriving by", search: SearchKind.stop, kind: TimeKind.arrivingBy, queryCount: QUERY_COUNT, dateCountMin: 1},
  {name: "from a position, leaving", search: SearchKind.position, kind: TimeKind.leaving, queryCount: ADDED_QUERY_COUNT, dateCountMin: 1},
  {name: "from a position, arriving by", search: SearchKind.position, kind: TimeKind.arrivingBy, queryCount: ADDED_QUERY_COUNT, dateCountMin: 1},
  {name: "at the edge of a date, leaving", search: SearchKind.dateEdge, kind: TimeKind.leaving, queryCount: ADDED_QUERY_COUNT, dateCountMin: 2},
  {name: "at the edge of a date, arriving by", search: SearchKind.dateEdge, kind: TimeKind.arrivingBy, queryCount: ADDED_QUERY_COUNT, dateCountMin: 2}
]

function journeysOfSearch({name, search, kind, queryCount, dateCountMin}) {
  const tally = {compared: 0, found: 0, foundOverDates: 0}

  async function queryAgrees(query) {
    const request = requestOf({query, search, kind})
    const expected = await answerOf({engine: reference.routingEngine, request})

    for (const implementation of others) {
      const answered = await answerOf({engine: implementation.routingEngine, request})
      expect(answered, implementation.name).toStrictEqual(expected)
      tally.compared += 1
    }

    if (expected.answer.kind === JourneysKind.found) {
      tally.found += 1

      if (expected.dateCount >= dateCountMin) {
        tally.foundOverDates += 1
      }
    }
  }

  test.each(queries.slice(0, queryCount))("query $index", queryAgrees)

  // The engines agreeing on queries that find nothing, or that never leave
  // their first date, says little, so each search finds journeys of its kind.
  test("the queries found journeys", () => {
    console.info(`parity: journeys ${name}: ${JSON.stringify(tally)}`)
    expect(tally.compared).toBe(queryCount * others.length)
    expect(tally.foundOverDates).toBeGreaterThan(0)
  })
}

describe.each(searches)("journeys $name", journeysOfSearch)
