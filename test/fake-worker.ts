import type { Ask, Question, Reply } from '../app/engine-worker'
import { checkByEngine, explain, version } from '../src/engine-node'

export { checkByEngine }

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
  crash(message = '') {
    this.dispatchEvent(new ErrorEvent('error', { message }))
  }
}
