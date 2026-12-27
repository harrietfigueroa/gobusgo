// swift-tools-version: 6.2

import PackageDescription

let strictSettings: [SwiftSetting] = [.treatAllWarnings(as: .error)]

let package = Package(
  name: "GobusgoCore",
  platforms: [.iOS(.v17)],
  products: [
    .library(name: "GobusgoCore", targets: ["GobusgoCore", "GobusgoGzip"])
  ],
  targets: [
    .binaryTarget(name: "GobusgoCoreFFI", path: "GobusgoCoreFFI.xcframework"),
    .target(name: "GobusgoCore", dependencies: ["GobusgoCoreFFI"], path: "Generated"),
    .target(name: "GobusgoGzip", swiftSettings: strictSettings),
    .testTarget(
      name: "GobusgoCoreTests",
      dependencies: ["GobusgoCore", "GobusgoGzip"],
      swiftSettings: strictSettings
    ),
  ],
  swiftLanguageModes: [.v6]
)
