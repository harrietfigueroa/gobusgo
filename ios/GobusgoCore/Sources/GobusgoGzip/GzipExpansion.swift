// Expands a gzip stream held in memory with the zlib every Apple platform
// ships, under a bound its caller names. Everything here is pure: bytes come
// in, and a value for each outcome goes out.

import Foundation
import zlib

/// What expanding a gzip stream gave.
public enum GzipExpansion: Equatable, Sendable {
  /// The stream's whole content.
  case expanded(Data)

  /// The bytes are no gzip stream, or one that is cut short, corrupt, or
  /// followed by further bytes.
  case invalidStream

  /// The content is larger than the bound.
  case tooLarge
}

/// The content of `compressed`, one gzip stream of at most 4 GiB, where that
/// content is at most `expandedByteCountMax` bytes, a count of zero or more.
///
/// The stream holds one member, and a second one after it is refused as
/// further bytes. A refused stream gives none of its content.
public func expandGzip(_ compressed: Data, expandedByteCountMax: Int) -> GzipExpansion {
  precondition(
    expandedByteCountMax >= 0,
    "expandGzip: the bound \(expandedByteCountMax) is below zero"
  )
  precondition(
    compressed.count <= compressedByteCountMax,
    "expandGzip: \(compressed.count) bytes are more than \(compressedByteCountMax)"
  )

  // zlib keeps the address of the stream it starts and refuses the stream at
  // any other, so the stream has one allocation for as long as zlib reads it.
  // https://github.com/madler/zlib/blob/v1.2.12/inflate.c (inflateStateCheck) — checked 2026-12-25
  let stream = UnsafeMutablePointer<z_stream>.allocate(capacity: 1)
  stream.initialize(to: z_stream())
  startInflation(stream)

  defer {
    endInflation(stream)
    stream.deinitialize(count: 1)
    stream.deallocate()
  }

  return compressed.withUnsafeBytes { input in
    supply(input, to: stream)
    return expandedContent(of: stream, byteCountMax: expandedByteCountMax)
  }
}

/// How one call of `inflate` left the stream.
private enum InflationStep {
  case chunkFilled
  case streamEnded
  case streamInvalid
}

/// The bytes one call of `inflate` writes at most.
let chunkByteCount = 64 * 1024

private let compressedByteCountMax = Int(UInt32.max)

// zlib reads the gzip format alone, and no zlib or raw stream, where 16 is
// added to the window bits.
// https://zlib.net/manual.html#Advanced (inflateInit2) — checked 2026-12-25
private let gzipFormatWindowBits: Int32 = 16
private let windowBits = MAX_WBITS + gzipFormatWindowBits

private func startInflation(_ stream: UnsafeMutablePointer<z_stream>) {
  let streamByteCount = Int32(MemoryLayout<z_stream>.size)
  let status = inflateInit2_(stream, windowBits, ZLIB_VERSION, streamByteCount)
  precondition(status == Z_OK, "expandGzip: inflateInit2 gave \(status)")
}

private func endInflation(_ stream: UnsafeMutablePointer<z_stream>) {
  let status = inflateEnd(stream)
  precondition(status == Z_OK, "expandGzip: inflateEnd gave \(status)")
}

private func supply(_ input: UnsafeRawBufferPointer, to stream: UnsafeMutablePointer<z_stream>) {
  let bytes = input.bindMemory(to: Bytef.self)
  // zlib only reads its input, and its header declares the pointer mutable.
  stream.pointee.next_in = UnsafeMutablePointer(mutating: bytes.baseAddress)
  stream.pointee.avail_in = UInt32(bytes.count)
}

private func expandedContent(
  of stream: UnsafeMutablePointer<z_stream>,
  byteCountMax: Int
) -> GzipExpansion {
  var content = Data()
  var chunk = [UInt8](repeating: 0, count: chunkByteCount)

  // Each pass that does not return adds a full chunk, so the bound ends the loop.
  while content.count <= byteCountMax {
    let status = inflateChunk(from: stream, into: &chunk)
    let vacantByteCount = Int(stream.pointee.avail_out)
    let filledByteCount = chunkByteCount - vacantByteCount
    let filledBytes = chunk.prefix(filledByteCount)
    content.append(contentsOf: filledBytes)

    switch inflationStep(status: status, isChunkFull: vacantByteCount == 0) {
    case .chunkFilled:
      continue
    case .streamInvalid:
      return .invalidStream
    case .streamEnded:
      let furtherByteCount = Int(stream.pointee.avail_in)
      return endedExpansion(
        content: content,
        byteCountMax: byteCountMax,
        furtherByteCount: furtherByteCount
      )
    }
  }

  return .tooLarge
}

private func inflateChunk(
  from stream: UnsafeMutablePointer<z_stream>,
  into chunk: inout [UInt8]
) -> Int32 {
  chunk.withUnsafeMutableBufferPointer { output in
    stream.pointee.next_out = output.baseAddress
    stream.pointee.avail_out = UInt32(output.count)
    return inflate(stream, Z_NO_FLUSH)
  }
}

private func inflationStep(status: Int32, isChunkFull: Bool) -> InflationStep {
  switch status {
  case Z_STREAM_END:
    return .streamEnded
  case Z_OK where isChunkFull:
    return .chunkFilled
  case Z_OK, Z_BUF_ERROR:
    // The input ran out with room left in the chunk and no end of the stream.
    return .streamInvalid
  case Z_DATA_ERROR, Z_NEED_DICT:
    return .streamInvalid
  default:
    preconditionFailure("expandGzip: inflate gave \(status)")
  }
}

private func endedExpansion(
  content: Data,
  byteCountMax: Int,
  furtherByteCount: Int
) -> GzipExpansion {
  guard content.count <= byteCountMax else {
    return .tooLarge
  }

  // The Compression Standard, which a browser's DecompressionStream follows,
  // allows one member and no byte after it, where RFC 1952 allows several.
  // https://compression.spec.whatwg.org/#supported-formats — checked 2026-12-25
  guard furtherByteCount == 0 else {
    return .invalidStream
  }

  return .expanded(content)
}
