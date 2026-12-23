import type { CheckAnswer, Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { isUdp, keyOf } from './explain-listen'
import { KNOWN_INCLUDES, STARTS_AFTER_HOST, UNREAD, withUnread, withWord } from './explain-resolver'
import { isSame, MAX_CHECKS } from './explain-silent'
import { named } from './explain-ssl'

export type HttpsExplanation = {
  kind: 'https'
  cause: 'no-ssl' | 'ssl-on-80' | 'loop'
  file: string
  line: number
  listen: string | null
  hasCertificate: boolean
  fixed: string | null
}

type Server = { own: Directive[]; listens: Directive[]; setting: (name: string) => Directive | undefined }
type Found = Pick<HttpsExplanation, 'cause' | 'listen' | 'hasCertificate'> & { directive: Directive }

const FIRST_MINOR_WITHOUT_SSL_ON = 25
const HAS_NO_SINGLE_PORT = /^unix:|(?:^|:)\d+-\d+$/i
const REDIRECT_CODE = /^30[12378]$/
export const REDIRECT_FLAG = /^(?:permanent|redirect)$/
export const EVERY_URI = /^\^?\/?(?:(?:\.\*|\(\.\*\))\$?)?$/
const TARGET = /^https:\/\/(\$\w+|\$\{\w+\}|[^/:?#$]+)(?::(\d+))?(?=[/?#$]|$)/i
const PLAIN_WORDS = /\s+(["']?)(?:ssl|http2)\1(?=[\s;])/g
const NO_CERTIFICATE = /^no "ssl_certificate" is defined for the "listen \.\.\. ssl" directive$/

const isOn = (directive: Directive | undefined): boolean => directive?.args[0]?.toLowerCase() === 'on'
const isUnread = (block: Directive[]): boolean => named(block, UNREAD).length > 0
const keyIn = ({ args }: Directive): string => keyOf(args[0])
const textOf = ({ args }: Directive): string => `listen ${args[0]}`
const portOf = ({ args: [address = ''] }: Directive): string | null =>
  HAS_NO_SINGLE_PORT.test(address) ? null : (/:(\d+)$/.exec(keyOf(address))?.[1] ?? null)
const namesOf = ({ own }: Server): string[] => named(own, 'server_name').flatMap(({ args }) => args.map((name) => name.toLowerCase()))

const serversIn = (http: Directive[]): Server[] =>
  named(http, 'server').map(({ block }) => {
    const own = block ?? []
    return { own, listens: named(own, 'listen'), setting: (name) => named(own, name)[0] ?? named(http, name)[0] }
  })

const endsRequest = ({ name, args }: Directive): boolean =>
  /^(?:if|return|break)$/.test(name) || (name === 'rewrite' && (args.length > 2 || /^(?:https?:\/\/|\$scheme)/i.test(args[1] ?? '')))

const redirectOf = ({ name, args }: Directive): string | null => {
  if (name === 'return') return args.length === 1 || REDIRECT_CODE.test(args[0]) ? (args.at(-1) ?? null) : null
  const [pattern = '', url = '', flag = 'redirect'] = args
  return name === 'rewrite' && EVERY_URI.test(pattern) && REDIRECT_FLAG.test(flag) ? url : null
}

const loopsBack = (url: string, server: Server, secure: Directive[], servers: Server[]): boolean => {
  const [whole, target, port = '443'] = TARGET.exec(url) ?? []
  if (whole === undefined) return false
  const rest = url.slice(whole.length)
  if (rest.startsWith('$') && !STARTS_AFTER_HOST.test(rest) && !/^\$1(?!\d)/.test(rest)) return false
  const host = target.toLowerCase().replace(/[{}]/g, '')
  if (host === '$http_host') return !/:\d+$/.test(whole) && secure.length > 0
  if (!secure.some((listen) => portOf(listen) === port)) return false
  if (host === '$host') return true
  const names = namesOf(server)
  const name = host === '$server_name' ? names[0] : host
  if (!name || !/^[^$~*._][^$~*]*$/.test(name) || !names.includes(name)) return false
  return !servers.some((other) => other !== server && namesOf(other).includes(name) && other.listens.some((l) => portOf(l) === port))
}

const foundIn = (http: Directive[], knowsSslOn: boolean): Found[] => {
  const servers = serversIn(http)
  const keysOf = (isIt: (listen: Directive, server: Server) => boolean) =>
    new Set(servers.flatMap((server) => server.listens.filter((l) => !isUdp(l) && isIt(l, server)).map(keyIn)))
  const tls = keysOf(({ args }, { setting }) => args.includes('ssl') || isOn(setting('ssl')))
  const proxied = keysOf(({ args }) => args.includes('proxy_protocol'))

  return servers.flatMap((server) => {
    const { own, listens, setting } = server
    const tcp = listens.filter((l) => !isUdp(l))
    const hasCertificate = isUnread(own) || setting('ssl_certificate') !== undefined || isOn(setting('ssl_reject_handshake'))
    const isHidden = isUnread(http) && named(own, 'ssl_certificate').length === 0
    const mayBeOn = isUnread(own) && knowsSslOn
    const redirectsPlain = [...own, ...http].some(({ name, args }) => name === 'error_page' && args.slice(0, -1).includes('497'))
    const found = tcp.flatMap((directive): Found[] => {
      const [port, listen, key] = [portOf(directive), textOf(directive), keyIn(directive)]
      if (port === '443' && !tls.has(key) && !proxied.has(key) && !isHidden && !mayBeOn)
        return [{ cause: 'no-ssl', directive, listen, hasCertificate }]
      if (port === '80' && directive.args.includes('ssl') && hasCertificate && !redirectsPlain)
        return [{ cause: 'ssl-on-80', directive, listen, hasCertificate }]
      return []
    })
    const secure = tcp.filter((l) => tls.has(keyIn(l)))
    const directive = own.find(endsRequest)
    const url = directive ? redirectOf(directive) : null
    if (!directive || url === null || !loopsBack(url, server, secure, servers)) return found
    const plain = tcp.find((l) => !secure.includes(l) && !/^unix:/i.test(l.args[0] ?? ''))
    return [...found, { cause: 'loop', directive, listen: plain ? textOf(plain) : null, hasCertificate }]
  })
}

const edited = (files: Files, { cause, directive, listen }: Found): ReturnType<typeof withWord> => {
  if (cause === 'no-ssl')
    return withWord(
      files,
      directive,
      (word) => `${word} ssl`,
      (words) => words[words.length - 1],
    )
  if (cause === 'ssl-on-80')
    return withWord(
      files,
      directive,
      (options) => options.replace(PLAIN_WORDS, ''),
      (words, end) => ({ start: words[1].end, end }),
    )
  return listen === null
    ? withWord(
        files,
        directive,
        () => '',
        (words, end) => ({ start: words[0].start, end }),
      )
    : null
}

export const explainHttps = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  nginx: string,
  check: (files: Files) => Message | null,
  treeIn: (files: Files) => Directive[] | null,
): HttpsExplanation[] => {
  let checks = 0
  const fixOf = (found: Found): string | null => {
    const fix = edited(files, found)
    if (!fix || checks >= MAX_CHECKS) return null
    checks++
    const left = check(fix.next)
    const isExpected = !left || isSame(left, error) || (found.cause === 'no-ssl' && NO_CERTIFICATE.test(left.message))
    return isExpected ? fix.fixed : null
  }

  const knowsSslOn = Number(nginx.split('.')[1]) < FIRST_MINOR_WITHOUT_SSL_ON
  const order = Object.keys(files)
  const seen = new Set<string>()
  return (treeIn(withUnread(files, notes, KNOWN_INCLUDES)) ?? [])
    .filter(({ name }) => name === 'http')
    .flatMap(({ block }) => foundIn(block ?? [], knowsSslOn))
    .flatMap((found) => {
      const { cause, directive, listen, hasCertificate } = found
      const { at, args } = directive
      const { file, line } = at
      const key = JSON.stringify([cause, at, args])
      if (file === null || line === null || seen.has(key) || (error && samePlace(error, at))) return []
      seen.add(key)
      return [{ kind: 'https' as const, cause, file, line, listen, hasCertificate, fix: () => fixOf(found) }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
    .map(({ fix, ...one }) => ({ ...one, fixed: fix() }))
}
