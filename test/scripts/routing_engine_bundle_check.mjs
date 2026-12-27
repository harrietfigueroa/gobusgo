// Checks that the vehicle page's bundle plans trips with the Rust engine, as
// the `default` esbuild profile's alias of `#core/routing_engine.js` has it.
// It reads the metafile of the build and compares the bytes the JavaScript
// engine holds in the bundle with what its constants alone take: the core's
// modules import those from the engine's file whichever engine plans. Run it
// after `mix assets.build` with `node test/scripts/routing_engine_bundle_check.mjs`;
// it exits non-zero and names the bytes when the engine itself is bundled.

import {ok} from "node:assert/strict"
import {readFileSync} from "node:fs"

const METAFILE_URL = new URL("../../_build/assets/app.meta.json", import.meta.url)
const BUNDLE_PATH = "../priv/static/assets/js/app.js"
const ENGINE_PATH = "js/core/routing_engine.js"
const ENGINE_CONSTANTS_BYTES_MAX = 512

const metafileText = readFileSync(METAFILE_URL, "utf8")
const metafile = JSON.parse(metafileText)
const bundle = metafile.outputs[BUNDLE_PATH]
ok(bundle !== undefined, `the metafile names no output ${BUNDLE_PATH}`)
const engine = bundle.inputs[ENGINE_PATH]
ok(engine !== undefined, `the metafile names no input ${ENGINE_PATH} of the bundle`)

const engineBytes = engine.bytesInOutput
ok(
  engineBytes <= ENGINE_CONSTANTS_BYTES_MAX,
  `the bundle holds ${engineBytes} bytes of the JavaScript engine, more than the ${ENGINE_CONSTANTS_BYTES_MAX} its constants may take: ` +
    "the default esbuild profile of config/config.exs must alias #core/routing_engine.js to core.js"
)

console.log(`The bundle holds ${engineBytes} bytes of the JavaScript engine, its constants alone.`)
