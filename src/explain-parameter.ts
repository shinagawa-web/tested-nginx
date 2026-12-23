import type { Directive, Files, Message, NginxDirective } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { headsAt, valueOf } from './explain-advice'
import { HOST } from './explain-names'
import { isSame } from './explain-silent'
import { distance } from './explain-variable'
import { changed, CONTEXTS, headOf } from './look-past'
import { listenKey } from './match'

export type ParameterExplanation = { kind: 'invalid-parameter'; value: string; directive: string; line: number; file: string } & (
  | { cause: 'ports' | 'http3' | 'split'; fixed: string[] }
  | { cause: 'spdy'; fixed: string[]; addHttp2: boolean }
  | { cause: 'no-http3' | 'udp' | 'host' | 'plus' | 'resolve' | 'placeholder' }
  | { cause: 'address'; wrong: 'variable' | 'host' | 'number' | 'prefix' | null; fixed: string[] }
  | { cause: 'similar'; suggestion: string }
)

type Found = { directive: Directive; within: Directive[] }
export type Fix = (written: string[]) => string[]
type Try = (fix: Fix) => string[] | null
type Cause<T = ParameterExplanation> = T extends unknown
  ? Omit<T, 'kind' | 'value' | 'directive' | 'line' | 'file'> & { value?: string }
  : never

const INVALID = /^invalid parameter "([\s\S]*)"$/
const BROKEN = /^a duplicate listen |of the "listen" directive$| is incompatible with /
const PLACEHOLDER = /(?<!\(\?P?)<[^<>]+>/
const ADDRESS = /^(?:\*|[\d.]+|\[[\da-f:.]+\])(?::\d+)?$|^unix:/i
const WITH_PORT = /^\d+$|:\d+$/
const SPACED = /\b(weight|max_conns|max_fails|fail_timeout)(?: = ?|= )(?=\S)/g
const WILDCARD = /^(\d+(?:\.\d+){0,2})((?:\.\*)+)$/
const IPV4 = /^\d+(?:\.(?:\d+|\*)){1,3}(?:\/\d+)?$/
const TLS = new Set(['ssl', 'http2', 'quic'])
const KNOWN: Record<string, string[]> = {
  listen: `default_server ssl http2 quic proxy_protocol reuseport deferred bind backlog= rcvbuf= sndbuf= setfib= fastopen=
    accept_filter= ipv6only= so_keepalive=`.split(/\s+/),
  server: ['weight=', 'max_conns=', 'max_fails=', 'fail_timeout=', 'backup', 'down'],
  rewrite: ['last', 'break', 'redirect', 'permanent'],
}

export const lineOf = (words: string[]): string => `${words.join(' ')};`
const withoutComma = (word: string): string => word.replace(/,$/, '')
const without = (written: string[], names: string[]): string[] => written.filter((word) => !names.includes(valueOf(word)))
const replaced = (written: string[], from: string, to: string): string[] => written.map((word) => (valueOf(word) === from ? to : word))
const isHost = (word: string): boolean => HOST.test(word) && word.includes('.') && !/^\[|^[\d.*]+$/.test(word)

export const holdersOf = (tree: Directive[], isIt: (directive: Directive) => boolean, within: Directive[] = []): Found[] =>
  tree.flatMap((directive) => [
    ...(isIt(directive) ? [{ directive, within }] : []),
    ...(directive.block && CONTEXTS.has(directive.name) ? holdersOf(directive.block, isIt, [...within, directive]) : []),
  ])

export const withFixed = (files: Files, file: string, heads: ReturnType<typeof headsAt>, fix: Fix): Files => ({
  ...files,
  [file]: changed(files[file], (text) =>
    heads.reduceRight((left, { words: [{ start }], written }) => {
      const { end } = headOf(text, start)
      return left.slice(0, start) + fix(written).join(' ') + left.slice(end + 1)
    }, text),
  ),
})

const isExplained = ({ directive: { name }, within }: Found): boolean => {
  const parent = { listen: 'server', server: 'upstream' }[name]
  return parent ? within.at(-1)?.name === parent : ['allow', 'deny', 'rewrite'].includes(name)
}

const eachAddress: Fix = (written) => {
  const [name, ...args] = written.map(withoutComma)
  const isAddress = (word: string, i: number) => i === 0 || ADDRESS.test(valueOf(word))
  const isPort80 = (word: string) => listenKey(valueOf(word)).endsWith(':80')
  const addresses = args.filter(isAddress)
  const options = args.filter((word, i) => !isAddress(word, i))
  const hasOther = addresses.some((word) => !isPort80(word) && !/^unix:/i.test(valueOf(word)))
  return addresses.map((address) => {
    const isPlain = hasOther && isPort80(address)
    const isIpv6 = valueOf(address).startsWith('[')
    const own = options.map(valueOf).map((option) => !(isPlain && TLS.has(option)) && (isIpv6 || !option.startsWith('ipv6only=')))
    return lineOf([name, address, ...options.filter((_, i) => own[i])])
  })
}

const inHttpListen = (
  value: string,
  { directive: { args }, within }: Found,
  attempt: Try,
  knows: (name: string) => boolean,
): Cause | null => {
  const word = withoutComma(value)
  if (ADDRESS.test(word) && WITH_PORT.test(word)) {
    const first = withoutComma(args[0])
    const fixed = ADDRESS.test(first) || WITH_PORT.test(first) ? attempt(eachAddress) : null
    return fixed && { cause: 'ports', fixed }
  }
  if (value === 'spdy') {
    const hasOwn = args.includes('http2')
    const toDirective = knows('http2')
    const fixed = attempt((written) => [lineOf(toDirective || hasOwn ? without(written, ['spdy']) : replaced(written, 'spdy', 'http2'))])
    const around = within.flatMap(({ block }) => block ?? [])
    const hasHttp2 = around.some((d) => d.name === 'http2' || (d.name === 'listen' && d.args.includes('http2')))
    return fixed && { cause: 'spdy', fixed, addHttp2: toDirective && !hasHttp2 }
  }
  if (value === 'quic' || (value === 'http3' && !knows('http3'))) return { cause: 'no-http3' }
  if (value === 'http3') {
    const quic: Fix = (written) => [lineOf(without(replaced(written, 'http3', 'quic'), ['ssl', 'http2']))]
    const both: Fix = (written) => [lineOf(without(written, ['http3'])), ...quic(written)]
    const fixed = (args.includes('ssl') ? attempt(both) : null) ?? attempt(quic)
    return fixed && { cause: 'http3', fixed }
  }
  if (value === 'udp') return { cause: 'udp' }
  return isHost(word) ? { cause: 'host', value: word } : null
}

const inUpstream = (value: string, attempt: Try): Cause | null => {
  if (value.startsWith('slow_start=')) return { cause: 'plus' }
  if (value === 'resolve') return { cause: 'resolve' }
  const join: Fix = (written) => [lineOf(written).replace(SPACED, '$1=')]
  const name = value.replace(/=$/, '')
  const fixed = KNOWN.server.includes(`${name}=`) ? attempt(join) : null
  return fixed && { cause: 'split', value: name, fixed }
}

const ofAddress = (value: string, attempt: Try): Cause => {
  const [address, prefix] = value.split('/')
  const parts = address.split('.')
  const isIpv4 = IPV4.test(value)
  const isName = isHost(value) && !parts.some((part) => /^(?:\d+|x+)$/i.test(part))
  const wrong = value.includes('$')
    ? 'variable'
    : isName
      ? 'host'
      : isIpv4 && parts.some((part) => Number(part) > 255)
        ? 'number'
        : isIpv4 && Number(prefix) > 32
          ? 'prefix'
          : null
  const numbers = WILDCARD.exec(value)?.[1].split('.')
  const range = numbers && parts.length <= 4 && `${[...numbers, '0', '0', '0'].slice(0, 4).join('.')}/${numbers.length * 8}`
  const fixed = range ? attempt((written) => [lineOf(replaced(written, value, range))]) : null
  return { cause: 'address', wrong, fixed: fixed ?? [] }
}

const similarTo = (value: string, known: string[], attempt: Try): Cause | null => {
  const [name] = value.split('=')
  const rest = value.slice(name.length)
  const near = known.filter((k) => k.endsWith('=') === (rest !== '') && [1, 2].includes(distance(name, k.replace('=', ''))))
  if (name.length < 3 || near.length !== 1) return null
  const suggestion = near[0].replace('=', '') + rest
  return attempt((written) => [lineOf(replaced(written, value, suggestion))]) && { cause: 'similar', suggestion }
}

export const explainParameter = (
  files: Files,
  error: Message,
  check: (files: Files) => Message | null,
  directives: () => NginxDirective[],
  tree: () => Directive[] | null,
): ParameterExplanation | null => {
  const { file, line, message } = error
  const value = INVALID.exec(message)?.[1]
  if (!value || file === null || line === null) return null
  const holders = holdersOf(tree() ?? [], (d) => samePlace(d.at, error) && d.args.includes(value))
  const found = holders.find(isExplained) ?? holders[0]
  if (!found) return null
  const { name, args } = found.directive
  const explained = (cause: Cause): ParameterExplanation => ({ kind: 'invalid-parameter', value, directive: name, line, file, ...cause })
  const placeholder = PLACEHOLDER.exec(args.join(' '))?.[0]
  if (placeholder) return explained({ cause: 'placeholder', value: placeholder })
  if (!isExplained(found)) return null

  const heads = headsAt(files, error, name, (own) => own.includes(value))
  const attempt: Try = (fix) => {
    if (heads.length === 0) return null
    const [{ written, read }] = heads
    const left = check(withFixed(files, file, heads, fix))
    const fixed = fix(written).map(read)
    if (!left) return fixed
    const other = INVALID.exec(left.message)?.[1]
    const isNew = other !== undefined && !args.includes(other) && fixed.some((text) => text.includes(other))
    return isSame(left, error) || isNew || (samePlace(left, error) && BROKEN.test(left.message)) ? null : fixed
  }
  const knows = (directive: string) => directives().some((d) => d.name === directive)
  const inHttp = name === 'listen' && found.within[0].name === 'http'
  const cause =
    name === 'allow' || name === 'deny'
      ? ofAddress(value, attempt)
      : ((inHttp ? inHttpListen(value, found, attempt, knows) : name === 'server' ? inUpstream(value, attempt) : null) ??
        similarTo(value, KNOWN[name], attempt))
  return cause && explained(cause)
}
