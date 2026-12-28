// A manifest of one snapshot, written by hand in the form the site publishes.
// Each test names the values it changes and leaves the rest valid.

import Foundation

struct ManifestText: Sendable {
  var formatVersion = 2
  var snapshotCount = 1
  var serviceDate = "2026-12-25"
  var stopsPath = "/routing/stops.bin"
  var stopsByteSize = 100
  var chunkCount = 1
  var chunkByteSize = 500

  var bytes: Data {
    let snapshots = Array(repeating: snapshot, count: snapshotCount)
    let list = snapshots.joined(separator: ",")
    let text = "{\"formatVersion\": \(formatVersion), \"snapshots\": [\(list)]}"
    return Data(text.utf8)
  }

  private var snapshot: String {
    let chunks = Array(repeating: chunk, count: chunkCount)
    let list = chunks.joined(separator: ",")
    return """
      {
        "serviceDate": "\(serviceDate)",
        "serviceDayStartMs": 1798185600000,
        "providers": [
          {
            "id": "onebusaway", "name": "OneBusAway", "credit": null,
            "terms": {"name": "Terms of Use", "url": "https://transit.example/terms"}
          }
        ],
        "stopCount": 3,
        "files": {
          "stops": {"path": "\(stopsPath)", "byteSize": \(stopsByteSize), "sha256": "aa"},
          "trips": {"path": "/routing/trips.bin", "byteSize": 200, "sha256": "bb"},
          "transfers": {"path": "/routing/transfers.bin", "byteSize": 300, "sha256": "cc"},
          "positions": {"path": "/routing/positions.bin", "byteSize": 400, "sha256": "dd"},
          "names": {"path": "/routing/names.json.gz", "byteSize": 50, "sha256": "ee"}
        },
        "connectionChunks": [\(list)]
      }
      """
  }

  private var chunk: String {
    """
    {
      "path": "/routing/connections.bin", "byteSize": \(chunkByteSize), "sha256": "ff",
      "count": 7, "departureSMin": 86400, "departureSMax": 90000
    }
    """
  }
}

func siteURL(_ path: String) throws -> URL {
  guard let url = URL(string: "https://transit.example" + path) else {
    throw InvalidTestAddress(path: path)
  }

  return url
}

private struct InvalidTestAddress: Error {
  let path: String
}
