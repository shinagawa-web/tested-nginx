import versions from '../data/versions.json'

export type Lang = 'en' | 'ja'
export type Kind = 'start' | 'tls' | 'resp'
export type RespResult = { status: number; body?: string }
export type Result = string | RespResult
export type Condition =
  | { type: 'param'; directive: string; parameter: string }
  | { type: 'var'; prefix: string }
  | { type: 'absent'; directive: string; with: string }
  | { type: 'protocolRedefined' }
  | { type: 'any' }
export type RequestCondition = { type: 'tls'; protocol: string } | { type: 'dupHeader' } | { type: 'ctlUri' }
export type Fix =
  | { none: true }
  | { diff: string; checked: { from: string; to: string }; result: Result }
export type Side = { result: Result; output: string; from: string; to: string }
type ChangeFile = {
  id: string
  since: string
  verified: boolean
  test: { kind: Kind; file: string }
  condition: Condition
  request?: RequestCondition
  fix?: { none: true } | { diff: string }
  changes?: { version: string; type: string; text: string }
  summary?: { en: string; ja: string }
}
export type Change = Omit<ChangeFile, 'fix'> & {
  run: { config: string; request: string }
  before: Side
  after: Side
  fix?: Fix
}
type CaseRun = {
  result?: string
  output?: string
  status?: number
  body?: string
  raw?: string
}
type ResultFile = Record<string, { tag: string; missing?: boolean; cases?: Record<string, CaseRun> }>

export const V: string[] = versions

const changeFiles = import.meta.glob<ChangeFile>('/data/changes/*.json', { eager: true, import: 'default' })
const resultFiles = import.meta.glob<ResultFile>('/data/results/*.json', { eager: true, import: 'default' })
const testFiles = import.meta.glob<string>('/tests/*.toml', { eager: true, query: '?raw', import: 'default' })

const minor = (v: string) => v.split('.').slice(0, 2).join('.')

const tomlString = (src: string, key: string) => {
  const multi = src.match(new RegExp(`^${key}\\s*=\\s*"""\\n?([\\s\\S]*?)"""`, 'm'))
  if (multi) return multi[1]
  const basic = src.match(new RegExp(`^${key}\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")`, 'm'))
  return basic ? (JSON.parse(basic[1]) as string) : undefined
}

const tomlCase = (src: string, name: string) => {
  const parts = src.split(/^\[cases\.(\w+)\]\s*$/m)
  const i = parts.indexOf(name, 1)
  return i > 0 ? parts[i + 1] : undefined
}

const resultOf = (kind: Kind, r: CaseRun): Result => {
  if (kind !== 'resp') return r.result as string
  if (r.status == null) return r.result as string
  return r.status >= 200 && r.status < 300 && r.body != null ? { status: r.status, body: r.body } : { status: r.status }
}

const tlsOutput = (r: CaseRun) => {
  const lines = (r.output ?? '').split('\n')
  const keep =
    r.result === 'ok'
      ? lines.filter((l) => l.startsWith('Protocol') || l.includes('Cipher is'))
      : lines.filter((l) => l.includes('SSL alert number')).map((l) => l.replace(/^[0-9A-Fa-f]+:(?=error:)/, ''))
  return keep.map((l) => l.trim()).join('\n')
}

const outputOf = (kind: Kind, r: CaseRun) =>
  kind === 'resp' && r.raw != null ? r.raw.replace(/\r\n/g, '\n') : kind === 'tls' ? tlsOutput(r) : (r.output ?? '')

const same = (a: Result, b: Result) => JSON.stringify(a) === JSON.stringify(b)

const fail = (id: string, msg: string): never => {
  throw new Error(`data/results/${id}.json: ${msg}`)
}

const build = (c: ChangeFile): Change => {
  const res = resultFiles[`/data/results/${c.id}.json`] ?? fail(c.id, 'no results for a verified change')
  const src = testFiles[`/${c.test.file}`] ?? fail(c.id, `test file ${c.test.file} not found`)
  const kind = c.test.kind
  const runs = V.map((v) => {
    const e = res[v]
    const r = e?.cases?.test ?? fail(c.id, `no test result for ${v}`)
    return { v, tag: e.tag, r, result: resultOf(kind, r), fix: e.cases?.fix }
  })
  const cut = runs.findIndex((x, i) => i > 0 && !same(x.result, runs[i - 1].result))
  if (cut < 0) fail(c.id, 'the result is the same on every version')
  const back = runs.findIndex((x, i) => i > cut && !same(x.result, runs[i - 1].result))
  if (back > 0) fail(c.id, `the result changes more than once (at ${runs[cut].v} and ${runs[back].v})`)
  if (runs[cut].v !== minor(c.since))
    fail(c.id, `the result changes in ${runs[cut].v} (${runs[cut].tag}), but since is ${c.since} (minor ${minor(c.since)})`)
  const b = runs[cut - 1]
  const a = runs[cut]
  const before: Side = { result: b.result, output: outputOf(kind, b.r), from: V[0], to: b.v }
  const after: Side = { result: a.result, output: outputOf(kind, a.r), from: a.v, to: V[V.length - 1] }
  let fix: Fix | undefined
  if (c.fix && 'diff' in c.fix) {
    const checked = runs.slice(cut)
    const fr = checked.map((x) => (x.fix ? resultOf(kind, x.fix) : fail(c.id, `no fix result for ${x.v}`)))
    if (fr.some((x) => !same(x, fr[0]))) fail(c.id, 'the fix gives different results on the new versions')
    fix = { diff: c.fix.diff, checked: { from: after.from, to: after.to }, result: fr[0] }
  } else if (c.fix) fix = c.fix
  const config = (tomlString(tomlCase(src, 'test') ?? '', 'config') ?? '').replace(/^\n/, '').replace(/\n+$/, '')
  const request =
    kind === 'resp'
      ? (tomlString(src, 'request') ?? '')
      : kind === 'tls'
        ? `openssl s_client -${tomlString(src, 'protocol')} -cipher DEFAULT:@SECLEVEL=0 -connect a:443 -servername a`
        : 'nginx -t'
  return { ...c, run: { config, request }, before, after, fix }
}

export const changes: Change[] = Object.values(changeFiles)
  .filter((c) => c.verified)
  .map(build)
  .sort((a, b) => b.since.localeCompare(a.since, undefined, { numeric: true }))

export const findChange = (id: string) => changes.find((c) => c.id === id)
