import { parse } from 'smol-toml'
import versions from '../data/versions.json'

export type Lang = 'en' | 'ja'
export type Kind = 'start' | 'tls' | 'resp'
export type RespResult = { status: number; reason?: string; body?: string; header?: string[] }
export type ObservedResult = { observed: string; present: boolean; log?: true }
// What happened on the connection, when the test counts answers or watches a connection instead of reading one response.
export type ConnResult =
  | { type: 'closed' } // nginx closed the connection without an answer
  | { type: 'closedAfter'; answered: number } // nginx answered this many commands, then closed the connection
  // sent is the names of the mail commands sent together in one write, in order (NOOP, NOOP, LOGOUT).
  | { type: 'answered'; count: number; sent: string[] } // nginx answered this many of the commands sent together and kept the connection
  | { type: 'imapTag'; tag: number; sent: string[] } // the tag number of the last tagged IMAP answer to the commands sent together (a03 OK → 3)
  | { type: 'responses'; count: number } // the number of responses on one connection (observe = "responses")
  | { type: 'backendClose'; how: string } // how the backend connection was left after the response (observe = "backend-close")
export type Result = string | RespResult | ObservedResult | ConnResult
export type Only =
  | 'http2'
  | 'httpPass'
  | 'outsideStream'
  | 'plainHttp2'
  | 'plainHttp2ProxyProtocol'
  | 'smallProxyProtocolBuffer'
  | 'sslProtocolsDiffer'
  | 'verifiesClients'
export type Condition = { only?: Only } & (
  | { type: 'param'; directive: string; parameter: string; block?: string }
  | { type: 'var'; prefix: string; except?: readonly string[]; orDirective?: string }
  | { type: 'var'; name: string; beforeBody?: true }
  | { type: 'absent'; directive: string; with: string; sslOn?: true }
  | { type: 'tlsServer' }
  | { type: 'unset'; directive: string; unless?: readonly Setting[] }
  | { type: 'protocolRedefined' }
  | { type: 'predicateLocation'; nested: boolean }
  | { type: 'uses'; directive: string; module?: 'http'; unless?: readonly Setting[] }
  | { type: 'uses'; directives: string[] }
  | { type: 'errorPageToBackend'; code: string }
  | { type: 'usesWith'; directive: string; args: string }
  | { type: 'usesVar'; directive: string }
  | { type: 'fileLacks'; directive: string; content: string }
  | { type: 'fileHas'; directive: string; content: string }
  | { type: 'proxyPassUri' }
  | { type: 'includeWildcard'; directive: string }
  | { type: 'longParamName'; directive: string }
  | { type: 'inBlock'; directive: string; block: string }
  | { type: 'ipv6Brackets'; directive: string }
  | { type: 'usesWithout'; directives: readonly string[]; without: string; unless?: readonly Setting[] }
  | { type: 'streamNoHandler' }
  | { type: 'longLocation' }
  | { type: 'rewriteCaptures' }
  | { type: 'rewriteEscapes' }
  | { type: 'sharesSum100' }
  | { type: 'mapRegex' }
  | { type: 'missingDir'; directive: string }
  | { type: 'together'; all: Part[]; inherited?: { at: string } }
  | { type: 'http2' }
  | { type: 'mailProtocol'; protocol: 'imap' | 'smtp' }
  | { type: 'any' }
)
export type Setting = { directive: string; args: string }
export type Part =
  | { type: 'uses'; directive: string; module?: undefined; unless?: undefined }
  | { type: 'usesWith'; directive: string; args: string }
  | { type: 'proxyPassUri' }
export type RequestCondition =
  | { type: 'tls'; protocol: string }
  | { type: 'header'; name: string }
  | { type: 'dupHeader' }
  | { type: 'ctlUri' }
  | { type: 'chunkedExtensions' }
  | { type: 'chunkedBareLf' }
  | { type: 'noColonHeader' }
  | { type: 'lengthAndChunked' }
  | { type: 'http10Chunked' }
  | { type: 'spaceHeaderName' }
  | { type: 'spaceHost' }
  | { type: 'manySmallRanges' }
  | { type: 'gzipRange' }
  | { type: 'manyProxyTlvs' }
  | { type: 'hostAt' }
  | { type: 'absoluteUriQueryNoPath' }
  | { type: 'namelessCookie' }
  | { type: 'commaCookie' }
  | { type: 'putSpace' }
  | { type: 'copyOutsideAlias' }
  | { type: 'copySameResource' }
  | { type: 'connectAuthority' }
  | { type: 'connectPath' }
  | { type: 'h2BadPreface' }
  | { type: 'h2ColonName' }
  | { type: 'h2SpaceName' }
  | { type: 'h2Connection' }
  | { type: 'h2PseudoAfterHeader' }
  | { type: 'h2GoawayStream1' }
  | { type: 'h2Get' }
  | { type: 'h2HostEqualAuthority' }
  | { type: 'noProxyHeader' }
  | { type: 'resumeOtherName' }
  | { type: 'resumeOtherNameTls13' }
  | { type: 'tls12OtherServer' }
  | { type: 'imapQuotedAfterLiteral' }
  | { type: 'imapPipelining' }
  | { type: 'imapLiteralNoSpace' }
  | { type: 'imapCramMd5' }
  | { type: 'http10AbsoluteNoHost' }
  | { type: 'smtpInvalidSplitCommand' }
  | { type: 'bodyPending' }
  | { type: 'slashRedirectSpace' }
  | { type: 'keepalive100' }
  | { type: 'longUri' }
  | { type: 'longArg' }
  | { type: 'alpnUnknown' }
  | { type: 'h2BodyNoLength' }
  | { type: 'h2PingsOnly' }
  | { type: 'headRequest' }
  | { type: 'smtpPipelinedOverBuffer' }
export type BackendCondition =
  | { type: 'twoLengths' }
  | { type: 'dupHeader' }
  | { type: 'accelExpires' }
  | { type: 'accelRedirect' }
  | { type: 'upgradeHeader' }
  | { type: 'hugeMaxAge' }
  | { type: 'chunkedBareLf' }
  | { type: 'readsBody' }
  | { type: 'xmlExternalEntity' }
  | { type: 'extraData' }
  | { type: 'contentRange' }
  | { type: 'status500' }
  | { type: 'expiresCacheControl' }
  | { type: 'authWait' }
  | { type: 'statusEmptyReason' }
  | { type: 'shortBody' }
export type Fix = { none: true } | { diff: string }
export type Side = {
  result: Result
  output: string
  shown: string
  from: string
  to: string
  shownAt?: string
  then?: string
  log?: string[]
}
export type Exchange = {
  config: string
  request?: string
  backend?: string
  client?: string
  repeat?: number
  blocks?: RequestBlock[]
  last?: number
  observe?: 'backend-request' | 'error-log' | 'responses' | 'backend-close'
  then?: string
}
export type Note = { en: string; ja: string }
export type RequestBlock = { lines: { text: string; note?: Note }[]; times: number }
type H2Frame = { type: string; stream: number }
type MailLine = string | { send: string; then: string }
type RequestParts = string | (string | { text: string; times: number })[]
type ChangeFile = {
  id: string
  since: string
  verified: boolean
  test: { kind: Kind; file: string }
  condition: Condition
  request?: RequestCondition
  backend?: BackendCondition
  fix?: { none: true } | { diff: string }
  changes?: { version: string; type: string; text: string }
  commit?: string
  commitTitle?: string
  release?: string
  summary?: { en: string; ja: string }
  title?: { en: string; ja: string }
  condition_text?: { en: string; ja: string }
  docs?: { name: string; url: string }[]
  panel_note?: { en: string; ja: string }
  request_notes?: Record<string, Note>
}
export type Change = Omit<ChangeFile, 'fix'> & {
  before: Side
  after: Side
  exchange: Exchange
  fix?: Fix
  steps: string[]
  temporary?: true
}
type CaseRun = {
  result?: string
  exit?: number
  output?: string
  status?: number
  body?: string
  raw?: string
  status_line?: string
  backend_request?: string
  backend_close?: string | null
  error_log?: string[]
  frames?: string[]
  answers?: string[]
  closed_after?: boolean
  closed?: boolean
  then?: { raw?: string }
}
type TestFile = {
  kind: Kind
  shown?: string
  request?: RequestParts
  lines?: MailLine[]
  backend?: string
  backend_protocol?: 'fastcgi' | 'http-keepalive'
  header?: string
  observe?: 'backend-request' | 'error-log' | 'responses' | 'backend-close'
  observe_header?: string
  observe_log?: string
  repeat?: number
  last_response?: boolean
  then?: string
  protocol?: string
  resume_from?: string
  first_request?: string
  servername?: string
  h2_headers?: [string, string][]
  h2_frames?: H2Frame[]
  h2_body?: string
  h2_pings?: { count: number; every: number }
  alpn?: string
  files?: Record<string, string>
  cases: Record<
    string,
    {
      config: string
      files?: Record<string, string>
      request?: RequestParts
      lines?: MailLine[]
      backend?: string
      repeat?: number
      protocol?: string
      servername?: string
      h2_headers?: [string, string][]
      h2_frames?: H2Frame[]
      h2_body?: string
      alpn?: string
    }
  >
}
type ResultFile = Record<string, { tag: string; ran: string; missing?: boolean; cases?: Record<string, CaseRun> }>

export const V: string[] = versions

const changeFiles = import.meta.glob<ChangeFile>('/data/changes/*.json', { eager: true, import: 'default' })
const resultFiles = import.meta.glob<ResultFile>('/data/results/*.json', { eager: true, import: 'default' })
const testFiles = import.meta.glob<string>('/tests/*.toml', { eager: true, query: '?raw', import: 'default' })

export const minor = (v: string) => v.split('.').slice(0, 2).join('.')

const byVersion = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

const runEntries = Object.values(resultFiles).flatMap((f) => Object.entries(f))

export const patchOf: Record<string, string> = Object.fromEntries(
  V.map((m) => {
    const tags = runEntries.filter(([k, e]) => k === m && !e.missing).map(([, e]) => e.tag)
    const tag = tags.sort(byVersion).pop()
    if (!tag) throw new Error(`data/results: no run recorded for ${m}`)
    return [m, tag]
  }),
)

export const updated: string =
  Object.entries(resultFiles)
    .flatMap(([path, f]) =>
      Object.entries(f).map(([m, e]) => {
        if (typeof e.ran !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(e.ran))
          throw new Error(`${path.slice(1)}: ${m} needs ran, the run date as YYYY-MM-DD`)
        return e.ran
      }),
    )
    .sort()
    .pop() ??
  (() => {
    throw new Error('data/results: no run recorded')
  })()

const headerLines = (r: CaseRun, name: string) =>
  (r.raw ?? '')
    .split('\r\n\r\n')[0]
    .split('\r\n')
    .slice(1)
    .filter((l) => l.toLowerCase().startsWith(`${name.toLowerCase()}:`))

const observedOf = (r: CaseRun, name: string): ObservedResult => {
  if (r.backend_request == null) throw new Error(`no backend request recorded`)
  return { observed: name, present: headerLines({ raw: r.backend_request }, name).length > 0 }
}

const logOf = (r: CaseRun, pattern: string): ObservedResult => {
  if (r.error_log == null) throw new Error(`no error log recorded`)
  const line = r.error_log.find((l) => l.includes(pattern))
  return { observed: pattern, present: line != null, log: true }
}

const statusLines = (r: CaseRun) => (r.raw ?? '').match(/HTTP\/1\.[01] \d{3} [^\r\n]*/g) ?? []

const closerOf = (r: CaseRun): ConnResult => {
  if (r.backend_close == null) throw new Error(`no backend close recorded`)
  return { type: 'backendClose', how: r.backend_close }
}

// The answers to mail commands sent together in one write. An IMAP answer carries the tag of the command it answers.
const answeredOf = (r: CaseRun, answers: string[], sent: string[]): ConnResult => {
  const tag = (r.result ?? '').match(/^a(\d+) /)
  return tag ? { type: 'imapTag', tag: Number(tag[1]), sent } : { type: 'answered', count: answers.length - 1, sent }
}

// The names of the mail commands sent together: the lines with several commands in them, split into commands.
// An IMAP command starts with its tag (a01 NOOP), which is not part of the name.
const sentTogether = (lines: MailLine[]) =>
  lines
    .flatMap((l) => (typeof l === 'string' && l.includes('\r\n') ? l.split('\r\n') : []))
    .map((l) => l.replace(/^a\d+ /, '').split(' ')[0])

const resultOf = (
  kind: Kind,
  r: CaseRun,
  header?: string,
  observe?: string,
  log?: string,
  count?: boolean,
  closer?: boolean,
  sent: string[] = [],
): Result => {
  if (closer) return closerOf(r)
  if (count) return { type: 'responses', count: statusLines(r).length }
  if (log) return logOf(r, log)
  if (observe) return observedOf(r, observe)
  if (kind !== 'resp' && r.status == null) return r.result as string
  if (r.frames?.length) return r.frames.filter((f) => !f.startsWith('HTTP/2 DATA')).pop() ?? r.frames[r.frames.length - 1]
  if (r.closed) return { type: 'closed' }
  if (r.answers && r.closed_after) return { type: 'closedAfter', answered: r.answers.length - 1 }
  if (r.answers && sent.length) return answeredOf(r, r.answers, sent)
  if (r.status == null) return r.result as string
  const line = r.status_line ?? (r.raw ?? '').split('\r\n')[0]
  const reason = line.split(' ').slice(2).join(' ').trim()
  const res: RespResult =
    r.status >= 200 && r.status < 300 && r.body != null ? { status: r.status, reason, body: r.body } : { status: r.status, reason }
  return header ? { ...res, header: headerLines(r, header) } : res
}

const tlsOutput = (r: CaseRun) => {
  if (r.status != null) {
    const out = (r.output ?? '').trim()
    return r.status >= 200 && r.status < 300 && r.body != null ? `${out}\n\n${r.body.replace(/\n+$/, '')}` : out
  }
  const lines = (r.output ?? '').split('\n')
  const keep =
    r.result === 'ok'
      ? lines.filter((l) => l.startsWith('Protocol') || l.includes('Cipher is'))
      : lines.filter((l) => l.includes('SSL alert number')).map((l) => l.replace(/^[0-9A-Fa-f]+:(?=error:)/, ''))
  return keep.map((l) => l.trim()).join('\n')
}

const outputOf = (kind: Kind, r: CaseRun) =>
  kind === 'resp' && r.raw != null ? r.raw.replace(/\r\n/g, '\n') : kind === 'tls' ? tlsOutput(r) : (r.output ?? '')

const shownOf = (kind: Kind, r: CaseRun, result: Result) => {
  if (typeof result === 'object' && 'observed' in result && result.log) {
    const line = r.status_line ?? (r.raw ?? '').split('\r\n')[0]
    return r.body != null && r.status != null && r.status >= 200 && r.status < 300 ? `${line}\n\n${r.body}` : line
  }
  if (typeof result === 'object' && 'observed' in result) return (r.backend_request ?? '').replace(/\r\n/g, '\n')
  if (typeof result === 'object' && 'type' in result && result.type === 'backendClose')
    return (r.backend_request ?? '').replace(/\r\n/g, '\n')
  if (kind === 'tls') return tlsOutput(r)
  if (kind !== 'resp') return ''
  if (typeof result === 'object' && 'type' in result && result.type === 'responses') return statusLines(r).join('\n')
  if (r.frames?.length) return r.frames.join('\n')
  if (r.answers) return r.answers.join('\n')
  const line = r.status_line ?? (r.raw ?? '').split('\r\n')[0]
  const res = typeof result === 'object' && 'status' in result ? result : undefined
  const head = [line, ...(res?.header ?? [])].join('\n')
  return res?.body != null ? `${head}\n\n${res.body}` : head
}

const thenOf = (r: CaseRun) => {
  if (r.then == null) return undefined
  const lines = (r.then.raw ?? '').split('\r\n\r\n')[0].split('\r\n')
  return [lines[0], ...lines.slice(1).filter((l) => /^content-length:/i.test(l))].join('\n')
}

const indent = (l: string) => l.length - l.trimStart().length

const excerptOf = (config: string, shown: string) => {
  const c = config.split('\n')
  const s = shown.replace(/^\n+|\s+$/g, '').split('\n')
  for (let i = 0; i < c.length; i++) {
    const d = indent(c[i]) - indent(s[0])
    if (d < 0 || c[i].slice(d) !== s[0] || c[i].slice(0, d).trim() !== '') continue
    let j = i
    const ok = s.slice(1).every((l) => {
      const want = l.trim() === '' ? '' : ' '.repeat(d) + l
      j = c.findIndex((x, k) => k > j && x.trimEnd() === want)
      return j >= 0
    })
    if (ok) return true
  }
  return false
}

const exchangeOf = (file: string, t: TestFile): Exchange => {
  const bad = (msg: string): never => {
    throw new Error(`${file}: ${msg}`)
  }
  const tc = t.cases.test ?? bad('no test case')
  const shown = t.shown ?? bad('no shown snippet')
  if (!excerptOf(tc.config, shown)) bad('the shown lines are not found in order in the config of the test case')
  const config = shown.replace(/^\n+|\s+$/g, '')
  if (t.kind === 'resp' && (tc.lines ?? t.lines))
    return {
      config,
      client: (tc.lines ?? t.lines ?? []).map((l) => (typeof l === 'string' ? l : `${l.send}<pause 0.1 s>${l.then}`)).join('\n'),
    }
  if (t.kind === 'resp') {
    const h2 = tc.h2_headers ?? t.h2_headers
    const extra = (tc.h2_frames ?? t.h2_frames ?? []).map((f) => `HTTP/2 ${f.type} stream ${f.stream}`)
    const h2b = tc.h2_body ?? t.h2_body
    const parts = tc.request ?? t.request
    const pings = t.h2_pings
    if (pings) {
      const blocks: RequestBlock[] = [
        { lines: [{ text: 'HTTP/2 SETTINGS' }], times: 1 },
        { lines: [{ text: 'HTTP/2 PING' }, { text: `<pause ${pings.every} s>` }], times: pings.count },
      ]
      return { config, request: blocks.map((b) => b.lines.map((l) => l.text).join('\n')).join('\n'), blocks }
    }
    const rq =
      (typeof parts === 'object' ? parts.map((p) => binary(typeof p === 'string' ? p : p.text)).join('') : parts && binary(parts)) ??
      (h2
        ? [
            'HTTP/2 SETTINGS',
            ...extra,
            'HTTP/2 HEADERS',
            ...h2.map(([n, v]) => `  ${n}: ${v}`),
            ...(h2b != null ? ['HTTP/2 DATA', `  ${h2b}`] : []),
          ].join('\n')
        : bad('no request'))
    const blocks =
      typeof parts === 'object' && parts.some((p) => typeof p !== 'string')
        ? parts.map((p, i): RequestBlock => {
            const text = binary(typeof p === 'string' ? p : p.text).replace(/\r\n/g, '\n')
            const times = typeof p === 'string' ? 1 : p.times
            if (times > 1 && !text.endsWith('\n')) bad('a repeated request segment must end with a line break')
            const body = i === parts.length - 1 && times === 1 ? text.replace(/\n+$/, '') : text.replace(/\n$/, '')
            return { lines: body.split('\n').map((l) => ({ text: l })), times }
          })
        : undefined
    const be = tc.backend ?? t.backend
    const n = tc.repeat ?? t.repeat ?? 1
    const crlf = (x: string) => x.replace(/\r\n/g, '\n').replace(/\n+$/, '')
    if (
      t.observe &&
      t.observe !== 'backend-request' &&
      t.observe !== 'error-log' &&
      t.observe !== 'responses' &&
      t.observe !== 'backend-close'
    )
      bad(`unknown observe ${String(t.observe)}`)
    if (t.observe === 'backend-request' && !t.observe_header) bad('observe needs observe_header')
    if (t.observe === 'error-log' && !t.observe_log) bad('observe = "error-log" needs observe_log')
    if (t.observe === 'error-log')
      return {
        config,
        request: crlf(rq),
        ...(be != null ? { backend: crlf(be) } : {}),
        observe: t.observe,
        ...(n > 1 ? { repeat: n } : {}),
      }
    if (t.observe === 'backend-close' && t.backend_protocol !== 'http-keepalive')
      bad('observe = "backend-close" needs backend_protocol = "http-keepalive"')
    if (t.observe === 'responses' || t.observe === 'backend-close')
      return { config, request: crlf(rq), ...(be != null ? { backend: crlf(be) } : {}), observe: t.observe }
    if (t.observe) return { config, request: crlf(rq), observe: t.observe, ...(n > 1 ? { repeat: n } : {}) }
    return {
      config,
      request: crlf(rq),
      ...(blocks ? { blocks } : {}),
      ...(be != null ? { backend: crlf(be) } : {}),
      ...(n > 1 ? { repeat: n } : {}),
      ...(t.last_response && typeof parts === 'object'
        ? { last: parts.reduce((s, p) => s + (typeof p === 'string' ? 1 : p.times), 0) }
        : {}),
      // oxlint-disable-next-line unicorn/no-thenable -- then is a string (the request sent after this one), never a function, so await would not treat it as a promise
      ...(t.then != null ? { then: crlf(t.then) } : {}),
    }
  }
  if (t.kind === 'tls') {
    const p = tc.protocol ?? t.protocol ?? bad('no protocol')
    if (t.resume_from) {
      const rq = (typeof t.request === 'string' ? t.request : bad('no request')).replace(/\r\n/g, '\\r\\n')
      const fq = t.first_request?.replace(/\r\n/g, '\\r\\n')
      return {
        config,
        client: [
          fq != null
            ? `printf '${fq}' | openssl s_client -${p} -connect 127.0.0.1:443 -servername ${t.resume_from} -sess_out sess.pem -ign_eof`
            : `openssl s_client -${p} -connect 127.0.0.1:443 -servername ${t.resume_from} -sess_out sess.pem < /dev/null`,
          `printf '${rq}' | openssl s_client -${p} -connect 127.0.0.1:443 -servername ${t.servername ?? bad('no servername')} -sess_in sess.pem -ign_eof`,
        ].join('\n'),
      }
    }
    return {
      config,
      client: `openssl s_client -${p} -cipher DEFAULT:@SECLEVEL=0 -connect 127.0.0.1:443 -servername ${tc.servername ?? t.servername ?? 'a'}${(tc.alpn ?? t.alpn) ? ` -alpn ${tc.alpn ?? t.alpn}` : ''}`,
    }
  }
  return { config }
}

const same = (a: Result, b: Result) => JSON.stringify(a) === JSON.stringify(b)

const testId = (c: ChangeFile) => c.test.file.replace(/^tests\//, '').replace(/\.toml$/, '')

const fail = (id: string, msg: string): never => {
  throw new Error(`data/results/${id}.json: ${msg}`)
}

export type ChangeKind = 'added' | 'changed' | 'removed'

export const kindOf = (c: { test: { kind: Kind }; before: Side; after: Side; temporary?: true }): ChangeKind => {
  const b = c.before.result
  const a = c.after.result
  if (c.test.kind === 'start' && b === 'emerg' && a !== 'emerg') return c.temporary ? 'changed' : 'added'
  if (c.test.kind === 'start' && a === 'emerg' && b !== 'emerg') return c.temporary ? 'changed' : 'removed'
  return 'changed'
}

const checkUses = (c: ChangeFile) => {
  const k = c.condition as { type: string; directive?: unknown; directives?: unknown }
  if (k.type !== 'uses') return
  const at = `data/changes/${c.id}.json`
  if ('directive' in k && 'directives' in k) throw new Error(`${at}: a uses condition takes directive or directives, not both`)
  if (!('directives' in k)) {
    if (typeof k.directive !== 'string' || k.directive === '') throw new Error(`${at}: a uses condition needs directive or directives`)
    return
  }
  const ds = k.directives
  if (!Array.isArray(ds) || ds.length === 0 || ds.some((d) => typeof d !== 'string' || d === ''))
    throw new Error(`${at}: directives must be a non-empty list of directive names`)
  if (new Set(ds).size !== ds.length) throw new Error(`${at}: directives must not repeat a directive`)
}

const checkTogether = (c: ChangeFile) => {
  const k = c.condition as { type: string; all?: unknown }
  if (k.type !== 'together') return
  const at = `data/changes/${c.id}.json`
  const ps = k.all as { type?: unknown; directive?: unknown; directives?: unknown; args?: unknown }[]
  if (!Array.isArray(ps) || ps.length < 2) throw new Error(`${at}: a together condition needs all, a list of at least two parts`)
  const ok = (p: (typeof ps)[number]) =>
    p != null &&
    typeof p === 'object' &&
    (p.type === 'proxyPassUri' ||
      (p.type === 'uses' && typeof p.directive === 'string' && p.directive !== '' && !('directives' in p)) ||
      (p.type === 'usesWith' &&
        typeof p.directive === 'string' &&
        p.directive !== '' &&
        typeof p.args === 'string' &&
        p.args.trim() !== ''))
  if (!ps.every(ok)) throw new Error(`${at}: each part of together must be uses with one directive, usesWith or proxyPassUri`)
  if (new Set(ps.map((p) => JSON.stringify(p))).size !== ps.length) throw new Error(`${at}: together must not repeat a part`)
}

export const versionInTitle = /(?<!HTTP\/)\b\d+\.\d+(\.\d+)?\b/

const checkTitle = (c: ChangeFile) => {
  if (c.title == null) return
  const at = `data/changes/${c.id}.json`
  for (const L of ['en', 'ja'] as const) {
    const x = c.title[L]
    if (typeof x !== 'string' || x.trim() === '') throw new Error(`${at}: title needs both en and ja`)
    if (versionInTitle.test(x)) throw new Error(`${at}: title.${L} must not name a version, the page shows them`)
  }
}

const withNotes = (c: ChangeFile, x: Exchange): Exchange => {
  const notes = c.request_notes
  if (!notes) return x
  const at = `data/changes/${c.id}.json`
  if (!x.blocks) throw new Error(`${at}: request_notes needs a request with repeated segments`)
  const lines = x.blocks.flatMap((b) => b.lines.map((l) => l.text))
  for (const k of Object.keys(notes))
    if (!lines.includes(k)) throw new Error(`${at}: request_notes line ${JSON.stringify(k)} is not in the request`)
  return { ...x, blocks: x.blocks.map((b) => ({ ...b, lines: b.lines.map((l) => (notes[l.text] ? { ...l, note: notes[l.text] } : l)) })) }
}

const build = (c: ChangeFile, group: ChangeFile[]): Change => {
  const patch = /^\d+\.\d+\.\d+$/.test(c.since)
  checkUses(c)
  checkTogether(c)
  checkTitle(c)
  if (c.changes && !patch) throw new Error(`data/changes/${c.id}.json: since must be the patch version from the CHANGES entry`)
  if (!c.changes && !/^\d+\.\d+$/.test(c.since))
    throw new Error(`data/changes/${c.id}.json: without a CHANGES entry, since must be a minor version such as 1.23`)
  if (c.changes && c.commit) throw new Error(`data/changes/${c.id}.json: a change with a CHANGES entry must not have a commit`)
  if (c.commit && !/^[0-9a-f]{7,40}$/.test(c.commit)) throw new Error(`data/changes/${c.id}.json: commit must be a hash in nginx/nginx`)
  if (!c.commit !== !c.commitTitle) throw new Error(`data/changes/${c.id}.json: commit and commitTitle go together`)
  if (c.release != null && !c.commit) throw new Error(`data/changes/${c.id}.json: release goes only with commit`)
  if (c.release != null && !/^\d+\.\d+\.\d+$/.test(c.release))
    throw new Error(`data/changes/${c.id}.json: release must be the first nginx release with the commit, such as 1.23.4`)
  if (c.release != null && minor(c.release) !== c.since)
    throw new Error(`data/changes/${c.id}.json: release ${c.release} is not in since ${c.since}`)
  const tid = testId(c)
  const res = resultFiles[`/data/results/${tid}.json`] ?? fail(tid, 'no results for a verified change')
  const raw = testFiles[`/${c.test.file}`] ?? fail(c.id, `test file ${c.test.file} not found`)
  const tf = parse(raw) as unknown as TestFile
  const exchange = withNotes(c, exchangeOf(c.test.file, tf))
  const kind = c.test.kind
  const hd = tf.header
  const ob = tf.observe === 'backend-request' ? tf.observe_header : undefined
  const lg = tf.observe === 'error-log' ? tf.observe_log : undefined
  const ct = tf.observe === 'responses'
  const cl = tf.observe === 'backend-close'
  // Several mail commands in one line are sent together in one write, without waiting for the answers.
  const sent = sentTogether(tf.cases.test?.lines ?? tf.lines ?? [])
  const res1 = (v: string, r: CaseRun) => {
    try {
      return resultOf(kind, r, hd, ob, lg, ct, cl, sent)
    } catch (e) {
      return fail(tid, `${v}: ${(e as Error).message}`)
    }
  }
  const runs = V.map((v) => {
    const e = res[v]
    const r = e?.cases?.test ?? fail(tid, `no test result for ${v}`)
    return { v, tag: e.tag, r, result: res1(v, r), fix: e.cases?.fix }
  })
  const cuts = runs.flatMap((x, i) => (i > 0 && !same(x.result, runs[i - 1].result) ? [i] : []))
  if (!cuts.length) fail(tid, 'the result is the same on every version')
  const sinces = group.map((g) => minor(g.since))
  const dup = sinces.find((m, i) => sinces.indexOf(m) !== i)
  if (dup) fail(tid, `${group.map((g) => g.id).join(', ')} share this test but have the same since ${dup}`)
  const at = cuts.map((i) => runs[i].v)
  const loose = at.filter((v) => !sinces.includes(v))
  const stray = sinces.filter((m) => !at.includes(m))
  if (loose.length || stray.length)
    fail(tid, `the result changes in ${at.join(', ')}, but ${group.map((g) => `${g.id} has since ${g.since}`).join(', ')}`)
  const k = at.indexOf(minor(c.since))
  const cut = cuts[k]
  const end = cuts[k + 1] ?? runs.length
  const b = runs[cut - 1]
  const a = runs[cut]
  const side = (x: (typeof runs)[number], range: typeof runs, from: string, to: string): Side => {
    const shown = shownOf(kind, x.r, x.result)
    const then = thenOf(x.r)
    const varies = range.some((y) => shownOf(kind, y.r, y.result) !== shown || thenOf(y.r) !== then)
    return {
      result: x.result,
      output: outputOf(kind, x.r),
      shown,
      from,
      to,
      ...(varies ? { shownAt: x.v } : {}),
      // oxlint-disable-next-line unicorn/no-thenable -- then is a string (the request sent after this one), never a function, so await would not treat it as a promise
      ...(then != null ? { then } : {}),
      ...(lg ? { log: x.r.error_log ?? [] } : {}),
    }
  }
  const start = k > 0 ? cuts[k - 1] : 0
  const before = side(b, runs.slice(start, cut), runs[start].v, b.v)
  const after = side(a, runs.slice(cut, end), a.v, runs[end - 1].v)
  const starts = (xs: typeof runs) => xs.some((x) => x.result !== 'emerg')
  const temporary =
    kind === 'start' && (a.result === 'emerg' ? starts(runs.slice(end)) : starts(runs.slice(0, cut))) ? (true as const) : undefined
  if (c.summary && kindOf({ test: c.test, before, after, temporary }) === 'added')
    throw new Error(`data/changes/${c.id}.json: an added change must not have a summary (it only restates the title)`)
  let fix: Fix | undefined
  if (c.fix && 'diff' in c.fix) {
    const checked = runs.slice(cut, end)
    const fr = checked.map((x) => (x.fix ? res1(x.v, x.fix) : fail(c.id, `no fix result for ${x.v}`)))
    if (fr.some((x) => !same(x, fr[0]))) fail(c.id, 'the fix gives different results on the new versions')
    fix = { diff: c.fix.diff }
  } else if (c.fix) fix = c.fix
  const steps = group
    .filter((g) => g.id !== c.id)
    .sort((x, y) => byVersion(x.since, y.since))
    .map((g) => g.id)
  return { ...c, before, after, exchange, fix, steps, ...(temporary ? { temporary } : {}) }
}

const checkSlugs = (files: Record<string, ChangeFile>) => {
  const seen = new Map<string, string>()
  for (const [path, c] of Object.entries(files)) {
    if (path !== `/data/changes/${c.id}.json`) throw new Error(`${path}: id ${c.id} must match the file name`)
    if (c.id === 'changes') throw new Error(`${path}: the slug changes is taken by the change list`)
    if (/^\d+(\.\d+)*-to-\d+(\.\d+)*$/.test(c.id)) throw new Error(`${path}: the slug ${c.id} looks like a version pair`)
    if (/^\d+\.\d+/.test(c.id)) throw new Error(`${path}: the slug ${c.id} must not carry a version`)
    const prev = seen.get(c.id)
    if (prev) throw new Error(`${path}: the slug ${c.id} is already used by ${prev}`)
    seen.set(c.id, path)
  }
  return Object.values(files)
}

const verified = checkSlugs(changeFiles).filter((c) => c.verified)

export const changes: Change[] = verified
  .map((c) =>
    build(
      c,
      verified.filter((g) => testId(g) === testId(c)),
    ),
  )
  .sort((a, b) => (b.release ?? b.since).localeCompare(a.release ?? a.since, undefined, { numeric: true }))

export const findChange = (id: string) => changes.find((c) => c.id === id)

/** What real nginx -t said for a case of a start test at one minor: data/results, as runner/run.py wrote it. */
export type StartRun = { tag: string; result: string; exit?: number; output: string }
export type StartCase = {
  /** The test's id, and its case's name. */
  test: string
  case: string
  /** The case's config, and the other files the test or the case names, as the runner writes them (no leading newlines). */
  config: string
  files: Record<string, string>
  /** By minor, for the minors with a result of the case. */
  runs: Record<string, StartRun>
}

const noLeadingNewlines = (s: string) => s.replace(/^\n+/, '')

/**
 * Every case of every test of kind start, by test id and then in the order of the test's cases: for the samples
 * page of the dev server (app/dev/config-check.tsx). The files are the case's own, or else the test's, as
 * runner/run.py takes them; the certificates the runner makes are not among them.
 */
export const startCases = (): StartCase[] =>
  Object.entries(testFiles)
    .map(([path, raw]) => ({ id: path.replace(/^\/tests\//, '').replace(/\.toml$/, ''), t: parse(raw) as unknown as TestFile }))
    .filter(({ t }) => t.kind === 'start')
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .flatMap(({ id, t }) =>
      Object.entries(t.cases).map(([name, c]) => ({
        test: id,
        case: name,
        config: noLeadingNewlines(c.config),
        files: Object.fromEntries(Object.entries(c.files ?? t.files ?? {}).map(([f, text]) => [f, noLeadingNewlines(text)])),
        runs: Object.fromEntries(
          Object.entries(resultFiles[`/data/results/${id}.json`] ?? {}).flatMap(([m, e]) => {
            const r = e.cases?.[name]
            return !e.missing && r?.result != null ? [[m, { tag: e.tag, result: r.result, exit: r.exit, output: r.output ?? '' }]] : []
          }),
        ),
      })),
    )

function binary(s: string) {
  const end = s.search(/[^\t\r\n\x20-\x7e][\t\r\n\x20-\x7e]*$/) + 1
  if (end === 0) return s
  const shown = s
    .slice(0, end)
    .replace(/[^\x20-\x7e]/g, (c) => (c === '\r' ? '\\r' : c === '\n' ? '\\n' : `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`))
  return `${shown}\r\n${s.slice(end)}`
}
