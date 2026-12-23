import type { Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { headsAt, readOf, valueOf } from './explain-advice'
import { type Fix, lineOf, withFixed } from './explain-parameter'
import { distance } from './explain-variable'
import { headOf, statementsOf } from './look-past'

export type ChoiceExplanation = {
  kind: 'choice'
  directive: string
  line: number
  file: string
  choices: string[]
  of: 'value' | 'level' | 'some'
  fixed: string | null
}

type Heads = ReturnType<typeof headsAt>
type Choices = { all: string[]; shown?: string[]; of?: ChoiceExplanation['of'] }

const INVALID = /^invalid (?:value|log level|method) "([\s\S]*?)"(?: in "[^"]+" directive, it must be ("on" or "off"))?$/
const SWITCH: Choices = { all: ['on', 'off'] }

const words = (text: string): string[] => text.split(/\s+/)
const TLS: Choices = { all: ['TLSv1', 'TLSv1.1', 'TLSv1.2', 'TLSv1.3'], shown: ['TLSv1.2', 'TLSv1.3'] }
const OF_PROXY: Choices = {
  all: words(`error timeout invalid_header http_500 http_502 http_503 http_504 http_403 http_404 http_429 non_idempotent off`),
}
const OF_FASTCGI: Choices = { all: OF_PROXY.all.filter((value) => value !== 'http_502' && value !== 'http_504') }
const OF_LIMIT: Choices = { all: words('info notice warn error') }

export const CHOICES = new Map<string, Choices>([
  ...['ssl_protocols', 'proxy_ssl_protocols', 'grpc_ssl_protocols', 'uwsgi_ssl_protocols'].map((name) => [name, TLS] as const),
  ...['proxy_next_upstream', 'grpc_next_upstream'].map((name) => [name, OF_PROXY] as const),
  ...['fastcgi_next_upstream', 'uwsgi_next_upstream', 'scgi_next_upstream'].map((name) => [name, OF_FASTCGI] as const),
  ...['limit_req_log_level', 'limit_conn_log_level'].map((name) => [name, OF_LIMIT] as const),
  ['error_log', { all: words('debug info notice warn error crit alert emerg'), of: 'level' }],
  ['satisfy', { all: ['all', 'any'] }],
  ['ssl_verify_client', { all: words('on off optional optional_no_ca') }],
  [
    'limit_except',
    {
      all: words('GET HEAD POST PUT DELETE MKCOL COPY MOVE OPTIONS PROPFIND PROPPATCH LOCK UNLOCK PATCH'),
      shown: ['GET', 'POST'],
      of: 'some',
    },
  ],
])

const digitsOf = (word: string): string => word.replace(/\D/g, '')
const lettersOf = (word: string): string => word.replace(/[v_.]/g, '').split('').toSorted().join('')

const isNear = (a: string, b: string): boolean => {
  if (digitsOf(a) !== digitsOf(b)) return false
  const [short, long] = a.length < b.length ? [a, b] : [b, a]
  const isCut = long.startsWith(short) && /^[a-z]*$/.test(long.slice(short.length)) && (short.length >= 3 || short === 'on')
  return isCut || lettersOf(a) === lettersOf(b) || distance(a, b) <= (a.length >= 8 ? 2 : 1)
}

const nearest = (word: string, all: string[]): string | null => {
  const near = word.length < 3 ? [] : all.filter((choice) => isNear(word.toLowerCase(), choice.toLowerCase()))
  return near.length === 1 ? near[0] : null
}

export const headsOn = (files: Files, error: Message, isIt: (name: string, args: string[]) => boolean): Heads => {
  const { file, line } = error
  if (file === null || !Object.hasOwn(files, file)) return []
  const names = statementsOf(readOf(files[file])[0]).flatMap((s) => (s.line === line ? [s.name] : []))
  return [...new Set(names)].flatMap((name) => headsAt(files, error, name, (args) => isIt(name, args)))
}

export const takenLine = (files: Files, error: Message, [head]: Heads, check: (files: Files) => Message | null, fix: Fix) => {
  const left = check(withFixed(files, head.file, [head], fix))
  return left && samePlace(left, error) ? null : head.read(fix(head.written)[0])
}

export const explainChoice = (files: Files, error: Message, check: (files: Files) => Message | null): ChoiceExplanation | null => {
  const [, value, isSwitch] = INVALID.exec(error.message) ?? []
  if (value === undefined || error.line === null) return null
  const choicesOf = (name: string) => (isSwitch ? SWITCH : CHOICES.get(name))
  const heads = headsOn(files, error, (name, args) => choicesOf(name) !== undefined && args.includes(value))
  if (heads.length === 0) return null
  const [{ file, written, words: at, read }] = heads
  const [text] = readOf(files[file])
  const [directive] = written
  const { all, shown = all, of = 'value' } = choicesOf(directive) ?? SWITCH
  const isBlock = text[headOf(text, at[0].start).end] === '{'
  const from = of === 'level' ? 2 : 1
  const known = written
    .slice(from)
    .map((word) => (all.includes(valueOf(word)) ? valueOf(word) : nearest(read(valueOf(word)), of === 'some' ? all : shown)))
  const values = [...written.slice(0, from), ...new Set(known)].filter((word) => word !== null)
  const fixed = known.includes(null)
    ? null
    : takenLine(files, error, heads, check, () => [isBlock ? `${values.join(' ')} {` : lineOf(values)])
  if (isSwitch && fixed === null) return null
  return { kind: 'choice', directive, line: error.line, file, choices: shown, of, fixed }
}
