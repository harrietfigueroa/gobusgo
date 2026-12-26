# iOS

`ios/` holds the native iOS app (GOB-526), `ios/Gobusgo/`, and the Swift package through which it reads the Rust core of `core/`, `ios/GobusgoCore/`. The app is a proof of the core on real data and holds one screen: it fetches the routing snapshot of the current service date from the live site, decodes it with the core, and shows its counts and how long the download and the decoding took.

## Files

- `ios/GobusgoCore/Package.swift`: the package, for iOS 17 and later, in the Swift 6 language mode. Its one library product, `GobusgoCore`, holds two modules an app imports: `GobusgoCore`, the core's functions, its records, and its one object, `RoutingEngine`, and `GobusgoGzip`, the gzip expander. A warning in hand-written code is an error; the generated code, which uniffi owns, is held to the language mode alone.
- `ios/GobusgoCore/GobusgoCoreFFI.xcframework` and `ios/GobusgoCore/Generated/`: the core's static libraries, a binary target, and the Swift source uniffi generates, the whole of the `GobusgoCore` module. `mix gobusgo.ios.core` writes both and git ignores both (`core/AGENTS.md`, "Build").
- `ios/GobusgoCore/Sources/GobusgoGzip/GzipExpansion.swift`: `expandGzip(_:expandedByteCountMax:)`, which expands a gzip stream in memory with the system's zlib, through the module map the iOS SDK ships for it.
- `ios/GobusgoCore/Tests/GobusgoCoreTests/`: the tests, in Swift Testing. They read `test/fixtures/routing/v2/` and `test/fixtures/routing/names-v1/` from the repository, by a path that starts at the test's own source file, so the package copies no fixture and the tests run on a simulator, which reads the Mac's files, and not on an iPhone.
- `ios/Gobusgo/Gobusgo.xcodeproj/`: the app's project and its shared scheme, `Gobusgo`. Its groups are synchronized with the three folders below, so a file added to one of them is built without a change to the project file.
- `ios/Gobusgo/Snapshot/`: the pure part, with no request and no view. It reads the manifest's bytes into bounded values, chooses the snapshot of the current service date, checks each file's size and SHA-256, decodes the files into counts, and puts each failure in words.
- `ios/Gobusgo/Gobusgo/`: the app's shell, which is the loader that fetches, the model that holds the screen's state, the screen, and the accent color.
- `ios/Gobusgo/GobusgoTests/`: the tests of the pure part, in Swift Testing, with a manifest written by hand and the files of `test/fixtures/routing/v2/`, read as the package's tests read them.

## Rules

- **iOS 17 is the oldest version.** `ios/GobusgoCore/Package.swift`, the deployment target of `mix gobusgo.ios.core`, and `IPHONEOS_DEPLOYMENT_TARGET` in `ios/Gobusgo/Gobusgo.xcodeproj/project.pbxproj` each state it and change together.
- **No third-party Swift dependency**, a project generator included. The core is the only code from outside `ios/`.
- **The generated files are never edited and never committed.** A change to the binding is made in `core/gobusgo-core-ffi/` and built again.
- **A refusal is a value, and a failed core assertion ends the app.** A decoder returns `refused` with its reason for a damaged file, and the caller handles it. The core is built to abort on a panic, so a broken invariant stops the process, and no Swift `catch` sees it.
- **A `switch` over an enum of the core has no `default`**, so a refusal the core gains fails to compile until each caller decides on it.
- **Only a file whose path ends in `.gz` is expanded.** A snapshot's stops, trips, transfers, positions, and connections are stored as the decoders read them; its names and trip path files are gzip streams. The caller names the largest content it accepts, and a stream that is cut short, corrupt, or over that bound gives no content.
- **A gzip stream holds one member.** A second member, or any byte after the first, is refused as an invalid stream, as a browser's `DecompressionStream` refuses it, so the web and iOS accept the same files.
- **The apps carry no shared bikes or scooters and never mention their operator.**
- **The screen's credit is the datastore's.** The provision sentence, the terms' name and address, and the statement of independence in `SnapshotScreen.swift` are those of the site for the Puget Sound region (`lib/gobusgo/AGENTS.md`, "Credits"), and `test/gobusgo/credits/credited_files_test.exs` fails when they differ. The manifest's `providers`, which name whose data a snapshot holds, are not read.
- **The pure part is compiled into the test bundle, which has no host app**, so the tests cannot reach the loader, and running them starts no app and makes no request.
- **The manifest is outside data.** One of another `formatVersion`, with more than 16 snapshots or a snapshot of more than 48 chunks, with a file over 8 MiB or a snapshot over 64 MiB, or with an address off the site's origin is refused before any file is fetched.
- **The current service date is the latest snapshot whose `serviceDayStartMs` has passed, while a connection still departs**, the rule of `serviceDateAt` in `assets/js/core/routing_journeys.js`. Where none matches, the screen says there is no schedule for right now.
- **Every request is bounded.** At most four files are fetched at once, each with 20 seconds between bytes and 60 seconds in all, no response is read past its bound, and a redirect is refused.
- **A known failure is a case of `LoadFailure`**, returned and never thrown, with its words beside it.
- **Decoding runs off the main actor**, in a function marked `@concurrent`.
- **The bundle identifier is a placeholder**, `org.example.placeholder.gobusgo`, until GOB-532 chooses the real one.
- **No signing team is committed.** Running on an iPhone needs one, chosen in Xcode, which writes it into the project file; leave that change out of every commit.

## Build and tests

On a Mac with Xcode 27.3 and its iOS 27.3 simulator, from the repository's root:

```sh
mix gobusgo.ios.core
cd ios/GobusgoCore
xcrun swift-format lint --strict --recursive Package.swift Sources Tests
xcodebuild test -scheme GobusgoCore -destination 'platform=iOS Simulator,name=iPhone 17,OS=27.3'
xcodebuild build -scheme GobusgoCore -destination 'generic/platform=iOS'
cd ../Gobusgo
xcrun swift-format lint --strict --recursive Gobusgo Snapshot GobusgoTests
xcodebuild test -scheme Gobusgo -destination 'platform=iOS Simulator,name=iPhone 17,OS=27.3'
xcodebuild build -scheme Gobusgo -configuration Release -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO
```

Run them after a change to `ios/`, `core/gobusgo-core-ffi/`, the core's routing snapshot reader, or the two fixture directories. `swift test` builds for the Mac, which the XCFramework holds no library for, so it cannot run the tests.

## CI

`.github/workflows/ios.yml` runs the commands above, except the package's own build for an iPhone, which the app's covers, on GitHub's `xcode-27` runner. It is apart from the CI workflow, whose success starts a release, so nothing here delays one.

- **Xcode is pinned to 27.3 and the simulator to the iPhone 17 of iOS 27.2.** The runner's image holds Xcode 27.3 without its simulator, so the tests run on iOS 27.2 there and on 27.3 on a developer's Mac. An image that drops either fails the job, and the pins then move to versions the [image's list](https://github.com/actions/runner-images/blob/main/images/macos/xcode-27-arm64-Readme.md) names (checked 2026-12-25).
- **Erlang and Elixir come from `erlef/setup-beam` with `ImageOS` set to `macos26`**, since version 1.24.1 knows no macOS 27. The setting goes once a release of the action knows it.
- **The workflow's `paths` list what the iOS build and its tests read.** A new fixture directory, or a module `mix gobusgo.ios.core` starts to call, is added there in the same commit.

## Measurements

Measured on 2026-12-25 with Xcode 27.3, on the live snapshot of that date: 9,499 stops, 13,476 trips, and 419,313 connections in 30 chunks, 34 files and 11.3 MB in all. No iPhone has been measured.

- **Size.** The app of an unsigned release archive for an iPhone is 897 KB, of which the executable is 878 KB, up from 784 KB and 764 KB before the binding held the walk and the engine (GOB-427), which the app does not call. By the linker's map of the smaller build, the Rust core was 371 KB of it and the Swift code uniffi generates 103 KB.
- **Decoding.** A release build on the iPhone 17 simulator decodes the files in 0.32 to 0.37 seconds. The core alone, called from Rust on the same Mac, decodes the connections, stops, and trips in 2.3 milliseconds, so nearly all of the time goes to the binding, which copies each column across one value at a time.
