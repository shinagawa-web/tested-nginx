import init, { parse } from '@shinagawa-web/twinx-engine'
import wasmUrl from '@shinagawa-web/twinx-engine/twinx_engine_wasm_bg.wasm?url'
import type { Parse } from './config'

export async function startEngine(): Promise<Parse> {
  await init({ module_or_path: wasmUrl })
  return parse
}
