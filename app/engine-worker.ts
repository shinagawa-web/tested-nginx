// The worker of the config check (#207). A check blocks its thread, so the engine runs here, not in the page.
// It lives under app/ but not in routes or islands: in src/ honox's dev server answers 404 for it, and the
// worker's error event has no message. The page talks to it through app/engine-client.ts.
import init, {
  check,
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

// nginx is a minor such as "1.30". version asks for nothing but the loaded engine: the client sends it to load
// the engine in advance. A check is answered with the names of the main file's top-level directives too
// (src/checked.ts), so that the page needs one ask, and the parsed tree stays in the worker.
export type Question =
  | { kind: 'check'; files: Files; main: string; nginx: string }
  | { kind: 'explain'; files: Files; main: string; nginx: string; request: ExplainRequest }
  | { kind: 'version' }
export type Ask = { id: number } & Question
export type Answers = { check: Checked; explain: ExplainAnswer; version: Version }
export type Reply = { id: number } & ({ answer: Answers[Question['kind']] } | { failed: string })

const ready = init({ module_or_path: wasmUrl })
// A failed load is answered as failed to every ask; this only keeps it from being reported as unhandled before one comes.
ready.catch(() => {})

const run = (q: Question): Answers[Question['kind']] => {
  switch (q.kind) {
    case 'check':
      return checked({ check, parse }, q.files, q.main, q.nginx)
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
