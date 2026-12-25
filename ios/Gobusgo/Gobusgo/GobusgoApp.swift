import SwiftUI

@main
struct GobusgoApp: App {
  @State private var model = SnapshotModel()

  var body: some Scene {
    WindowGroup {
      SnapshotScreen(model: model)
    }
  }
}
