// Expands the shared names file and compares its content with the expected
// names beside it, expands streams built here around the sizes of the
// expander's output chunk, and checks that a stream cut short, corrupt,
// followed by further bytes, or larger than the bound is refused.

import Foundation
import Testing
import zlib

@testable import GobusgoGzip

private let namesPath = "routing/names-v1/names.json.gz"
private let expandedByteCountMax = 1024 * 1024

@Suite struct GzipExpansionTests {
  @Test func namesFileExpandsToTheExpectedNames() throws {
    let content = try expandedNames()
    let names = try JSONDecoder().decode(SnapshotNames.self, from: content)
    let expected = try fixtureValue(SnapshotNames.self, at: "routing/names-v1/expected.json")
    try #require(!expected.stopNames.isEmpty)
    #expect(names == expected)
  }

  @Test(arguments: [
    0, 1, chunkByteCount - 1, chunkByteCount, chunkByteCount + 1, 3 * chunkByteCount,
  ])
  func streamExpandsToItsContent(byteCount: Int) throws {
    let content = patternedBytes(count: byteCount)
    let stream = try gzipStream(of: content)
    let expansion = expandGzip(stream, expandedByteCountMax: expandedByteCountMax)
    #expect(expansion == .expanded(content))
  }

  @Test(arguments: [0, 1, chunkByteCount, 3 * chunkByteCount])
  func contentOfExactlyTheBoundExpands(byteCount: Int) throws {
    let content = patternedBytes(count: byteCount)
    let stream = try gzipStream(of: content)
    let expansion = expandGzip(stream, expandedByteCountMax: byteCount)
    #expect(expansion == .expanded(content))
  }

  @Test(arguments: [1, chunkByteCount, chunkByteCount + 1, 3 * chunkByteCount])
  func contentOneByteOverTheBoundIsTooLarge(byteCount: Int) throws {
    let stream = try gzipStream(of: patternedBytes(count: byteCount))
    let expansion = expandGzip(stream, expandedByteCountMax: byteCount - 1)
    #expect(expansion == .tooLarge)
  }

  @Test func streamCutAtAnyByteIsInvalid() throws {
    let stream = try fixtureBytes(namesPath)
    try #require(!stream.isEmpty)

    for byteCount in 0..<stream.count {
      let cut = stream.prefix(byteCount)
      let expansion = expandGzip(cut, expandedByteCountMax: expandedByteCountMax)
      #expect(expansion == .invalidStream, "cut to \(byteCount) bytes")
    }
  }

  @Test(arguments: CorruptPart.allCases)
  func corruptStreamIsInvalid(part: CorruptPart) throws {
    var stream = try fixtureBytes(namesPath)
    let index = part.byteIndex(in: stream)
    stream[index] ^= UInt8.max
    let expansion = expandGzip(stream, expandedByteCountMax: expandedByteCountMax)
    #expect(expansion == .invalidStream)
  }

  @Test func byteAfterTheStreamIsInvalid() throws {
    var stream = try fixtureBytes(namesPath)
    stream.append(0)
    let expansion = expandGzip(stream, expandedByteCountMax: expandedByteCountMax)
    #expect(expansion == .invalidStream)
  }

  @Test func secondMemberIsInvalid() throws {
    let member = try fixtureBytes(namesPath)
    let expansion = expandGzip(member + member, expandedByteCountMax: expandedByteCountMax)
    #expect(expansion == .invalidStream)
  }
}

// Where RFC 1952 puts a member's compression method, counted from its start,
// and its checksum and content size, counted back from its end.
private let methodOffset = 2
private let checksumOffsetFromEnd = 8
private let contentByteCountOffsetFromEnd = 4

/// A part of a gzip stream that a flipped byte breaks.
enum CorruptPart: CaseIterable, Sendable {
  case magic
  case compressionMethod
  case firstBlock
  case checksum
  case contentByteCount

  func byteIndex(in stream: Data) -> Int {
    switch self {
    case .magic: stream.startIndex
    case .compressionMethod: stream.startIndex + methodOffset
    case .firstBlock: stream.startIndex + gzipHeader.count
    case .checksum: stream.endIndex - checksumOffsetFromEnd
    case .contentByteCount: stream.endIndex - contentByteCountOffsetFromEnd
    }
  }
}

private struct SnapshotNames: Decodable, Equatable {
  struct Route: Decodable, Equatable {
    let agencyId: String
    let color: String?
    let longName: String?
    let shortName: String?
  }

  let agencyNames: [String: String]
  let routes: [String: Route]
  let stopCodes: [String?]
  let stopNames: [String?]
  let tripHeadsigns: [String?]
}

private func expandedNames() throws -> Data {
  let stream = try fixtureBytes(namesPath)

  switch expandGzip(stream, expandedByteCountMax: expandedByteCountMax) {
  case .expanded(let content):
    return content
  case .invalidStream:
    throw NamesRefused.invalidStream
  case .tooLarge:
    throw NamesRefused.tooLarge
  }
}

private enum NamesRefused: Error {
  case invalidStream
  case tooLarge
}

// The period is prime, so it divides no chunk size and a chunk put in the
// wrong place changes the bytes.
private let patternPeriod = 251

private func patternedBytes(count: Int) -> Data {
  Data((0..<count).map { index in UInt8(index % patternPeriod) })
}

// The magic, the deflate method, no flags, no time, no extra flags, and an
// unknown operating system.
private let gzipHeader: [UInt8] = [0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]

private func gzipStream(of content: Data) throws -> Data {
  let deflated = try (content as NSData).compressed(using: .zlib)
  var stream = Data(gzipHeader)
  stream.append(deflated as Data)
  stream.append(littleEndianBytes(checksum(of: content)))
  stream.append(littleEndianBytes(UInt32(content.count)))
  return stream
}

private func checksum(of content: Data) -> UInt32 {
  let checksum = content.withUnsafeBytes { bytes in
    crc32(0, bytes.bindMemory(to: Bytef.self).baseAddress, UInt32(bytes.count))
  }
  return UInt32(checksum)
}

private func littleEndianBytes(_ value: UInt32) -> Data {
  withUnsafeBytes(of: value.littleEndian) { bytes in Data(bytes) }
}
