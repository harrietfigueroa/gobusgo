import Foundation

/// The snapshot whose service day `now` falls in, or none.
///
/// It is the latest one whose `serviceDayStartMs` is at or before `now`, while
/// a connection still departs in the second `now` falls in or a later one, so
/// past midnight it is the new date's. None is found where the manifest holds
/// no snapshot, where every service day starts after `now`, and where the last
/// connection of the latest one started has left.
func currentSnapshot(
  of snapshots: [RoutingSnapshot],
  at now: Date
) -> Result<RoutingSnapshot, LoadFailure> {
  let started = snapshots.filter { snapshot in snapshot.serviceDayStart <= now }
  let latest = started.max { earlier, later in earlier.serviceDayStart < later.serviceDayStart }

  guard let latest else {
    return .failure(.noCurrentService)
  }

  let serviceEnd = latest.lastDeparture.addingTimeInterval(departureSecondLength)

  guard now < serviceEnd else {
    return .failure(.noCurrentService)
  }

  return .success(latest)
}

/// A departure is timed to the second, and stays current for all of it.
private let departureSecondLength: TimeInterval = 1
