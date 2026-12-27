// The routing engine's shared fixture in the terms an implementation takes: a
// case's engine as `createEngine`'s arguments, and a query routed by its kind.
// The implementation is an argument, so this file names none.

import {assertCondition, unreachable} from "../../assets/js/core/assert.js"

const CONNECTION_COLUMNS = Object.freeze({
  departureS: Int32Array,
  arrivalS: Int32Array,
  departureStop: Uint32Array,
  arrivalStop: Uint32Array,
  trip: Uint32Array,
  sequence: Uint16Array,
  boarding: Uint8Array,
  alighting: Uint8Array
})
const TRANSFER_COLUMNS = Object.freeze({fromStop: Uint32Array, toStop: Uint32Array, durationS: Uint32Array})

/** The kinds of a fixture's query: leaving at a time, or arriving by one. */
export const QueryKind = Object.freeze({leaving: "leaving", arrivingBy: "arrivingBy"})

function typedColumns({columns, types}) {
  const columnNames = Object.keys(columns).join(", ")
  const typeNames = Object.keys(types).join(", ")
  assertCondition(columnNames === typeNames, `engine queries: the fixture's columns are ${columnNames}, not ${typeNames}`)
  const result = {}

  for (const [name, Column] of Object.entries(types)) {
    result[name] = Column.from(columns[name])
  }

  return result
}

/** `createEngine`'s arguments for a case of `expected.json`, each column a typed array. */
export function engineArguments(engineCase) {
  const {engine} = engineCase
  const connections = typedColumns({columns: engine.connections, types: CONNECTION_COLUMNS})
  const transfers = typedColumns({columns: engine.transfers, types: TRANSFER_COLUMNS})
  return {stopCount: engine.stopCount, connections, transfers, minimumTransferS: engine.minimumTransferS}
}

/** The frontier `routingEngine` answers `query` with, over an engine its own `createEngine` built. */
export function routed({routingEngine, engine, kind, query}) {
  switch (kind) {
    case QueryKind.leaving:
      return routingEngine.route(engine, query)
    case QueryKind.arrivingBy:
      return routingEngine.routeArrivingBy(engine, query)
    default:
      return unreachable(kind, "routing engine conformance: a query of unknown kind")
  }
}
