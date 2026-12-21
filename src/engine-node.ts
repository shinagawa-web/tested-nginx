import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { initSync, parse as engineParse } from '@shinagawa-web/twinx-engine'
import type { Parse } from './config'

initSync({ module: readFileSync(createRequire(import.meta.url).resolve('@shinagawa-web/twinx-engine/twinx_engine_wasm_bg.wasm')) })

export const parse: Parse = engineParse
// For the tests of the config check, which give the engine's answers to the fake worker (test/fake-worker.ts).
// engineParse is the engine's own parse, which takes the nginx version, as the worker calls it.
export { check, explain, parse as engineParse, version } from '@shinagawa-web/twinx-engine'
