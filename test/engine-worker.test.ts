// app/engine-worker.ts does not run in jsdom. Here it is imported as a module, with the engine mocked and the
// worker's addEventListener and postMessage on globalThis (#207).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Ask, Reply } from '../app/engine-worker'

const engine = vi.hoisted(() => ({
  init: vi.fn<(input: unknown) => Promise<unknown>>(),
  check: vi.fn<(...args: unknown[]) => unknown>(),
  directives: vi.fn<(...args: unknown[]) => unknown>(),
  explain: vi.fn<(...args: unknown[]) => unknown>(),
  parse: vi.fn<(...args: unknown[]) => unknown>(),
  version: vi.fn<() => unknown>(),
}))
// init returns a new promise, not the mock's: vi.fn handles the promises it returns, which would hide an unhandled rejection.
vi.mock('@shinagawa-web/twinx-engine', () => ({
  default: (input: unknown) => engine.init(input).then((x) => x),
  check: engine.check,
  directives: engine.directives,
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
// What src/checked.ts adds to the engine's answer when there is no load_module and no geoip directive.
const noTree = { loaded: [], geoip: [], variables: [] }
// What nginx says besides the error: src/checked.ts gives each message nginx's line.
const said = { warnings: [], ignored: [], conflicts: [] }
const request = { scheme: 'http' as const, host: 'a.test', method: 'GET', path: '/' }

beforeEach(() => {
  for (const f of Object.values(engine)) f.mockReset()
  engine.init.mockResolvedValue({})
  engine.parse.mockReturnValue({ directives: [] })
  engine.directives.mockReturnValue([])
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
  engine.check.mockReturnValue({ ...said, notes: [], refused: false })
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
    { id: 7, answer: { ...said, notes: [], refused: false, ...noTree } },
    { id: 3, answer: { status: 404 } },
    { id: 9, answer: { default: '1.30' } },
  ])
  expect(engine.check).toHaveBeenCalledWith(files, 'nginx.conf', '1.24')
  expect(engine.parse).toHaveBeenCalledWith(files, 'nginx.conf', '1.24')
  expect(engine.explain).toHaveBeenCalledWith(files, 'nginx.conf', request, '1.25')
})

it('answers failed when check throws, and goes on answering', async () => {
  engine.check.mockImplementationOnce(() => {
    throw new Error('RuntimeError: unreachable')
  })
  engine.check.mockReturnValue({ ...said, notes: [], refused: true })
  await start()
  expect(
    await send(
      { id: 1, kind: 'check', files, main: 'nginx.conf', nginx: '1.30' },
      { id: 2, kind: 'check', files, main: 'nginx.conf', nginx: '1.30' },
    ),
  ).toEqual([
    { id: 1, failed: 'Error: RuntimeError: unreachable' },
    { id: 2, answer: { ...said, notes: [], refused: true, ...noTree } },
  ])
})

it('answers a check of a text with no http or events block with the check of it as a whole nginx.conf', async () => {
  const fragment = { 'nginx.conf': 'server {}', 'a.conf': '' }
  const refused = {
    ...said,
    error: { file: 'nginx.conf', line: 1, message: '"server" directive is not allowed here' },
    notes: [],
    refused: true,
    wrapped: false,
  }
  engine.check.mockReturnValueOnce({ ...said, error: null, refused: false, wrapped: true }).mockReturnValueOnce(refused)
  await start()
  expect(await send({ id: 1, kind: 'check', files: fragment, main: 'nginx.conf', nginx: '1.24' })).toEqual([
    { id: 1, answer: { ...refused, ...noTree } },
  ])
  expect(engine.check.mock.calls).toEqual([
    [fragment, 'nginx.conf', '1.24'],
    [{ ...fragment, 'nginx.conf': 'server {}\nevents {}\n' }, 'nginx.conf', '1.24'],
  ])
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
