import init, {
  check,
  directives,
  explain,
  parse,
  version,
  type ExplainAnswer,
  type ExplainRequest,
  type Files,
  type Version,
} from '@shinagawa-web/twinx-engine'
import wasmUrl from '@shinagawa-web/twinx-engine/twinx_engine_wasm_bg.wasm?url'
import { type Checked, checked } from '../src/checked'

export type Question =
  | { kind: 'check'; files: Files; main: string; nginx: string }
  | { kind: 'explain'; files: Files; main: string; nginx: string; request: ExplainRequest }
  | { kind: 'version' }
export type Ask = { id: number } & Question
export type Answers = { check: Checked; explain: ExplainAnswer; version: Version }
export type Reply = { id: number } & ({ answer: Answers[Question['kind']] } | { failed: string })

const ready = init({ module_or_path: wasmUrl })
ready.catch(() => {})

const run = (q: Question): Answers[Question['kind']] => {
  switch (q.kind) {
    case 'check':
      return checked({ check, parse, directives }, q.files, q.main, q.nginx)
    case 'explain':
      return explain(q.files, q.main, q.request, q.nginx)
    case 'version':
      return version()
  }
}
const answer = async (ask: Ask): Promise<Reply> => {
  try {
    await ready
    return { id: ask.id, answer: run(ask) }
  } catch (error) {
    return { id: ask.id, failed: String(error) }
  }
}
addEventListener('message', (e: MessageEvent<Ask>) => {
  void answer(e.data).then((reply) => postMessage(reply))
})
