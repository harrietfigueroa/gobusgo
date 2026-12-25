// Reads the fixtures the Elixir, JavaScript, and Rust tests share from the
// repository this file was compiled in. The simulator reads the Mac's files,
// so the package copies none of them.

import Foundation

private let directoryCountToRepositoryRoot = 5

private func repositoryRoot() -> URL {
  var url = URL(filePath: #filePath)

  for _ in 0..<directoryCountToRepositoryRoot {
    url.deleteLastPathComponent()
  }

  return url
}

/// The bytes of the file at `path` under `test/fixtures/`.
func fixtureBytes(_ path: String) throws -> Data {
  let fixtures = repositoryRoot().appending(path: "test/fixtures", directoryHint: .isDirectory)
  let file = fixtures.appending(path: path, directoryHint: .notDirectory)
  return try Data(contentsOf: file)
}

/// The value of the JSON file at `path` under `test/fixtures/`.
func fixtureValue<Value: Decodable>(_ type: Value.Type, at path: String) throws -> Value {
  let bytes = try fixtureBytes(path)
  return try JSONDecoder().decode(type, from: bytes)
}
