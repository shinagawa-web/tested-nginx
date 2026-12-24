import type { CheckAnswer, Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { prefixOf } from './explain-advice'
import { EVERY_URI, type HttpsExplanation, REDIRECT_FLAG } from './explain-https'
import { KNOWN_INCLUDES, UNREAD, withUnread, withWord } from './explain-resolver'
import { isSame, MAX_CHECKS } from './explain-silent'
import { named } from './explain-ssl'

export type HiddenExplanation = {
  kind: 'hidden'
  file: string
  line: number
  name: 'return' | 'rewrite'
  locations: { args: string; line: number }[]
  fixed: string | null
}

type Answer = Pick<CheckAnswer, 'error' | 'notes'> & { https?: HttpsExplanation[] }

export const OTHER_SITE = /^(?:https?:\/\/|\$scheme)/
const WRAPPED = /location \/ \{ .*; \}/
const SMALL = new Set(['return', 'deny', 'access_log', 'log_not_found'])

export const redirects = ([, url = '', flag = '']: string[]): boolean => REDIRECT_FLAG.test(flag) || OTHER_SITE.test(url)

const endsAll = ({ name, args }: Directive): boolean =>
  name === 'return' || (name === 'rewrite' && EVERY_URI.test(args[0] ?? '') && redirects(args))

const goesOn = ({ name, args, block }: Directive): boolean =>
  name === 'break' ||
  name === UNREAD ||
  (name === 'rewrite' && args.length > 2 && !redirects(args)) ||
  (name === 'if' && (block ?? []).some(goesOn))

const endOf = (server: Directive[]): Directive | null => {
  const first = server.find((d) => endsAll(d) || goesOn(d))
  return first && endsAll(first) ? first : null
}

const isSmall = ({ block }: Directive): boolean => (block ?? []).every(({ name }) => SMALL.has(name))

export const explainHidden = (
  files: Files,
  { error, notes, https = [] }: Answer,
  check: (files: Files) => Message | null,
  treeIn: (files: Files) => Directive[] | null,
): HiddenExplanation[] => {
  let checks = 0
  const fixOf = (directive: Directive, server: Directive[]): string | null => {
    if (server.some(({ name, args }) => name === UNREAD || (name === 'location' && prefixOf(args) === '/'))) return null
    const fix = withWord(
      files,
      directive,
      (text) => `location / { ${text} }`,
      (words, end) => ({ start: words[0].start, end }),
    )
    if (!fix || !WRAPPED.test(fix.fixed) || checks >= MAX_CHECKS) return null
    checks++
    const left = check(fix.next)
    return !left || isSame(left, error) ? fix.fixed : null
  }

  const order = Object.keys(files)
  const seen = new Set<string>()
  return named(treeIn(withUnread(files, notes, KNOWN_INCLUDES)), 'http')
    .flatMap(({ block }) => named(block, 'server'))
    .flatMap(({ block }) => {
      const server = block ?? []
      const directive = endOf(server)
      if (!directive) return []
      const { at, args } = directive
      const { file, line } = at
      const key = JSON.stringify([at, args])
      const isLoop = https.some((h) => h.cause === 'loop' && samePlace(h, at))
      if (file === null || line === null || isLoop || seen.has(key) || (error && samePlace(error, at))) return []
      const hidden = named(server, 'location').filter((d) => d.at.file === file && !d.args[0]?.startsWith('@'))
      if (hidden.every(isSmall)) return []
      seen.add(key)
      const locations = hidden.flatMap((d) => (d.at.line === null ? [] : [{ args: d.args.join(' '), line: d.at.line }]))
      const name = directive.name === 'return' ? ('return' as const) : ('rewrite' as const)
      return [{ kind: 'hidden' as const, file, line, name, locations, fix: () => fixOf(directive, server) }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
    .map(({ fix, ...one }) => ({ ...one, fixed: fix() }))
}
