// Reads manifests written by hand: a valid one into its values, and ones with
// a value changed into the refusal that value calls for.

import Foundation
import Testing

@Suite struct RoutingManifestTests {
  @Test func validManifestIsReadIntoItsSnapshots() throws {
    let dayStart = Date(timeIntervalSince1970: 1_798_185_600)
    let expected = RoutingSnapshot(
      serviceDate: Date(timeIntervalSince1970: 1_798_156_800),
      serviceDayStart: dayStart,
      lastDeparture: dayStart.addingTimeInterval(90_000),
      files: [
        try expectedFile(.stops, name: "stops", byteCount: 100, sha256: "aa"),
        try expectedFile(.trips, name: "trips", byteCount: 200, sha256: "bb"),
        try expectedFile(.transfers, name: "transfers", byteCount: 300, sha256: "cc"),
        try expectedFile(.positions, name: "positions", byteCount: 400, sha256: "dd"),
        try expectedFile(
          .connections(chunkNumber: 1, connectionCount: 7),
          name: "connections",
          byteCount: 500,
          sha256: "ff"
        ),
      ]
    )
    let reading = readManifest(ManifestText().bytes, origin: try siteURL(""))
    #expect(reading == .success([expected]))
  }

  @Test func manifestBeforeTheFirstSnapshotIsReadAsEmpty() throws {
    let reading = readManifest(ManifestText(snapshotCount: 0).bytes, origin: try siteURL(""))
    #expect(reading == .success([]))
  }

  @Test(arguments: [
    RefusedManifest(ManifestText(formatVersion: 3), .unsupportedVersion(3)),
    RefusedManifest(ManifestText(snapshotCount: snapshotCountMax + 1), .tooManySnapshots),
    RefusedManifest(ManifestText(chunkCount: chunkCountMax + 1), .tooManyChunks),
    RefusedManifest(ManifestText(serviceDate: "2026-13-45"), .invalidServiceDate),
    RefusedManifest(ManifestText(serviceDate: "2026-02-30"), .invalidServiceDate),
    RefusedManifest(ManifestText(serviceDate: "2026-12-25xyz"), .invalidServiceDate),
    RefusedManifest(ManifestText(stopsByteSize: 0), .invalidFileSize),
    RefusedManifest(ManifestText(stopsByteSize: -1), .invalidFileSize),
    RefusedManifest(ManifestText(stopsByteSize: fileByteCountMax + 1), .invalidFileSize),
    RefusedManifest(
      ManifestText(chunkCount: 8, chunkByteSize: fileByteCountMax),
      .snapshotTooLarge
    ),
    RefusedManifest(ManifestText(stopsPath: "https://other.example/a.bin"), .foreignAddress),
    RefusedManifest(ManifestText(stopsPath: "//other.example/a.bin"), .foreignAddress),
    RefusedManifest(ManifestText(stopsPath: "http://transit.example/a.bin"), .foreignAddress),
    RefusedManifest(ManifestText(stopsPath: "//transit.example:8443/a.bin"), .foreignAddress),
    RefusedManifest(ManifestText(stopsPath: "file:///etc/hosts"), .foreignAddress),
  ])
  func invalidManifestIsRefused(_ refused: RefusedManifest) throws {
    let reading = readManifest(refused.manifest.bytes, origin: try siteURL(""))
    #expect(reading == .failure(refused.refusal))
  }

  @Test(arguments: [
    "",
    "<html></html>",
    "[]",
    "{}",
    "{\"formatVersion\": \"2\", \"snapshots\": []}",
    "{\"formatVersion\": 2}",
    "{\"formatVersion\": 2, \"snapshots\": [{}]}",
  ])
  func otherContentIsMalformed(_ text: String) throws {
    let reading = readManifest(Data(text.utf8), origin: try siteURL(""))
    #expect(reading == .failure(.malformed))
  }
}

struct RefusedManifest: Sendable {
  let manifest: ManifestText
  let refusal: ManifestRefusal

  init(_ manifest: ManifestText, _ refusal: ManifestRefusal) {
    self.manifest = manifest
    self.refusal = refusal
  }
}

private func expectedFile(
  _ contents: SnapshotFileContents,
  name: String,
  byteCount: Int,
  sha256: String
) throws -> SnapshotFile {
  let url = try siteURL("/routing/\(name).bin")
  return SnapshotFile(contents: contents, url: url, byteCount: byteCount, sha256: sha256)
}
