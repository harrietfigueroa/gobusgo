import Accessibility
import SwiftUI

struct SnapshotScreen: View {
  let model: SnapshotModel

  var body: some View {
    NavigationStack {
      List {
        switch model.state {
        case .loading(let progress):
          ProgressSection(progress: progress)
        case .loaded(let snapshot):
          SnapshotSections(snapshot: snapshot)
        case .failed(let failure):
          FailureSection(failure: failure, tryAgain: model.tryAgain)
        }

        CreditsSection()
      }
      .navigationTitle("Today")
    }
    .task(id: model.attempt) { await model.load() }
    .onChange(of: model.state) { _, state in announce(state) }
  }

  // VoiceOver hears how a load ended, since nothing it has focused changes.
  private func announce(_ state: SnapshotModel.State) {
    switch state {
    case .loading:
      break
    case .loaded:
      AccessibilityNotification.Announcement("The schedule is loaded.").post()
    case .failed(let failure):
      AccessibilityNotification.Announcement(failure.message).post()
    }
  }
}

private struct ProgressSection: View {
  let progress: LoadProgress

  var body: some View {
    Section {
      switch progress {
      case .readingManifest:
        WaitingRow(text: "Finding today's schedule")
      case .downloading(let fileCountDone, let fileCount):
        ProgressView(value: Double(fileCountDone), total: Double(fileCount)) {
          Text("Downloaded \(fileCountDone) of \(fileCount) files")
        }
      case .decoding:
        WaitingRow(text: "Reading the schedule")
      }
    }
  }
}

private struct WaitingRow: View {
  let text: String

  var body: some View {
    HStack(spacing: spinnerSpacing) {
      ProgressView()
      Text(text)
    }
    .accessibilityElement(children: .combine)
  }
}

private struct SnapshotSections: View {
  let snapshot: LoadedSnapshot

  var body: some View {
    let date = snapshot.serviceDate.formatted(serviceDateStyle)
    let counts = snapshot.counts

    Section {
      FigureRow(name: "Service date", value: date, sentence: "The service date is \(date).")
      CountRow(name: "Stops", count: counts.stops)
      CountRow(name: "Trips", count: counts.trips)
      CountRow(name: "Connections", count: counts.connections)
    } header: {
      SectionHeader(text: "Schedule")
    }

    Section {
      DurationRow(
        name: "Download and check",
        action: "Downloading and checking the files",
        duration: snapshot.downloadDuration
      )
      DurationRow(
        name: "Decode",
        action: "Decoding the files",
        duration: snapshot.decodeDuration
      )
    } header: {
      SectionHeader(text: "Time taken")
    }
  }
}

/// A section's header in the text color, since the system's gray falls short
/// of the contrast that text of its size needs.
private struct SectionHeader: View {
  let text: String

  var body: some View {
    Text(text).foregroundStyle(Color.primary)
  }
}

private struct CountRow: View {
  let name: String
  let count: Int

  var body: some View {
    let value = count.formatted()
    let sentence = "The schedule holds \(value) \(name.lowercased())."
    FigureRow(name: name, value: value, sentence: sentence)
  }
}

private struct DurationRow: View {
  let name: String
  let action: String
  let duration: Duration

  var body: some View {
    let spoken = duration.formatted(durationStyle(width: .wide))
    let value = duration.formatted(durationStyle(width: .abbreviated))
    FigureRow(name: name, value: value, sentence: "\(action) took \(spoken).")
  }
}

/// A name and its value, which VoiceOver reads as `sentence`.
private struct FigureRow: View {
  let name: String
  let value: String
  let sentence: String

  var body: some View {
    LabeledContent(name) {
      Text(value).foregroundStyle(Color.primary)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(sentence)
  }
}

private struct FailureSection: View {
  let failure: LoadFailure
  let tryAgain: () -> Void

  var body: some View {
    Section {
      VStack(alignment: .leading, spacing: headlineSpacing) {
        Text("The schedule did not load")
          .font(.headline)
        Text(failure.message)
      }
      .accessibilityElement(children: .combine)

      Button("Try again", action: tryAgain)
    }
  }
}

private struct CreditsSection: View {
  var body: some View {
    Section {
      Group {
        Text(provision)
        Link(termsName, destination: termsAddress())
        Text(disclaimer)
      }
      .font(.footnote)
    } header: {
      SectionHeader(text: "Data from the region's transit agencies")
    }
  }
}

private let headlineSpacing: CGFloat = 4
private let spinnerSpacing: CGFloat = 12
private let durationFractionDigitCount = 3

private let serviceDateStyle = Date.FormatStyle(
  date: .complete,
  time: .omitted,
  timeZone: .gmt
)

private let termsName = "Transit Data Terms of Use"

// Section 4 has the terms given to everyone who receives the data, and
// section 7 allows naming the agencies as providing it "as is".
// https://www.soundtransit.org/help-contacts/business-information/open-transit-data-otd/transit-data-terms-use — checked 2026-12-25
private let provision = """
  Transit data is provided on an "as is" basis by the transit agencies of the Puget Sound \
  region, under the \(termsName) of Sound Transit's Open Transit Data program, and served by \
  OneBusAway.
  """

private let disclaimer = """
  Gobusgo is an independent project. It is not endorsed by, affiliated with, or run by any of \
  the transit agencies whose data it shows, Sound Transit, or the OneBusAway project. Check \
  with your agency before you rely on a position or a time.
  """

private func termsAddress() -> URL {
  let text =
    "https://www.soundtransit.org/help-contacts/business-information/open-transit-data-otd/transit-data-terms-use"

  guard let address = URL(string: text) else {
    preconditionFailure("termsAddress: the address is not a URL")
  }

  return address
}

private func durationStyle(
  width: Duration.UnitsFormatStyle.UnitWidth
) -> Duration.UnitsFormatStyle {
  .units(
    allowed: [.seconds],
    width: width,
    fractionalPart: .show(length: durationFractionDigitCount)
  )
}
