import type { Answers, Question, Reply } from './engine-worker'

type Running = { worker: Worker; pending: Map<number, { ok: (answer: never) => void; fail: (error: Error) => void }> }

let running: Running | null = null
let lastId = 0
let preloading = false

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

export function ask<Q extends Question>(question: Q): Promise<Answers[Q['kind']]> {
  const { worker, pending } = start()
  const id = ++lastId
  return new Promise((ok, fail) => {
    pending.set(id, { ok, fail })
    worker.postMessage({ ...question, id })
  })
}

const whenIdle = (f: () => void) => {
  if (typeof requestIdleCallback === 'function') return void requestIdleCallback(() => f())
  const later = () => setTimeout(f, 200)
  if (document.readyState === 'complete') later()
  else addEventListener('load', later, { once: true })
}

export function preload(): void {
  if (preloading) return
  preloading = true
  whenIdle(() => void ask({ kind: 'version' }).catch(() => {}))
}
