# iOS

`ios/` holds the code of the native iOS app (GOB-526). Today that is one Swift package, `ios/GobusgoCore/`, through which an app reads the Rust core of `core/`; there is no app yet.

## Files

- `ios/GobusgoCore/Package.swift`: the package, for iOS 17 and later, in the Swift 6 language mode. Its one library product, `GobusgoCore`, holds two modules an app imports: `GobusgoCore`, the core's functions and records, and `GobusgoGzip`, the gzip expander. A warning in hand-written code is an error; the generated code, which uniffi owns, is held to the language mode alone.
- `ios/GobusgoCore/GobusgoCoreFFI.xcframework` and `ios/GobusgoCore/Generated/`: the core's static libraries, a binary target, and the Swift source uniffi generates, the whole of the `GobusgoCore` module. `mix gobusgo.ios.core` writes both and git ignores both (`core/AGENTS.md`, "Build").
- `ios/GobusgoCore/Sources/GobusgoGzip/GzipExpansion.swift`: `expandGzip(_:expandedByteCountMax:)`, which expands a gzip stream in memory with the system's zlib, through the module map the iOS SDK ships for it.
- `ios/GobusgoCore/Tests/GobusgoCoreTests/`: the tests, in Swift Testing. They read `test/fixtures/routing/v2/` and `test/fixtures/routing/names-v1/` from the repository, by a path that starts at the test's own source file, so the package copies no fixture and the tests run on a simulator, which reads the Mac's files, and not on an iPhone.

## Rules

- **iOS 17 is the oldest version.** `Package.swift` and the deployment target of `mix gobusgo.ios.core` both state it and change together.
- **No third-party Swift dependency**, a project generator included. The core is the only code from outside `ios/`.
- **The generated files are never edited and never committed.** A change to the binding is made in `core/gobusgo-core-ffi/` and built again.
- **A refusal is a value, and a failed core assertion ends the app.** A decoder returns `refused` with its reason for a damaged file, and the caller handles it. The core is built to abort on a panic, so a broken invariant stops the process, and no Swift `catch` sees it.
- **A `switch` over an enum of the core has no `default`**, so a refusal the core gains fails to compile until each caller decides on it.
- **Only a file whose path ends in `.gz` is expanded.** A snapshot's stops, trips, transfers, positions, and connections are stored as the decoders read them; its names and trip path files are gzip streams. The caller names the largest content it accepts, and a stream that is cut short, corrupt, or over that bound gives no content.
- **A gzip stream holds one member.** A second member, or any byte after the first, is refused as an invalid stream, as a browser's `DecompressionStream` refuses it, so the web and iOS accept the same files.
- **The apps carry no shared bikes or scooters and never mention their operator.**

## Build and tests

On a Mac with Xcode 27.3 and its iOS 27.3 simulator, from the repository's root; CI runs none of these:

```sh
mix gobusgo.ios.core
cd ios/GobusgoCore
xcrun swift-format lint --strict --recursive Package.swift Sources Tests
xcodebuild test -scheme GobusgoCore -destination 'platform=iOS Simulator,name=iPhone 17,OS=27.3'
xcodebuild build -scheme GobusgoCore -destination 'generic/platform=iOS'
```

Run them after a change to `ios/`, `core/gobusgo-core-ffi/`, the core's routing snapshot reader, or the two fixture directories. `swift test` builds for the Mac, which the XCFramework holds no library for, so it cannot run the tests.
