// Checks the files of a snapshot against the manifest and counts what the
// core decodes from them. Everything here is pure.

import CryptoKit
import Foundation
import GobusgoCore

/// A file whose bytes are the ones the manifest names.
struct CheckedFile: Equatable, Sendable {
  let contents: SnapshotFileContents
  let bytes: Data
}

struct SnapshotCounts: Equatable, Sendable {
  var stops = 0
  var trips = 0

  /// The connections of every chunk together.
  var connections = 0
}

/// `bytes` as the content of `file`, where their number and their SHA-256 are
/// the ones the manifest gives it.
func checkedFile(_ file: SnapshotFile, bytes: Data) -> Result<CheckedFile, LoadFailure> {
  guard bytes.count == file.byteCount else {
    return .failure(.fileRefused(file.contents, .wrongByteCount))
  }

  guard sha256Text(of: bytes) == file.sha256 else {
    return .failure(.fileRefused(file.contents, .wrongHash))
  }

  return .success(CheckedFile(contents: file.contents, bytes: bytes))
}

/// What `files` hold together, each decoded with the core. The first file the
/// core refuses, or whose connections are not as many as the manifest says,
/// refuses them all.
func snapshotCounts(of files: [CheckedFile]) -> Result<SnapshotCounts, LoadFailure> {
  var counts = SnapshotCounts()

  for file in files {
    switch recordCount(of: file) {
    case .failure(let refusal):
      return .failure(.fileRefused(file.contents, refusal))
    case .success(let count):
      counts.add(count, of: file.contents)
    }
  }

  return .success(counts)
}

extension SnapshotCounts {
  fileprivate mutating func add(_ count: Int, of contents: SnapshotFileContents) {
    switch contents {
    case .stops: stops += count
    case .trips: trips += count
    case .connections: connections += count
    case .transfers, .positions: break
    }
  }
}

private func recordCount(of file: CheckedFile) -> Result<Int, FileRefusal> {
  switch file.contents {
  case .stops:
    switch decodeStops(bytes: file.bytes) {
    case .decoded(let stopIds): .success(stopIds.count)
    case .refused(let refusal): .failure(.undecodable(refusal))
    }
  case .trips:
    switch decodeTrips(bytes: file.bytes) {
    case .decoded(let trips): .success(trips.count)
    case .refused(let refusal): .failure(.undecodable(refusal))
    }
  case .transfers:
    switch decodeTransfers(bytes: file.bytes) {
    case .decoded(let transfers): .success(transfers.fromStop.count)
    case .refused(let refusal): .failure(.undecodable(refusal))
    }
  case .positions:
    switch decodePositions(bytes: file.bytes) {
    case .decoded(let positions): .success(positions.latMicrodegrees.count)
    case .refused(let refusal): .failure(.undecodable(refusal))
    }
  case .connections(_, let connectionCount):
    switch decodeConnections(bytes: file.bytes) {
    case .decoded(let connections):
      checkedConnectionCount(connections.departureS.count, expected: connectionCount)
    case .refused(let refusal): .failure(.undecodable(refusal))
    }
  }
}

private func checkedConnectionCount(_ decoded: Int, expected: Int) -> Result<Int, FileRefusal> {
  guard decoded == expected else {
    return .failure(.wrongConnectionCount(decoded: decoded))
  }

  return .success(decoded)
}

private let hexDigits = Array("0123456789abcdef")
private let hexDigitValueCount: UInt8 = 16

private func sha256Text(of bytes: Data) -> String {
  var text = ""

  for byte in SHA256.hash(data: bytes) {
    let (high, low) = byte.quotientAndRemainder(dividingBy: hexDigitValueCount)
    text.append(hexDigits[Int(high)])
    text.append(hexDigits[Int(low)])
  }

  return text
}
