// The page's side of the engine worker (app/engine-worker.ts). The island of the config check uses only this
// module, so that its tests can replace it with a fake worker: jsdom has no Worker.
import type { Answers, Question, Reply } from './engine-worker'

type Running = { worker: Worker; pending: Map<number, { ok: (answer: never) => void; fail: (error: Error) => void }> }

let running: Running | null = null
let lastId = 0
let preloading = false

// A panic inside the wasm leaves the instance broken, and a worker whose script or wasm did not load answers
// nothing useful again. So after a failed reply or an error event, every pending ask is rejected and the worker
// is dropped: the next ask starts a new one.
const start = (): Running => {
  if (running) return running
  const worker = new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' })
  const current: Running = { worker, pending: new Map() }
  const drop = (error: Error) => {
    if (running === current) running = null
    worker.terminate()
    for (const p of current.pending.values()) p.fail(error)
    current.pending.clear()
  }
  worker.addEventListener('message', (e: MessageEvent<Reply>) => {
    const reply = e.data
    const p = current.pending.get(reply.id)
    if (!p) return
    if ('failed' in reply) return drop(new Error(reply.failed))
    current.pending.delete(reply.id)
    p.ok(reply.answer as never)
  })
  worker.addEventListener('error', (e: ErrorEvent) => drop(new Error(e.message || 'the engine worker did not start')))
  running = current
  return current
}

// Asks the worker, starting it if none runs. Each ask gets its own id, and only the reply with that id answers it.
export function ask<Q extends Question>(question: Q): Promise<Answers[Q['kind']]> {
  const { worker, pending } = start()
  const id = ++lastId
  return new Promise((ok, fail) => {
    pending.set(id, { ok, fail })
    worker.postMessage({ ...question, id })
  })
}

// Runs f once the page has loaded and the browser has nothing else to do, so that it delays neither the first
// render nor the first input.
const whenIdle = (f: () => void) => {
  if (typeof requestIdleCallback === 'function') return void requestIdleCallback(() => f())
  const later = () => setTimeout(f, 200)
  if (document.readyState === 'complete') later()
  else addEventListener('load', later, { once: true })
}

// Starts the worker and loads the engine in advance, once per page, when the browser is idle (#207). An ask
// during the load goes to the same worker and waits for the same load. A failed load shows nothing: the worker
// is dropped, and the next ask starts a new one.
export function preload(): void {
  if (preloading) return
  preloading = true
  whenIdle(() => void ask({ kind: 'version' }).catch(() => {}))
}
