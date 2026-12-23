import type { CheckAnswer, Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { noteOf, samePlace } from './check-view'
import type { At } from './explain'
import { headsAt, readOf } from './explain-advice'
import { atOf } from './explain-by-text'
import { distance } from './explain-variable'
import { changed, directivesIn, statementsOf } from './look-past'

type What = 'log-format' | 'log-level' | 'cache-zone' | 'limit-req' | 'limit-conn'

export type UndefinedExplanation = {
  kind: 'undefined-name'
  what: What
  name: string
  directive: string
  define: string
  at: At
  later: At | null
  similar: string | null
  included: boolean
  alone: boolean
}

const LOG_FORMAT = /^unknown log format "([\w.-]+)"$/
const CACHE = /^"(\w+_cache)" zone "([\w.-]+)" is unknown$/
const ZONE = /^zero size shared memory zone "([\w.-]+)"$/
const LEVELS = new Set(['debug', 'info', 'notice', 'warn', 'error', 'crit', 'alert', 'emerg'])
const CACHES = ['proxy_cache', 'fastcgi_cache', 'uwsgi_cache', 'scgi_cache']
const CACHE_PATH = '/var/cache/nginx'
const LOG_LINE =
  '$remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent "$http_referer" "$http_user_agent" "$http_x_forwarded_for"'

const DEFINED_BY = new Map([
  ['access_log', 'log_format'],
  ['limit_req', 'limit_req_zone'],
  ['limit_conn', 'limit_conn_zone'],
  ...CACHES.map((name) => [name, `${name}_path`] as const),
])
const DEFINES = new Set(DEFINED_BY.values())

const usedBy = ({ name, args }: Directive): string | undefined => {
  if (name === 'access_log') return args[1]
  return name === 'limit_req' ? args.find((arg) => arg.startsWith('zone='))?.slice(5) : args[0]
}

const definedBy = ({ name, args }: Directive): string | undefined =>
  name === 'log_format' ? args[0] : args.map((arg) => /^(?:keys_)?zone=([^:]+)/.exec(arg)?.[1]).find(Boolean)

const sought = ({ message }: Message): { name: string; directives: string[] } | null => {
  const format = LOG_FORMAT.exec(message)
  if (format) return { name: format[1], directives: ['access_log'] }
  const cache = CACHE.exec(message)
  if (cache) return { name: cache[2], directives: [cache[1]] }
  const zone = ZONE.exec(message)
  return zone && { name: zone[1], directives: ['limit_req', 'limit_conn', ...CACHES] }
}

const lineFor = (define: string, name: string, all: Directive[]): string => {
  if (define === 'log_format') return `log_format ${name} '${LOG_LINE}';`
  if (define === 'limit_req_zone') return `limit_req_zone $binary_remote_addr zone=${name}:10m rate=10r/s;`
  if (define === 'limit_conn_zone') return `limit_conn_zone $binary_remote_addr zone=${name}:10m;`
  const isTaken = all.some((d) => d.name.endsWith('_cache_path') && d.args[0]?.replace(/\/+$/, '') === CACHE_PATH)
  return `${define} ${CACHE_PATH}${isTaken ? `-${name}` : ''} keys_zone=${name}:10m;`
}

const whatOf = (directive: string, name: string): What => {
  if (directive === 'access_log') return LEVELS.has(name) ? 'log-level' : 'log-format'
  return directive === 'limit_req' ? 'limit-req' : directive === 'limit_conn' ? 'limit-conn' : 'cache-zone'
}

export const isWrittenWrong = (all: Directive[], notes: Message[], define: string): boolean =>
  all.some((d) => d.args.includes(define)) || notes.map(noteOf).some((n) => n.kind === 'misspelled' && n.suggestion === define)

const withLine = (files: Files, { at: { file, line } }: Directive, added: string): Files | null => {
  if (file === null || !Object.hasOwn(files, file)) return null
  const inside = statementsOf(readOf(files[file])[0]).find((s) => s.name === 'http' && s.line === line)?.inside
  if (!inside) return null
  return { ...files, [file]: changed(files[file], (text) => `${text.slice(0, inside)} ${added}${text.slice(inside)}`) }
}

const renamed = (files: Files, uses: Directive[], from: string, to: string): Files => {
  const next = { ...files }
  for (const file of new Set(uses.map((d) => d.at.file))) {
    if (file === null || !Object.hasOwn(files, file)) continue
    const ends = uses
      .filter((d) => d.at.file === file)
      .flatMap((d) => headsAt(files, d.at, d.name, (args) => JSON.stringify(args) === JSON.stringify(d.args)))
      .map(({ words, written }) => {
        const i = written.findLastIndex((word, n) => n > 0 && new RegExp(`^["']?(?:zone=)?["']?${from}["']?$`).test(word))
        return i < 0 ? -1 : words[i].start + written[i].lastIndexOf(from)
      })
    const starts = [...new Set(ends)].filter((start) => start >= 0).toSorted((a, b) => b - a)
    next[file] = changed(files[file], (text) =>
      starts.reduce((left, start) => left.slice(0, start) + to + left.slice(start + from.length), text),
    )
  }
  return next
}

const similarTo = (name: string, known: string[], works: (to: string) => boolean): string | null => {
  const others = [...new Set(known)].filter((k) => k !== name)
  const sameName = others.filter((k) => k.toLowerCase() === name.toLowerCase())
  const near = sameName.length > 0 ? sameName : name.length < 3 ? [] : others.filter((k) => distance(name, k) <= 2)
  return near.length === 1 && works(near[0]) ? near[0] : null
}

export const explainUndefined = (
  files: Files,
  main: string,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  check: (files: Files) => Message | null,
  tree: () => Directive[] | null,
): UndefinedExplanation | null => {
  const wanted = error && sought(error)
  if (!wanted) return null
  const { name, directives } = wanted
  const http = (tree() ?? []).find((d) => d.name === 'http')
  if (!http) return null
  const all = directivesIn(http.block ?? [])
  const uses = all.filter((d) => directives.includes(d.name) && usedBy(d) === name)
  const isLog = directives[0] === 'access_log'
  const use = uses.find((d) => !isLog || samePlace(d.at, error))
  const by = use && DEFINED_BY.get(use.name)
  if (!use || !by || isWrittenWrong(all, notes, by)) return null

  const definitions = all.filter((d) => (isLog ? d.name === by : DEFINES.has(d.name) && d.name !== 'log_format'))
  const defined = definitions.find((d) => definedBy(d)?.toLowerCase() === name.toLowerCase())
  if (!isLog && definitions.some((d) => definedBy(d) === name)) return null
  const later = isLog && defined ? atOf(defined, main) : null

  const define = lineFor(by, name, all)
  const added = withLine(files, http, define)
  if (!added || check(added)?.message === error.message) return null

  const what = later ? 'log-format' : whatOf(use.name, name)
  const known = definitions.filter((d) => d.name === by).flatMap((d) => definedBy(d) ?? [])
  const works = (to: string) => {
    const left = check(renamed(files, uses, name, to))
    return left?.message !== error.message && (!left || sought(left)?.name !== to)
  }
  const at = atOf(use, main)
  return {
    kind: 'undefined-name',
    what,
    name,
    directive: use.name,
    define,
    at,
    later,
    similar: later || what === 'log-level' ? null : similarTo(name, isLog ? [...known, 'combined'] : known, works),
    included: isLog && use.at.file !== http.at.file && defined?.at.file !== use.at.file,
    alone: isLog && use.args.length === 2,
  }
}
