import GobusgoCore

/// Why the current snapshot did not load.
enum LoadFailure: Error, Equatable, Sendable {
  case fetchFailed(FetchFailure)
  case manifestRefused(ManifestRefusal)
  case noCurrentService
  case fileRefused(SnapshotFileContents, FileRefusal)
}

/// Why a request gave no bytes to read.
enum FetchFailure: Error, Equatable, Sendable {
  case offline
  case timedOut
  case unreachable
  case unexpectedStatus(Int)
  case tooLarge
}

/// Why the bytes of a snapshot file were refused.
enum FileRefusal: Error, Equatable, Sendable {
  case wrongByteCount
  case wrongHash
  case undecodable(SnapshotRefusal)
  case wrongConnectionCount(decoded: Int)
}

extension LoadFailure {
  /// What happened, in words for the person using the app.
  var message: String {
    switch self {
    case .fetchFailed(let failure):
      failure.message
    case .manifestRefused(let refusal):
      "The list of schedule files was refused: \(refusal.reason)."
    case .noCurrentService:
      "Gobusgo has no schedule for right now. One may be ready in a few minutes."
    case .fileRefused(let contents, let refusal):
      "\(contents.name) was refused: \(refusal.reason)."
    }
  }
}

extension FetchFailure {
  fileprivate var message: String {
    switch self {
    case .offline:
      "This iPhone is not connected to the internet."
    case .timedOut:
      "Gobusgo's server took too long to answer."
    case .unreachable:
      "The connection to Gobusgo's server failed."
    case .unexpectedStatus(let status):
      "Gobusgo's server answered with an error, status \(status)."
    case .tooLarge:
      "Gobusgo's server sent more data than expected."
    }
  }
}

extension ManifestRefusal {
  fileprivate var reason: String {
    switch self {
    case .malformed:
      "it is not in the form this app reads"
    case .unsupportedVersion(let version):
      "it is in format version \(version), which this app does not read"
    case .tooManySnapshots:
      "it names too many dates"
    case .tooManyChunks:
      "it names too many files for one date"
    case .invalidServiceDate:
      "it holds a date that cannot be read"
    case .invalidFileSize:
      "it gives a file a size outside the limits"
    case .snapshotTooLarge:
      "the files of one date are too large together"
    case .foreignAddress:
      "it names a file on another site"
    }
  }
}

extension SnapshotFileContents {
  fileprivate var name: String {
    switch self {
    case .stops: "The stops file"
    case .trips: "The trips file"
    case .transfers: "The transfers file"
    case .positions: "The positions file"
    case .connections(let chunkNumber, _): "Connections file number \(chunkNumber)"
    }
  }
}

extension FileRefusal {
  fileprivate var reason: String {
    switch self {
    case .wrongByteCount:
      "it is not the size it should be"
    case .wrongHash:
      "its contents are not the ones that were published"
    case .undecodable(let refusal):
      refusal.reason
    case .wrongConnectionCount(let decoded):
      "it holds \(decoded.formatted()) connections, which is not the number published"
    }
  }
}

extension SnapshotRefusal {
  fileprivate var reason: String {
    switch self {
    case .invalidHeader: "its header is not valid"
    case .unsupportedVersion: "it is in a format version this app does not read"
    case .invalidLength: "its length does not match its records"
    case .invalidText: "it holds text that is not valid"
    case .invalidPosition: "it holds a position that is not valid"
    }
  }
}
