import Foundation

struct LoadedSnapshot: Equatable, Sendable {
  let serviceDate: Date
  let counts: SnapshotCounts

  /// The time the snapshot's files took to arrive and be checked.
  let downloadDuration: Duration

  let decodeDuration: Duration
}

enum LoadProgress: Equatable, Sendable {
  case readingManifest
  case downloading(fileCountDone: Int, fileCount: Int)
  case decoding
}

typealias ProgressReport = @MainActor @Sendable (LoadProgress) -> Void

/// Fetches the current snapshot from the live site and decodes it.
struct SnapshotLoader: Sendable {
  private let origin: URL
  private let session: URLSession

  init() {
    origin = siteOrigin()
    session = URLSession(configuration: sessionConfiguration())
  }

  func load(report: ProgressReport) async -> Result<LoadedSnapshot, LoadFailure> {
    await report(.readingManifest)

    switch await fetchCurrentSnapshot() {
    case .failure(let failure):
      return .failure(failure)
    case .success(let snapshot):
      return await load(snapshot, report: report)
    }
  }

  private func fetchCurrentSnapshot() async -> Result<RoutingSnapshot, LoadFailure> {
    let url = origin.appending(path: manifestPath)

    switch await fetchBytes(from: url, byteCountMax: manifestByteCountMax) {
    case .failure(let failure):
      return .failure(.fetchFailed(failure))
    case .success(let bytes):
      return readManifest(bytes, origin: origin)
        .mapError(LoadFailure.manifestRefused)
        .flatMap { snapshots in currentSnapshot(of: snapshots, at: Date.now) }
    }
  }

  private func load(
    _ snapshot: RoutingSnapshot,
    report: ProgressReport
  ) async -> Result<LoadedSnapshot, LoadFailure> {
    let clock = ContinuousClock()
    let downloadStart = clock.now
    let download = await fetchFiles(snapshot.files, report: report)
    let downloadDuration = downloadStart.duration(to: clock.now)

    switch download {
    case .failure(let failure):
      return .failure(failure)
    case .success(let files):
      await report(.decoding)
      let decoding = await decode(files)
      return decoding.counts.map { counts in
        LoadedSnapshot(
          serviceDate: snapshot.serviceDate,
          counts: counts,
          downloadDuration: downloadDuration,
          decodeDuration: decoding.duration
        )
      }
    }
  }

  private func fetchFiles(
    _ files: [SnapshotFile],
    report: ProgressReport
  ) async -> Result<[CheckedFile], LoadFailure> {
    await report(.downloading(fileCountDone: 0, fileCount: files.count))

    return await withTaskGroup { group in
      var waiting = files.makeIterator()
      var checked: [CheckedFile] = []

      for _ in 0..<fetchCountMax {
        if let file = waiting.next() {
          group.addTask { await fetchFile(file) }
        }
      }

      // A fetch starts only as another ends, which keeps their number bounded.
      for await outcome in group {
        switch outcome {
        case .failure(let failure):
          group.cancelAll()
          return .failure(failure)
        case .success(let file):
          checked.append(file)
          await report(.downloading(fileCountDone: checked.count, fileCount: files.count))
        }

        if let file = waiting.next() {
          group.addTask { await fetchFile(file) }
        }
      }

      return .success(checked)
    }
  }

  private func fetchFile(_ file: SnapshotFile) async -> Result<CheckedFile, LoadFailure> {
    switch await fetchBytes(from: file.url, byteCountMax: file.byteCount) {
    case .failure(let failure):
      return .failure(.fetchFailed(failure))
    case .success(let bytes):
      return checkedFile(file, bytes: bytes)
    }
  }

  private func fetchBytes(
    from url: URL,
    byteCountMax: Int
  ) async -> Result<Data, FetchFailure> {
    do {
      let (stream, response) = try await session.bytes(from: url, delegate: RedirectRefusal())

      guard let answer = response as? HTTPURLResponse else {
        stream.task.cancel()
        return .failure(.unreachable)
      }

      guard answer.statusCode == 200 else {
        stream.task.cancel()
        return .failure(.unexpectedStatus(answer.statusCode))
      }

      var bytes: [UInt8] = []
      bytes.reserveCapacity(byteCountMax)

      for try await byte in stream {
        guard bytes.count < byteCountMax else {
          stream.task.cancel()
          return .failure(.tooLarge)
        }

        bytes.append(byte)
      }

      return .success(Data(bytes))
    } catch {
      return .failure(fetchFailure(of: error))
    }
  }
}

private let manifestPath = "api/routing/manifest"
private let manifestByteCountMax = 1024 * 1024
private let fetchCountMax = 4
private let answerTimeoutS: TimeInterval = 20
private let fetchTimeoutS: TimeInterval = 60

/// Keeps a request on the address it was made to: a redirect is handed back
/// as the answer, whose status then refuses it.
private final class RedirectRefusal: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest
  ) async -> URLRequest? {
    nil
  }
}

private struct Decoding: Sendable {
  let counts: Result<SnapshotCounts, LoadFailure>
  let duration: Duration
}

@concurrent private func decode(_ files: [CheckedFile]) async -> Decoding {
  let clock = ContinuousClock()
  let start = clock.now
  let counts = snapshotCounts(of: files)
  let duration = start.duration(to: clock.now)
  return Decoding(counts: counts, duration: duration)
}

private func siteOrigin() -> URL {
  guard let origin = URL(string: "https://gobusgo.sweethally.me") else {
    preconditionFailure("siteOrigin: the address is not a URL")
  }

  return origin
}

private func sessionConfiguration() -> URLSessionConfiguration {
  let configuration = URLSessionConfiguration.ephemeral
  configuration.timeoutIntervalForRequest = answerTimeoutS
  configuration.timeoutIntervalForResource = fetchTimeoutS
  // Each load measures a download, so nothing is answered from memory.
  configuration.urlCache = nil
  configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
  return configuration
}

private func fetchFailure(of error: any Error) -> FetchFailure {
  guard let urlError = error as? URLError else {
    return .unreachable
  }

  switch urlError.code {
  case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed:
    return .offline
  case .timedOut:
    return .timedOut
  default:
    return .unreachable
  }
}
