// @vitest-environment jsdom
// app/engine-client.ts, with the fake worker of test/fake-worker.ts, which answers through the real engine (#207).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as Client from '../app/engine-client'
import { FakeWorker } from './fake-worker'

let client: typeof Client
// The idle callbacks the client asked for; a test runs them when the browser would be idle.
let idle: (() => void)[]
const files = { 'nginx.conf': 'events {}\nhttp {\nserver { listen 80; }\n}\n' }
const checkAsk = (nginx: string) => ({ kind: 'check' as const, files, main: 'nginx.conf', nginx })
const tick = () => new Promise((ok) => setTimeout(ok, 0))
const workers = () => FakeWorker.made

beforeEach(async () => {
  FakeWorker.made = []
  idle = []
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('requestIdleCallback', (f: () => void) => idle.push(f))
  // The client keeps its worker for the whole page; each test gets a fresh module, so a fresh page.
  vi.resetModules()
  client = await import('../app/engine-client')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('starts a module worker from app/engine-worker.ts on the first ask', async () => {
  expect(workers()).toHaveLength(0)
  void client.ask({ kind: 'version' })
  expect(workers()).toHaveLength(1)
  const [w] = workers()
  // Vite rewrites the URL into its worker form (engine-worker.ts?worker_file&type=module here, a bundled file in the build).
  expect(new URL(w.url).pathname).toBe('/app/engine-worker.ts')
  expect(w.options).toEqual({ type: 'module' })
})

it('gives each ask its own id, and answers each with the reply of that id', async () => {
  const at24 = client.ask(checkAsk('1.24'))
  const at25 = client.ask(checkAsk('1.25'))
  const [w] = workers()
  expect(workers()).toHaveLength(1)
  expect(w.asks).toEqual([
    { id: 1, ...checkAsk('1.24') },
    { id: 2, ...checkAsk('1.25') },
  ])
  // A reply with an id that no ask waits for changes nothing.
  w.answer(2)
  w.dispatchEvent(new MessageEvent('message', { data: { id: 99, answer: {} } }))
  w.answer(1)
  expect((await at24).refused).toBe(false)
  expect((await at25).refused).toBe(false)
  const later = client.ask({ kind: 'version' })
  w.answer(3)
  expect((await later).default).toBe('1.30')
})

it('answers out-of-order replies to the right asks', async () => {
  const ssl = {
    'nginx.conf': 'events {}\nhttp {\nserver { listen 443 ssl; ssl on; ssl_certificate a.crt; ssl_certificate_key a.key; }\n}\n',
  }
  const at24 = client.ask({ kind: 'check', files: ssl, main: 'nginx.conf', nginx: '1.24' })
  const at25 = client.ask({ kind: 'check', files: ssl, main: 'nginx.conf', nginx: '1.25' })
  const [w] = workers()
  w.answer(2)
  w.answer(1)
  expect(await at24).toMatchObject({ error: null, refused: false })
  expect(await at25).toMatchObject({ error: { message: 'unknown directive "ssl"' }, refused: true })
})

it('starts one worker and loads the engine when the browser is idle, not before', async () => {
  client.preload()
  client.preload()
  await tick()
  expect(workers()).toHaveLength(0)
  expect(idle).toHaveLength(1)
  idle[0]()
  expect(workers()).toHaveLength(1)
  expect(workers()[0].asks).toEqual([{ id: 1, kind: 'version' }])
})

it('falls back to a short timeout after load where the browser has no requestIdleCallback', async () => {
  vi.stubGlobal('requestIdleCallback', undefined)
  vi.useFakeTimers()
  client.preload()
  expect(document.readyState).toBe('complete')
  vi.advanceTimersByTime(199)
  expect(workers()).toHaveLength(0)
  vi.advanceTimersByTime(1)
  expect(workers()).toHaveLength(1)
})

it('sends an ask during the early load to the same worker', async () => {
  client.preload()
  idle[0]()
  const checked = client.ask(checkAsk('1.30'))
  const [w] = workers()
  expect(workers()).toHaveLength(1)
  w.answerAll()
  expect((await checked).refused).toBe(false)
})

it('drops the worker after a failed early load, and the next ask starts a new one', async () => {
  client.preload()
  idle[0]()
  const [first] = workers()
  first.fail(1, 'TypeError: Failed to fetch')
  expect(first.terminated).toBe(true)
  const checked = client.ask(checkAsk('1.30'))
  expect(workers()).toHaveLength(2)
  const second = workers()[1]
  expect(second.asks).toEqual([{ id: 2, ...checkAsk('1.30') }])
  second.answerAll()
  expect((await checked).refused).toBe(false)
})

it('rejects every pending ask after a failed reply, and the next ask starts a new worker', async () => {
  const a = client.ask(checkAsk('1.30'))
  const b = client.ask(checkAsk('1.31'))
  const [first] = workers()
  first.fail(1)
  await expect(a).rejects.toThrow('RuntimeError: unreachable')
  await expect(b).rejects.toThrow('RuntimeError: unreachable')
  expect(first.terminated).toBe(true)
  // A late reply of the dropped worker answers nothing.
  first.answer(2)
  const c = client.ask(checkAsk('1.30'))
  expect(workers()).toHaveLength(2)
  workers()[1].answerAll()
  expect((await c).refused).toBe(false)
})

it('rejects the pending asks on an error event with no reply, and the next ask starts a new worker', async () => {
  const a = client.ask(checkAsk('1.30'))
  const [first] = workers()
  first.crash()
  await expect(a).rejects.toThrow('the engine worker did not start')
  expect(first.terminated).toBe(true)
  const b = client.ask(checkAsk('1.30'))
  expect(workers()).toHaveLength(2)
  workers()[1].answerAll()
  expect((await b).refused).toBe(false)
})
