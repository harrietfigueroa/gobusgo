// The edits the shared refusal table `routing/v2/refusals.json` breaks a file
// with, as its `edits` text describes them.

import Foundation
import Testing

enum ByteEdit: Decodable, Sendable {
  case keep(byteCount: Int)
  case cut(byteCount: Int)
  case append(HexBytes)
  case write(HexBytes, offset: Int)

  private enum CodingKeys: String, CodingKey {
    case keep, cut, append, write
  }

  private struct Write: Decodable {
    let offset: Int
    let hex: HexBytes
  }

  init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let key = try #require(container.allKeys.first, "an edit names no known kind")

    switch key {
    case .keep:
      self = .keep(byteCount: try container.decode(Int.self, forKey: key))
    case .cut:
      self = .cut(byteCount: try container.decode(Int.self, forKey: key))
    case .append:
      self = .append(try container.decode(HexBytes.self, forKey: key))
    case .write:
      let write = try container.decode(Write.self, forKey: key)
      self = .write(write.hex, offset: write.offset)
    }
  }
}

/// Bytes spelled as hexadecimal text, two digits each.
struct HexBytes: Decodable, Sendable {
  let bytes: [UInt8]

  private static let radix = 16
  private static let digitCountPerByte = 2

  init(from decoder: any Decoder) throws {
    let container = try decoder.singleValueContainer()
    var digits = Substring(try container.decode(String.self))
    var bytes: [UInt8] = []

    while !digits.isEmpty {
      let pair = digits.prefix(Self.digitCountPerByte)
      try #require(pair.count == Self.digitCountPerByte, "half a byte in \(digits)")
      let byte = try #require(UInt8(pair, radix: Self.radix), "\(pair) is no byte")
      bytes.append(byte)
      digits = digits.dropFirst(Self.digitCountPerByte)
    }

    self.bytes = bytes
  }
}

/// A copy of `bytes` with `edits` applied in order.
func editedBytes(_ bytes: Data, edits: [ByteEdit]) throws -> Data {
  var edited = Array(bytes)

  for edit in edits {
    switch edit {
    case .keep(let byteCount):
      try #require(byteCount <= edited.count, "keep \(byteCount) of \(edited.count) bytes")
      edited.removeLast(edited.count - byteCount)
    case .cut(let byteCount):
      try #require(byteCount <= edited.count, "cut \(byteCount) of \(edited.count) bytes")
      edited.removeLast(byteCount)
    case .append(let appended):
      edited.append(contentsOf: appended.bytes)
    case .write(let written, let offset):
      let end = offset + written.bytes.count
      try #require(end <= edited.count, "write up to \(end) of \(edited.count) bytes")
      edited.replaceSubrange(offset..<end, with: written.bytes)
    }
  }

  return Data(edited)
}
