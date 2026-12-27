import Observation

/// The state of the one screen, and the one owner of it.
@MainActor
@Observable
final class SnapshotModel {
  enum State: Equatable {
    case loading(LoadProgress)
    case loaded(LoadedSnapshot)
    case failed(LoadFailure)
  }

  private(set) var state = State.loading(.readingManifest)

  /// Rises by one with each load asked for, which starts that load.
  private(set) var attempt = 1

  private let loader = SnapshotLoader()

  func tryAgain() {
    state = .loading(.readingManifest)
    attempt += 1
  }

  func load() async {
    let outcome = await loader.load { [weak self] progress in
      self?.state = .loading(progress)
    }

    // A load ended by its view leaving the screen has nothing to show.
    guard !Task.isCancelled else {
      return
    }

    switch outcome {
    case .success(let snapshot):
      state = .loaded(snapshot)
    case .failure(let failure):
      state = .failed(failure)
    }
  }
}
