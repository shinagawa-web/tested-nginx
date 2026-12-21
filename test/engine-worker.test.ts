// app/engine-worker.ts does not run in jsdom. Here it is imported as a module, with the engine mocked and the
// worker's addEventListener and postMessage on globalThis (#207).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Ask, Reply } from '../app/engine-worker'

const engine = vi.hoisted(() => ({
  init: vi.fn<(input: unknown) => Promise<unknown>>(),
  check: vi.fn<(...args: unknown[]) => unknown>(),
  explain: vi.fn<(...args: unknown[]) => unknown>(),
  parse: vi.fn<(...args: unknown[]) => unknown>(),
  version: vi.fn<() => unknown>(),
}))
// init returns a new promise, not the mock's: vi.fn handles the promises it returns, which would hide an unhandled rejection.
vi.mock('@shinagawa-web/twinx-engine', () => ({
  default: (input: unknown) => engine.init(input).then((x) => x),
  check: engine.check,
  explain: engine.explain,
  parse: engine.parse,
  version: engine.version,
}))

let onMessage: (e: { data: Ask }) => void
let posted: ReturnType<typeof vi.fn<(reply: Reply) => void>>
// Imports the worker afresh, as a browser starts each worker, and sends it the asks; resolves with its replies.
const start = async () => {
  vi.resetModules()
  await import('../app/engine-worker')
}
const send = async (...asks: Ask[]) => {
  for (const data of asks) onMessage({ data })
  await vi.waitFor(() => expect(posted).toHaveBeenCalledTimes(asks.length))
  return posted.mock.calls.map(([reply]) => reply)
}
const files = { 'nginx.conf': 'events {}' }
const request = { scheme: 'http' as const, host: 'a.test', method: 'GET', path: '/' }

beforeEach(() => {
  for (const f of Object.values(engine)) f.mockReset()
  engine.init.mockResolvedValue({})
  posted = vi.fn<(reply: Reply) => void>()
  vi.stubGlobal('postMessage', posted)
  vi.stubGlobal('addEventListener', (type: string, f: typeof onMessage) => {
    if (type === 'message') onMessage = f
  })
})
afterEach(() => vi.unstubAllGlobals())

it('loads the wasm once, when it starts', async () => {
  await start()
  expect(engine.init).toHaveBeenCalledTimes(1)
  expect(engine.init.mock.calls[0][0]).toEqual({ module_or_path: expect.stringContaining('twinx_engine_wasm_bg') })
})

it('answers each ask with its id, and passes the nginx version on', async () => {
  engine.check.mockReturnValue({ refused: false })
  engine.explain.mockReturnValue({ status: 404 })
  engine.version.mockReturnValue({ default: '1.30' })
  await start()
  expect(
    await send(
      { id: 7, kind: 'check', files, main: 'nginx.conf', nginx: '1.24' },
      { id: 3, kind: 'explain', files, main: 'nginx.conf', nginx: '1.25', request },
      { id: 9, kind: 'version' },
    ),
  ).toEqual([
    { id: 7, answer: { refused: false, topLevel: [] } },
    { id: 3, answer: { status: 404 } },
    { id: 9, answer: { default: '1.30' } },
  ])
  expect(engine.check).toHaveBeenCalledWith(files, 'nginx.conf', '1.24')
  expect(engine.explain).toHaveBeenCalledWith(files, 'nginx.conf', request, '1.25')
})

it('answers failed when check throws, and goes on answering', async () => {
  engine.check.mockImplementationOnce(() => {
    throw new Error('RuntimeError: unreachable')
  })
  engine.check.mockReturnValue({ refused: true })
  await start()
  expect(
    await send(
      { id: 1, kind: 'check', files, main: 'nginx.conf', nginx: '1.30' },
      { id: 2, kind: 'check', files, main: 'nginx.conf', nginx: '1.30' },
    ),
  ).toEqual([
    { id: 1, failed: 'Error: RuntimeError: unreachable' },
    { id: 2, answer: { refused: true, topLevel: [] } },
  ])
})

const at = (file: string) => ({ file, line: 1 })
const directive = (name: string, file = 'nginx.conf') => ({ name, args: [], block: null, at: at(file) })

it('answers a check with the names of the top-level directives of the main file, from parse after check', async () => {
  engine.check.mockReturnValue({ refused: false })
  // parse puts the directives of an included file in place of its include.
  engine.parse.mockReturnValue({ directives: [directive('user'), directive('upstream', 'u.conf'), directive('events')] })
  await start()
  expect(await send({ id: 1, kind: 'check', files, main: 'nginx.conf', nginx: '1.24' })).toEqual([
    { id: 1, answer: { refused: false, topLevel: ['user', 'events'] } },
  ])
  expect(engine.parse).toHaveBeenCalledWith(files, 'nginx.conf', '1.24')
  expect(engine.check.mock.invocationCallOrder[0]).toBeLessThan(engine.parse.mock.invocationCallOrder[0])
})

it('gives an include that was not given to parse as an empty file, and asks it again', async () => {
  engine.check.mockReturnValue({ refused: false })
  engine.parse
    .mockReturnValueOnce({ error: { ...at('nginx.conf'), message: 'file "/etc/nginx/a.conf" was not given' } })
    .mockReturnValueOnce({ error: { ...at('/etc/nginx/a.conf'), message: 'file "b.conf" was not given' } })
    .mockReturnValueOnce({ directives: [directive('location')] })
  await start()
  expect(await send({ id: 1, kind: 'check', files, main: 'nginx.conf', nginx: '1.30' })).toEqual([
    { id: 1, answer: { refused: false, topLevel: ['location'] } },
  ])
  expect(engine.parse.mock.calls.map(([f]) => f)).toEqual([
    files,
    { ...files, '/etc/nginx/a.conf': '' },
    { ...files, '/etc/nginx/a.conf': '', 'b.conf': '' },
  ])
})

it('answers a check with no names when parse gives an error or throws, and the check as it is', async () => {
  engine.check.mockReturnValue({ refused: true })
  engine.parse
    .mockReturnValueOnce({ error: { ...at('nginx.conf'), message: 'unexpected "}"' } })
    // A file named as not given that was given (it cannot be read) ends the asking, too.
    .mockReturnValueOnce({ error: { ...at('nginx.conf'), message: 'file "nginx.conf" was not given' } })
    .mockImplementationOnce(() => {
      throw new Error('RuntimeError: unreachable')
    })
  await start()
  const asks = [1, 2, 3].map((id) => ({ id, kind: 'check' as const, files, main: 'nginx.conf', nginx: '1.30' }))
  expect(await send(...asks)).toEqual([1, 2, 3].map((id) => ({ id, answer: { refused: true, topLevel: [] } })))
  expect(engine.parse).toHaveBeenCalledTimes(3)
})

it('answers failed to every ask when the wasm does not load, and reports nothing before an ask comes', async () => {
  engine.init.mockRejectedValue(new TypeError('Failed to fetch'))
  const unhandled: unknown[] = []
  const onUnhandled = (reason: unknown) => unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)
  try {
    await start()
    // The first ask may come long after the load failed. Until then the failed load is not reported as an
    // unhandled rejection (in the browser, an error in the console).
    await new Promise((ok) => setTimeout(ok, 20))
    expect(unhandled).toEqual([])
  } finally {
    process.off('unhandledRejection', onUnhandled)
  }
  expect(await send({ id: 4, kind: 'version' }, { id: 5, kind: 'check', files, main: 'nginx.conf', nginx: '1.30' })).toEqual([
    { id: 4, failed: 'TypeError: Failed to fetch' },
    { id: 5, failed: 'TypeError: Failed to fetch' },
  ])
  expect(engine.check).not.toHaveBeenCalled()
})
