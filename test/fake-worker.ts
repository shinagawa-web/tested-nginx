// A stand-in for the Worker of app/engine-client.ts, for jsdom, which has no Worker (#207). It takes the same
// Ask, gives it to the engine through src/engine-node.ts, and posts the same Reply. A test decides when each
// ask is answered, and can answer out of order, answer failed, or fire error without a reply.
import type { Ask, Question, Reply } from '../app/engine-worker'
import { checked } from '../src/checked'
import { check, engineParse, explain, version } from '../src/engine-node'

// What the worker answers to a check, through the real engine.
export const checkByEngine = (q: Extract<Question, { kind: 'check' }>) => checked({ check, parse: engineParse }, q.files, q.main, q.nginx)

const run = (q: Question) => {
  switch (q.kind) {
    case 'check':
      return checkByEngine(q)
    case 'explain':
      return explain(q.files, q.main, q.request, q.nginx)
    case 'version':
      return version()
  }
}

export class FakeWorker extends EventTarget {
  static made: FakeWorker[] = []
  asks: Ask[] = []
  terminated = false
  constructor(
    readonly url: string | URL,
    readonly options?: WorkerOptions,
  ) {
    super()
    FakeWorker.made.push(this)
  }
  postMessage(ask: Ask) {
    this.asks.push(ask)
  }
  terminate() {
    this.terminated = true
  }
  private reply(data: Reply) {
    this.dispatchEvent(new MessageEvent('message', { data }))
  }
  // Answers the ask with this id as the worker would, through the real engine.
  answer(id: number) {
    const ask = this.asks.find((a) => a.id === id)
    if (!ask) throw new Error(`no ask with id ${id}`)
    this.reply({ id, answer: run(ask) })
  }
  answerAll() {
    for (const a of this.asks) this.answer(a.id)
  }
  fail(id: number, failed = 'RuntimeError: unreachable') {
    this.reply({ id, failed })
  }
  // What a browser fires when the worker's script does not load: an error event, and no reply.
  crash(message = '') {
    this.dispatchEvent(new ErrorEvent('error', { message }))
  }
}
