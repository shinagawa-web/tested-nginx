import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { check, directives, type Files, initSync, parse as engineParse } from '@shinagawa-web/twinx-engine'
import { checked } from './checked'
import type { Parse } from './config'

initSync({ module: readFileSync(createRequire(import.meta.url).resolve('@shinagawa-web/twinx-engine/twinx_engine_wasm_bg.wasm')) })

export const parse: Parse = engineParse
// For the tests of the config check, which give the engine's answers to the fake worker (test/fake-worker.ts).
export { check, explain, version } from '@shinagawa-web/twinx-engine'

// What the worker of the config check (app/engine-worker.ts) answers to a check, through the real engine: for the
// fake worker of the tests (test/fake-worker.ts) and the samples page of the dev server (app/dev/config-check.tsx).
export const checkByEngine = (q: { files: Files; main: string; nginx: string }) =>
  checked({ check, parse: engineParse, directives }, q.files, q.main, q.nginx)
