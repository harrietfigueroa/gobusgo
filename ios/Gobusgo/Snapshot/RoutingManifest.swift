// Reads the routing manifest, which comes from outside the app, into values
// the rest of the app can trust: every count and size is bounded and every
// address is on the site's own origin. Everything here is pure.

import Foundation
import GobusgoCore

/// The snapshot of one service date, as the manifest names it.
struct RoutingSnapshot: Equatable, Sendable {
  /// Midnight UTC of the calendar date the snapshot is named by.
  let serviceDate: Date

  /// The instant the snapshot's departure times count from.
  let serviceDayStart: Date

  let lastDeparture: Date

  /// The four tables, then the connection chunks in the manifest's order.
  let files: [SnapshotFile]
}

struct SnapshotFile: Equatable, Sendable {
  let contents: SnapshotFileContents
  let url: URL
  let byteCount: Int
  let sha256: String
}

enum SnapshotFileContents: Equatable, Sendable {
  case stops
  case trips
  case transfers
  case positions
  case connections(chunkNumber: Int, connectionCount: Int)
}

/// Why a manifest was refused.
enum ManifestRefusal: Error, Equatable, Sendable {
  case malformed
  case unsupportedVersion(Int)
  case tooManySnapshots
  case tooManyChunks
  case invalidServiceDate
  case invalidFileSize
  case snapshotTooLarge
  case foreignAddress
}

let snapshotCountMax = 16
let chunkCountMax = 48
let fileByteCountMax = 8 * 1024 * 1024
let snapshotByteCountMax = 64 * 1024 * 1024

/// The snapshots the manifest `bytes` names, each file's path resolved
/// against `origin`, in the manifest's order.
func readManifest(_ bytes: Data, origin: URL) -> Result<[RoutingSnapshot], ManifestRefusal> {
  // The version is read alone first, since another version may hold any shape.
  guard let version = try? JSONDecoder().decode(VersionRecord.self, from: bytes) else {
    return .failure(.malformed)
  }

  guard version.formatVersion == Int(routingSnapshotFormatVersion()) else {
    return .failure(.unsupportedVersion(version.formatVersion))
  }

  guard let manifest = try? JSONDecoder().decode(ManifestRecord.self, from: bytes) else {
    return .failure(.malformed)
  }

  guard manifest.snapshots.count <= snapshotCountMax else {
    return .failure(.tooManySnapshots)
  }

  var snapshots: [RoutingSnapshot] = []

  for record in manifest.snapshots {
    switch checkedSnapshot(record, origin: origin) {
    case .failure(let refusal):
      return .failure(refusal)
    case .success(let snapshot):
      snapshots.append(snapshot)
    }
  }

  return .success(snapshots)
}

private struct VersionRecord: Decodable {
  let formatVersion: Int
}

private struct ManifestRecord: Decodable {
  let snapshots: [SnapshotRecord]
}

private struct SnapshotRecord: Decodable {
  let serviceDate: String
  let serviceDayStartMs: Int
  let files: TableRecords
  let connectionChunks: [ChunkRecord]
}

private struct TableRecords: Decodable {
  let stops: FileRecord
  let trips: FileRecord
  let transfers: FileRecord
  let positions: FileRecord
}

private struct FileRecord: Decodable {
  let path: String
  let byteSize: Int
  let sha256: String
}

private struct ChunkRecord: Decodable {
  let path: String
  let byteSize: Int
  let sha256: String
  let count: Int
  let departureSMax: Int

  var file: FileRecord {
    FileRecord(path: path, byteSize: byteSize, sha256: sha256)
  }
}

private struct NamedFile {
  let contents: SnapshotFileContents
  let record: FileRecord
}

private let millisecondsPerSecond = 1000.0

private func checkedSnapshot(
  _ record: SnapshotRecord,
  origin: URL
) -> Result<RoutingSnapshot, ManifestRefusal> {
  guard record.connectionChunks.count <= chunkCountMax else {
    return .failure(.tooManyChunks)
  }

  guard let serviceDate = try? Date(record.serviceDate, strategy: calendarDateStyle) else {
    return .failure(.invalidServiceDate)
  }

  // The parser rolls February 30 over into March and ignores what follows a date.
  guard serviceDate.formatted(calendarDateStyle) == record.serviceDate else {
    return .failure(.invalidServiceDate)
  }

  var files: [SnapshotFile] = []
  var byteCount = 0

  for named in namedFiles(of: record) {
    switch checkedFile(named, origin: origin) {
    case .failure(let refusal):
      return .failure(refusal)
    case .success(let file):
      files.append(file)
      byteCount += file.byteCount
    }
  }

  guard byteCount <= snapshotByteCountMax else {
    return .failure(.snapshotTooLarge)
  }

  // Dates count in floating point, so no integer of the manifest overflows here.
  let startS = Double(record.serviceDayStartMs) / millisecondsPerSecond
  let serviceDayStart = Date(timeIntervalSince1970: startS)
  let lastDepartureS = lastDepartureSeconds(of: record.connectionChunks)
  let snapshot = RoutingSnapshot(
    serviceDate: serviceDate,
    serviceDayStart: serviceDayStart,
    lastDeparture: serviceDayStart.addingTimeInterval(lastDepartureS),
    files: files
  )
  return .success(snapshot)
}

private func namedFiles(of record: SnapshotRecord) -> [NamedFile] {
  var files = [
    NamedFile(contents: .stops, record: record.files.stops),
    NamedFile(contents: .trips, record: record.files.trips),
    NamedFile(contents: .transfers, record: record.files.transfers),
    NamedFile(contents: .positions, record: record.files.positions),
  ]

  for (index, chunk) in record.connectionChunks.enumerated() {
    let contents = SnapshotFileContents.connections(
      chunkNumber: index + 1,
      connectionCount: chunk.count
    )
    files.append(NamedFile(contents: contents, record: chunk.file))
  }

  return files
}

private func checkedFile(
  _ named: NamedFile,
  origin: URL
) -> Result<SnapshotFile, ManifestRefusal> {
  let record = named.record

  guard (1...fileByteCountMax).contains(record.byteSize) else {
    return .failure(.invalidFileSize)
  }

  guard let url = URL(string: record.path, relativeTo: origin)?.absoluteURL else {
    return .failure(.foreignAddress)
  }

  guard isSameOrigin(url, origin) else {
    return .failure(.foreignAddress)
  }

  let file = SnapshotFile(
    contents: named.contents,
    url: url,
    byteCount: record.byteSize,
    sha256: record.sha256
  )
  return .success(file)
}

private func isSameOrigin(_ url: URL, _ origin: URL) -> Bool {
  let isSameScheme = url.scheme == origin.scheme
  let isSameHost = url.host() == origin.host()
  let isSamePort = url.port == origin.port
  let isSameServer = isSameHost && isSamePort
  return isSameScheme && isSameServer
}

private func lastDepartureSeconds(of chunks: [ChunkRecord]) -> TimeInterval {
  var lastS = 0

  for chunk in chunks {
    lastS = max(lastS, chunk.departureSMax)
  }

  return TimeInterval(lastS)
}

private let calendarDateStyle = Date.ISO8601FormatStyle(timeZone: .gmt).year().month().day()
