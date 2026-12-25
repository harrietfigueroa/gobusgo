// Checks files against the manifest's size and hash, and decodes the snapshot
// fixtures the Elixir, JavaScript, and Rust tests share, read from the
// repository this file was compiled in, whole and with one thing wrong.

import Foundation
import Testing

@Suite struct SnapshotReadingTests {
  private let stopsFile: SnapshotFile

  init() throws {
    stopsFile = SnapshotFile(
      contents: .stops,
      url: try siteURL("/routing/stops.bin"),
      byteCount: 3,
      // The digest of "abc" in FIPS 180-2, appendix B.1.
      sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    )
  }

  @Test func publishedBytesPassTheCheck() {
    let bytes = Data("abc".utf8)
    let expected = CheckedFile(contents: .stops, bytes: bytes)
    #expect(checkedFile(stopsFile, bytes: bytes) == .success(expected))
  }

  @Test func otherNumberOfBytesIsRefused() {
    let outcome = checkedFile(stopsFile, bytes: Data("ab".utf8))
    #expect(outcome == .failure(.fileRefused(.stops, .wrongByteCount)))
  }

  @Test func otherBytesAreRefused() {
    let outcome = checkedFile(stopsFile, bytes: Data("abd".utf8))
    #expect(outcome == .failure(.fileRefused(.stops, .wrongHash)))
  }

  @Test func countsAddUpOverEveryChunk() throws {
    let files = [
      CheckedFile(contents: .stops, bytes: try fixtureBytes("stops")),
      CheckedFile(contents: .trips, bytes: try fixtureBytes("trips")),
      CheckedFile(contents: .transfers, bytes: try fixtureBytes("transfers")),
      CheckedFile(contents: .positions, bytes: try fixtureBytes("positions")),
      try connectionsFile(chunkNumber: 1, connectionCount: 4),
      try connectionsFile(chunkNumber: 2, connectionCount: 4),
    ]
    let expected = SnapshotCounts(stops: 3, trips: 2, connections: 8)
    #expect(snapshotCounts(of: files) == .success(expected))
  }

  @Test func chunkOfAnotherCountThanPublishedIsRefused() throws {
    let file = try connectionsFile(chunkNumber: 1, connectionCount: 5)
    let refusal = FileRefusal.wrongConnectionCount(decoded: 4)
    #expect(snapshotCounts(of: [file]) == .failure(.fileRefused(file.contents, refusal)))
  }

  @Test(arguments: [
    SnapshotFileContents.stops,
    .trips,
    .transfers,
    .positions,
    .connections(chunkNumber: 1, connectionCount: 0),
  ])
  func fileTheCoreRefusesNamesItsReason(_ contents: SnapshotFileContents) {
    let file = CheckedFile(contents: contents, bytes: Data())
    let refusal = FileRefusal.undecodable(.invalidHeader)
    #expect(snapshotCounts(of: [file]) == .failure(.fileRefused(contents, refusal)))
  }
}

private let directoryCountToRepositoryRoot = 4

private func fixtureBytes(_ name: String) throws -> Data {
  var root = URL(filePath: #filePath)

  for _ in 0..<directoryCountToRepositoryRoot {
    root.deleteLastPathComponent()
  }

  let file = root.appending(path: "test/fixtures/routing/v2/\(name).bin")
  return try Data(contentsOf: file)
}

private func connectionsFile(chunkNumber: Int, connectionCount: Int) throws -> CheckedFile {
  let contents = SnapshotFileContents.connections(
    chunkNumber: chunkNumber,
    connectionCount: connectionCount
  )
  return CheckedFile(contents: contents, bytes: try fixtureBytes("connections"))
}
