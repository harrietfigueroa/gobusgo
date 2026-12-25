// Decodes the shared routing snapshot fixtures through the binding and
// compares each file's columns with the expected records beside them, then
// checks that each case of the shared refusal table, a fixture with one rule
// of the format broken, is refused for the reason the table names.

import Foundation
import GobusgoCore
import Testing

@Suite struct RoutingSnapshotTests {
  @Test func stopsDecodeToTheExpectedRecords() throws {
    let stopIds = try expectedRecords(\.stops)
    let outcome = decodeStops(bytes: try SnapshotFile.stops.bytes())
    #expect(outcome == .decoded(stopIds: stopIds))
  }

  @Test func tripsDecodeToTheExpectedRecords() throws {
    let records = try expectedRecords(\.trips)
    let trips = records.map { record in
      Trip(id: record.id, routeId: record.routeId, serviceDayOffset: record.serviceDayOffset)
    }
    let outcome = decodeTrips(bytes: try SnapshotFile.trips.bytes())
    #expect(outcome == .decoded(trips: trips))
  }

  @Test func transfersDecodeToTheExpectedColumns() throws {
    let records = try expectedRecords(\.transfers)
    let transfers = Transfers(
      fromStop: records.map(\.fromStop),
      toStop: records.map(\.toStop),
      durationS: records.map(\.durationS)
    )
    let outcome = decodeTransfers(bytes: try SnapshotFile.transfers.bytes())
    #expect(outcome == .decoded(transfers: transfers))
  }

  @Test func connectionsDecodeToTheExpectedColumns() throws {
    let records = try expectedRecords(\.connections)
    let connections = Connections(
      departureS: records.map(\.departureS),
      arrivalS: records.map(\.arrivalS),
      departureStop: records.map(\.departureStop),
      arrivalStop: records.map(\.arrivalStop),
      trip: records.map(\.trip),
      sequence: records.map(\.sequence),
      boarding: flagColumn(records.map(\.boarding)),
      alighting: flagColumn(records.map(\.alighting))
    )
    let outcome = decodeConnections(bytes: try SnapshotFile.connections.bytes())
    #expect(outcome == .decoded(connections: connections))
  }

  @Test func positionsDecodeToTheExpectedColumns() throws {
    let records = try expectedRecords(\.positions)
    let positions = SnapshotPositions(
      latMicrodegrees: records.map(\.latMicrodegrees),
      lonMicrodegrees: records.map(\.lonMicrodegrees)
    )
    let outcome = decodePositions(bytes: try SnapshotFile.positions.bytes())
    #expect(outcome == .decoded(positions: positions))
  }

  @Test func refusalTableHoldsCases() throws {
    let cases = try refusalCases()
    #expect(!cases.isEmpty)
  }

  @Test(arguments: try refusalCases())
  func brokenFileIsRefused(_ refusalCase: RefusalCase) throws {
    let bytes = try refusalCase.file.bytes()
    let broken = try editedBytes(bytes, edits: refusalCase.edits)
    let reading = SnapshotReading(decoder: refusalCase.decoder, bytes: broken)
    #expect(reading.name == refusalCase.reason)
  }
}

/// A file of the snapshot, which the refusal table names its decoder by too.
enum SnapshotFile: String, Decodable, Sendable {
  case stops, trips, transfers, connections, positions

  func bytes() throws -> Data {
    try fixtureBytes("routing/v2/\(rawValue).bin")
  }
}

struct RefusalCase: Decodable, Sendable, CustomTestStringConvertible {
  let name: String
  let file: SnapshotFile
  let decoder: SnapshotFile
  let edits: [ByteEdit]
  let reason: String

  var testDescription: String { name }
}

private struct RefusalTable: Decodable {
  let cases: [RefusalCase]
}

private func refusalCases() throws -> [RefusalCase] {
  try fixtureValue(RefusalTable.self, at: "routing/v2/refusals.json").cases
}

private struct ExpectedSnapshot: Decodable {
  struct TripRecord: Decodable {
    let id: String
    let routeId: String
    let serviceDayOffset: UInt8
  }

  struct TransferRecord: Decodable {
    let fromStop: UInt32
    let toStop: UInt32
    let durationS: UInt32
  }

  struct ConnectionRecord: Decodable {
    let departureS: Int32
    let arrivalS: Int32
    let departureStop: UInt32
    let arrivalStop: UInt32
    let trip: UInt32
    let sequence: UInt16
    let boarding: Bool
    let alighting: Bool
  }

  struct PositionRecord: Decodable {
    let latMicrodegrees: Int32
    let lonMicrodegrees: Int32
  }

  let stops: [String]
  let trips: [TripRecord]
  let transfers: [TransferRecord]
  let connections: [ConnectionRecord]
  let positions: [PositionRecord]
}

private func expectedRecords<Record>(
  _ list: KeyPath<ExpectedSnapshot, [Record]>
) throws -> [Record] {
  let expected = try fixtureValue(ExpectedSnapshot.self, at: "routing/v2/expected.json")
  let records = expected[keyPath: list]
  try #require(!records.isEmpty)
  return records
}

// The decoder writes a flag as the byte 1 or 0.
private func flagColumn(_ flags: [Bool]) -> Data {
  let bytes: [UInt8] = flags.map { flag in
    if flag { 1 } else { 0 }
  }
  return Data(bytes)
}

/// What a decoder made of a file, without the records.
private enum SnapshotReading {
  case decoded
  case refused(SnapshotRefusal)

  init(decoder: SnapshotFile, bytes: Data) {
    switch decoder {
    case .stops:
      self.init(decodeStops(bytes: bytes))
    case .trips:
      self.init(decodeTrips(bytes: bytes))
    case .transfers:
      self.init(decodeTransfers(bytes: bytes))
    case .connections:
      self.init(decodeConnections(bytes: bytes))
    case .positions:
      self.init(decodePositions(bytes: bytes))
    }
  }

  private init(_ outcome: StopsOutcome) {
    switch outcome {
    case .decoded: self = .decoded
    case .refused(let reason): self = .refused(reason)
    }
  }

  private init(_ outcome: TripsOutcome) {
    switch outcome {
    case .decoded: self = .decoded
    case .refused(let reason): self = .refused(reason)
    }
  }

  private init(_ outcome: TransfersOutcome) {
    switch outcome {
    case .decoded: self = .decoded
    case .refused(let reason): self = .refused(reason)
    }
  }

  private init(_ outcome: ConnectionsOutcome) {
    switch outcome {
    case .decoded: self = .decoded
    case .refused(let reason): self = .refused(reason)
    }
  }

  private init(_ outcome: PositionsOutcome) {
    switch outcome {
    case .decoded: self = .decoded
    case .refused(let reason): self = .refused(reason)
    }
  }

  /// The name the refusal table gives a reason, and `decoded` for a file that
  /// was not refused.
  var name: String {
    switch self {
    case .decoded: "decoded"
    case .refused(.invalidHeader): "invalidHeader"
    case .refused(.unsupportedVersion): "unsupportedVersion"
    case .refused(.invalidLength): "invalidLength"
    case .refused(.invalidText): "invalidText"
    case .refused(.invalidPosition): "invalidPosition"
    }
  }
}
