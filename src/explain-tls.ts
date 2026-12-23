import type { CheckAnswer, Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { UNREAD, withUnread, withWord } from './explain-resolver'
import { isSame, MAX_CHECKS } from './explain-silent'
import { named } from './explain-ssl'
import { addresses, defaultServer, isTls } from './match'

export type TlsExplanation = {
  kind: 'tls'
  file: string
  line: number
  protocols: string
  fixed: string | null
}

const FIRST_MINOR_WITH_OWN_PROTOCOLS = 29
const HOLDS_NO_PROTOCOLS = /(?:^|\/)(?:mime\.types|(?:fastcgi|uwsgi|scgi|proxy)_params|fastcgi\.conf|koi-utf|koi-win|win-utf)$/
const HOLDS_PROTOCOLS = /(?:^|\/)options-ssl-nginx\.conf$/
const IN_USE = /^TLSv1\.[23]$/i
const FIXES = ['TLSv1.2 TLSv1.3', 'TLSv1.2']

const protocolsIn = (block: Directive[]): Directive[] => named(block, 'ssl_protocols')
const isUnread = (block: Directive[]): boolean => named(block, UNREAD).length > 0
const isOld = (block: Directive[]): boolean =>
  !protocolsIn(block).some(({ args }) => args.some((arg) => IN_USE.test(arg))) &&
  !named(block, UNREAD).some(({ args }) => HOLDS_PROTOCOLS.test(args[0] ?? ''))

const blocksInEffect = (http: Directive, hasOwn: boolean): Directive[][] => {
  const block = http.block ?? []
  const tls = addresses([http]).filter((a) => a.transport === 'tcp' && isTls(a))
  const known = new Set(tls.flatMap(({ listens }) => listens.map(({ place }) => place.own.block)))
  const used = tls
    .flatMap((a) => (hasOwn ? a.listens.map(({ place }) => place) : [defaultServer(a)]))
    .map(({ own }) => (protocolsIn(own.block).length > 0 || isUnread(own.block) ? own.block : block))
  const servers = named(block, 'server').map((server) => server.block ?? [])
  return [...used, ...[block, ...servers].filter((one) => !known.has(one) && isUnread(one))]
}

export const explainTls = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  nginx: string,
  check: (files: Files) => Message | null,
  treeIn: (files: Files) => Directive[] | null,
): TlsExplanation[] => {
  let checks = 0
  const fixOf = (directive: Directive): string | null => {
    for (const protocols of FIXES) {
      const fix = withWord(
        files,
        directive,
        (text) => (text.includes('\n') ? '' : protocols),
        (words) => ({ start: words[1].start, end: words[words.length - 1].end }),
      )
      if (!fix || !/ssl_protocols\s+TLSv1\.2/.test(fix.fixed) || checks >= MAX_CHECKS) return null
      checks++
      const left = check(fix.next)
      if (!left || isSame(left, error)) return fix.fixed
    }
    return null
  }

  const hasOwn = Number(nginx.split('.')[1]) >= FIRST_MINOR_WITH_OWN_PROTOCOLS
  const order = Object.keys(files)
  const seen = new Set<string>()
  return named(treeIn(withUnread(files, notes, HOLDS_NO_PROTOCOLS)), 'http')
    .flatMap((http) => blocksInEffect(http, hasOwn))
    .flatMap((block) => {
      const directive = protocolsIn(block).at(-1)
      if (!directive || !isOld(block)) return []
      const { at, args } = directive
      const { file, line } = at
      const key = JSON.stringify([at, args])
      if (file === null || line === null || seen.has(key) || (error && samePlace(error, at))) return []
      seen.add(key)
      const protocols = protocolsIn(block)
        .flatMap((d) => d.args)
        .join(' ')
      return [{ kind: 'tls' as const, file, line, protocols, fix: () => fixOf(directive) }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
    .map(({ fix, ...one }) => ({ ...one, fixed: fix() }))
}
