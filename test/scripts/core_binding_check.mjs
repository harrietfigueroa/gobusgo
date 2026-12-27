// Checks that a function crosses each of the core's WebAssembly bindings, the
// core's and the games': it calls `coreVersion` through each JavaScript loader
// and compares the answer with the workspace version in the manifest at
// `MANIFEST_URL`. Node has no document, as a worker has none, so a module that
// needs one fails here. Node cannot fetch a `file:` address, so each module's
// bytes are handed to its loader's synchronous initialization. Run it with
// `node test/scripts/core_binding_check.mjs` after `mix gobusgo.assets.core`;
// it exits non-zero and names what differs.

import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import * as core from "../../priv/static/assets/core/gobusgo_core.js"
import * as games from "../../priv/static/assets/games/gobusgo_games.js"

const ASSETS_URL = new URL("../../priv/static/assets/", import.meta.url)
const MANIFEST_URL = new URL("../../core/Cargo.toml", import.meta.url)
const VERSION_LINE = /^version = "(\d+\.\d+\.\d+)"$/gm

const bindings = [
  {name: "core", binding: core, modulePath: "core/gobusgo_core_bg.wasm"},
  {name: "games", binding: games, modulePath: "games/gobusgo_games_bg.wasm"}
]

const manifest = readFileSync(MANIFEST_URL, "utf8")
const versionMatches = Array.from(manifest.matchAll(VERSION_LINE))
assert.equal(versionMatches.length, 1, "core/Cargo.toml holds one version line, its workspace's")
const manifestVersion = versionMatches[0][1]

assert.equal(typeof document, "undefined", "the check runs without a document")

for (const {name, binding, modulePath} of bindings) {
  const moduleUrl = new URL(modulePath, ASSETS_URL)
  const moduleBytes = readFileSync(moduleUrl)
  binding.initSync({module: moduleBytes})

  const bindingVersion = binding.coreVersion()
  assert.equal(bindingVersion, manifestVersion, `coreVersion() of the ${name} binding differs from core/Cargo.toml`)

  console.log(`The ${name} WebAssembly binding answers core version ${bindingVersion}.`)
}
