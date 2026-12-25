// Chooses among snapshots of three days that start 100 seconds apart, each
// with its last departure 150 seconds in, so a day still has departures left
// when the next one starts, as a day does past midnight.

import Foundation
import Testing

@Suite struct SnapshotChoiceTests {
  @Test(arguments: [
    (nowS: 1000.0, startS: 1000.0),
    (nowS: 1099.0, startS: 1000.0),
    (nowS: 1100.0, startS: 1100.0),
    (nowS: 1350.0, startS: 1200.0),
    // Elapsed time counts in whole seconds, so the last departure's second is
    // still in the day.
    (nowS: 1350.5, startS: 1200.0),
  ])
  func latestStartedSnapshotIsChosen(nowS: TimeInterval, startS: TimeInterval) {
    let choice = currentSnapshot(of: threeDays, at: Date(timeIntervalSince1970: nowS))
    #expect(choice == .success(snapshot(startS: startS)))
  }

  @Test(arguments: [999.0, 1351.0])
  func timeOutsideEveryDayHasNoService(nowS: TimeInterval) {
    let choice = currentSnapshot(of: threeDays, at: Date(timeIntervalSince1970: nowS))
    #expect(choice == .failure(.noCurrentService))
  }

  @Test func emptyManifestHasNoService() {
    let choice = currentSnapshot(of: [], at: Date(timeIntervalSince1970: 1000))
    #expect(choice == .failure(.noCurrentService))
  }
}

private let threeDays = [snapshot(startS: 1200), snapshot(startS: 1000), snapshot(startS: 1100)]

private func snapshot(startS: TimeInterval) -> RoutingSnapshot {
  let start = Date(timeIntervalSince1970: startS)
  return RoutingSnapshot(
    serviceDate: start,
    serviceDayStart: start,
    lastDeparture: start.addingTimeInterval(150),
    files: []
  )
}
