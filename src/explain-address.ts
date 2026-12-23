import type { CheckAnswer, Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { lineAt } from './explain'
import { headsAt, readOf } from './explain-advice'
import { type Fix, holdersOf, lineOf, withFixed } from './explain-parameter'
import { isWrittenWrong } from './explain-undefined'
import { distance } from './explain-variable'
import { changed, directivesIn, headOf, statementsOf } from './look-past'

export type AddressExplanation = { kind: 'address'; value: string; directive: string; line: number; file: string } & (
  | { cause: 'no-scheme' | 'no-port' | 'socket' | 'upstream-port'; fixed: string }
  | { cause: 'no-upstream'; add: string; fixed: string; similar: string | null }
  | { cause: 'scheme-not-taken'; scheme: string; path: boolean; fixed: string }
  | { cause: 'path-not-taken'; path: boolean; fixed: string }
  | { cause: 'bad-port'; port: string; fixed: string | null }
  | { cause: 'variable' }
  | { cause: 'empty-upstream'; add: string }
)

type Cause<T = AddressExplanation> = T extends unknown
  ? Omit<T, 'kind' | 'value' | 'directive' | 'line' | 'file'> & { value?: string }
  : never
type Change = (value: string) => string
type Try = (change: Change) => string | null
type Pass = { name: string; value: string; isInHttp: boolean; upstreams: string[] }

const NO_SCHEME = 'invalid URL prefix'
const EMPTY = 'no servers are inside upstream'
const WRONG = /^(no port|invalid host|invalid port) in upstream "([\s\S]*)"$/
const WITH_PORT = /^upstream "([\s\S]+)" may not have port (\d+)$/
const SCHEME = /^[a-z][a-z\d+.-]*:\/\//i
const HTTP = /^(https?)(?::\/*|\/\/)/i
const ADDRESS = /^(?:[\d.]+|\[.*\]|localhost|.+\.[a-z]{2,})$/i
const PORT = /^(?:\[[^\]]*\]|[^:]*):([^/]*)/
const PORTS: Record<string, number> = {
  fastcgi_pass: 9000,
  uwsgi_pass: 9000,
  scgi_pass: 9000,
  memcached_pass: 11211,
  grpc_pass: 50051,
}

const withoutScheme: Change = (value) => value.replace(SCHEME, '')
const withoutPort: Change = (value) => value.replace(/^((?:[a-z][a-z\d+.-]*:\/\/)?[^:/]+):\d+/i, '$1')
const pathOf = (address: string): string => (address.startsWith('unix:') ? '' : (/\/.*$/s.exec(address)?.[0] ?? ''))
const withoutPath: Change = (address) => address.slice(0, address.length - pathOf(address).length)
const hostOf: Change = (value) => withoutScheme(value).split(/[:/]/)[0].toLowerCase()

const withHttp: Change = (value) => {
  const bare = value.replace(/[<>]/g, '')
  const http = HTTP.exec(bare)
  if (http) return `${http[1].toLowerCase()}://${bare.slice(http[0].length)}`
  const scheme = SCHEME.exec(bare)?.[0].slice(0, -3).toLowerCase() ?? ''
  return `${scheme !== 'ws' && scheme.endsWith('s') ? 'https' : 'http'}://${withoutScheme(bare)}`
}

const schemeTaken =
  ({ name, upstreams }: Pass): Change =>
  (value) => {
    const isTls = /^https:/i.test(value) && (name === 'grpc_pass' || name === 'server')
    const address = withoutPath(withoutScheme(value))
    const start = isTls && name === 'grpc_pass' ? 'grpcs://' : ''
    if (name !== 'server' && upstreams.includes(hostOf(address))) return start + withoutPort(address)
    const port = isTls ? 443 : PORTS[name]
    return start + address + (port && !/^unix:|:\d+$/.test(address) ? `:${port}` : '')
  }

const noPort = (address: string, { name, value, upstreams }: Pass, attempt: Try): Cause | null => {
  const port = PORTS[name]
  if (!port) return null
  if (ADDRESS.test(address)) {
    const fixed = attempt((own) => `${own}:${port}`)
    return fixed === null ? null : { cause: 'no-port', fixed }
  }
  const to = (host: string) => attempt(() => (SCHEME.exec(value)?.[0] ?? '') + host)
  const near = upstreams.filter((u) => distance(address.toLowerCase(), u) <= Math.min(2, address.length - 2))
  const similar = near.length === 1 && to(near[0]) ? near[0] : null
  const local = `127.0.0.1:${port}`
  const fixed = to(local)
  return fixed === null ? null : { cause: 'no-upstream', value: address, add: `upstream ${address} { server ${local}; }`, fixed, similar }
}

const invalidHost = (pass: Pass, attempt: Try): Cause | null => {
  const { name, value, isInHttp } = pass
  const scheme = SCHEME.exec(value)?.[0]
  const path = name === 'server' && isInHttp && pathOf(withoutScheme(value)).length > 1
  if (scheme) {
    const fixed = attempt(schemeTaken(pass))
    return fixed === null ? null : { cause: 'scheme-not-taken', scheme, path, fixed }
  }
  if (value.startsWith('/')) {
    const fixed = attempt((own) => `unix:${own}`)
    return fixed === null ? null : { cause: 'socket', fixed }
  }
  const fixed = name === 'server' && pathOf(value) !== '' ? attempt(withoutPath) : null
  return fixed === null ? null : { cause: 'path-not-taken', path, fixed }
}

const emptyUpstream = (files: Files, error: Message, check: (files: Files) => Message | null): AddressExplanation | null => {
  const { file, line } = error
  if (file === null || !Object.hasOwn(files, file)) return null
  const [text, read] = readOf(files[file])
  const all = statementsOf(text)
  const add = 'server 127.0.0.1:8080;'
  for (const { name, start, end, inside, line: from } of all) {
    if (name !== 'upstream' || inside === null || lineAt(text, end - 1) !== line) continue
    if (all.some((s) => s.name === 'server' && s.start > start && s.end < end)) continue
    const next = changed(files[file], (given) => `${given.slice(0, inside)} ${add}${given.slice(inside)}`)
    const left = check({ ...files, [file]: next })
    const [, word] = headOf(text, start).words
    if (!word || (left?.message === EMPTY && samePlace(left, error))) return null
    return {
      kind: 'address',
      cause: 'empty-upstream',
      value: read(text.slice(word.start, word.end)),
      directive: name,
      line: from,
      file,
      add,
    }
  }
  return null
}

export const explainAddress = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  check: (files: Files) => Message | null,
  tree: () => Directive[] | null,
): AddressExplanation | null => {
  if (!error || error.file === null || error.line === null) return null
  const { file, line, message } = error
  const isMisspelled = (name: string) => isWrittenWrong(directivesIn(tree() ?? []), notes, name)
  if (message === EMPTY) return isMisspelled('server') ? null : emptyUpstream(files, error, check)
  const wrong = WRONG.exec(message)
  const ported = WITH_PORT.exec(message)
  if (message !== NO_SCHEME && !wrong && !ported) return null

  const isWrong = ([value = '']: string[]): boolean => {
    if (wrong) return withoutScheme(value) === wrong[2] || value === wrong[2]
    if (ported) return withoutPath(withoutScheme(value)) === `${ported[1]}:${ported[2]}`
    return !/^https?:\/\//.test(value) && !value.includes('$')
  }
  const isAsked = (name: string) => (message === NO_SCHEME ? name === 'proxy_pass' : name === 'server' || name.endsWith('_pass'))
  const [found] = holdersOf(tree() ?? [], (d) => samePlace(d.at, error) && isAsked(d.name) && isWrong(d.args)).filter(
    ({ directive, within }) => directive.name !== 'server' || within.at(-1)?.name === 'upstream',
  )
  if (!found) return null
  const { name, args } = found.directive
  const [value] = args
  if (!/[\p{L}\p{N}]/u.test(value)) return null
  const [top] = found.within
  const upstreams = (top?.block ?? []).filter((d) => d.name === 'upstream').map((d) => d.args[0].toLowerCase())
  const pass: Pass = { name, value, isInHttp: top?.name === 'http', upstreams }

  const heads = headsAt(files, error, name, isWrong)
  const attemptLine = (fix: Fix): string | null => {
    if (heads.length === 0) return null
    const [{ written, read }] = heads
    const [fixed] = fix(written).map(read)
    const left = check(withFixed(files, file, heads, fix))
    if (!left || !samePlace(left, error)) return fixed
    const quoted = /upstream "([^"]*)"/.exec(left.message)?.[1]
    return left.message === message || (quoted !== undefined && fixed.includes(quoted)) ? null : fixed
  }
  const attempt: Try = (change) =>
    attemptLine(([own, word, ...rest]) => [lineOf([own, word.replace(/^(["']?)([\s\S]*)\1$/, (_, q, v) => q + change(v) + q), ...rest])])

  const badPort = (address: string): Cause | null => {
    if (address.includes('://') || address.replace(/^\[.*\]/, '').split(':').length > 3) return null
    const port = PORT.exec(address)?.[1] ?? ''
    const isSplit = port === '' && /^\d+$/.test(args[1] ?? '')
    const fixed = isSplit ? attemptLine(([own, host, number, ...rest]) => [lineOf([own, host + number, ...rest])]) : null
    return { cause: 'bad-port', port, fixed, ...(port === '' && { value: withoutPath(address) }) }
  }
  const only = (cause: 'no-scheme' | 'upstream-port', fixed: string | null): Cause | null =>
    fixed === null ? null : { cause, value: ported?.[1] ?? value, fixed }

  const causeOf = (): Cause | null => {
    if (ported) return only('upstream-port', attempt(withoutPort))
    if (!wrong)
      return only(
        'no-scheme',
        attempt((own) => {
          const url = withHttp(own)
          return upstreams.includes(hostOf(url)) ? withoutPort(url) : url
        }),
      )
    if (name === 'server' && value.includes('$')) return { cause: 'variable' }
    if (wrong[1] === 'no port') return isMisspelled('upstream') ? null : noPort(wrong[2], pass, attempt)
    return wrong[1] === 'invalid host' ? invalidHost(pass, attempt) : badPort(wrong[2])
  }
  const cause = causeOf()
  return cause && { kind: 'address', value, directive: name, line, file, ...cause }
}
