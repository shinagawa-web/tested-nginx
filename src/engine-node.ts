import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { check, directives, type Files, initSync, parse as engineParse } from '@shinagawa-web/twinx-engine'
import { checked } from './checked'
import type { Parse } from './config'

initSync({ module: readFileSync(createRequire(import.meta.url).resolve('@shinagawa-web/twinx-engine/twinx_engine_wasm_bg.wasm')) })

export const parse: Parse = engineParse
export { check, explain, version } from '@shinagawa-web/twinx-engine'

export const checkByEngine = (q: { files: Files; main: string; nginx: string }) =>
  checked({ check, parse: engineParse, directives }, q.files, q.main, q.nginx)
