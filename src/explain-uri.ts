import type { CheckAnswer, Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { isRegex } from './explain-advice'
import { OTHER_SITE, redirects } from './explain-hidden'
import { KNOWN_INCLUDES, UNREAD, withUnread, withWord } from './explain-resolver'
import { isSame, MAX_CHECKS } from './explain-silent'
import { named } from './explain-ssl'
import { CONTEXTS, directivesIn, headOf } from './look-past'

export type UriExplanation = {
  kind: 'uri'
  file: string
  line: number
  directive: string
  variable: string
  fixed: string | null
}

type Use = { directive: Directive; key: string; around: Directive[]; server: Directive[] }

const PATH = /\$(?:(?:document_)?uri(?!\w)|\{(?:document_)?uri\})/i
const PATH_AT_END = /\$(?:(?:document_)?uri(?!\w)|\{(?:document_)?uri\})(?:(?:\$is_args|\?)\$(?:args|query_string))?$/i
const REDIRECT_CODE = /^30[12378]$/
const TOKEN = /\\(?:x\{?[\da-f]*\}?|\d+|[\s\S])|\[\^?\]?(?:\\[\s\S]|\[:\^?\w+:\]|[^\]\\])*\]|\(\?[a-z^-]+|[\s\S]/gi
const TAKES_LINE_BREAK = /\n|\\(?:[nsvRWDHNXCPpco]|0|1\d|x(?![1-9a-fA-F][\da-fA-F]))|\[:(?:space|cntrl|\^)|^\[\^|^\(\?[a-zA-Z^]*[ms]/
const EXCLUDES_LINE_BREAK = /^\[\^[\s\S]*(?:\\[nsvWD]|\n)/
const PATH_CONDITION = /^\(\s*\$(?:document_)?uri\s+(=|~\*?)\s+([\s\S]*?)\s*\)$/i
const FILE_CONDITION = /^\(\s*-[fdex]\s/

const tokensOf = (regex: string): string[] => regex.match(TOKEN) ?? []

const isClosed = (regex: string): boolean => {
  const tokens = tokensOf(regex.replace(/^\(\?i\)/, ''))
  if (tokens[0] !== '^' || tokens.at(-1) !== '$') return false
  let depth = 0
  return tokens.every((token) => {
    if (token.startsWith('(')) depth++
    else if (token === ')') depth--
    return !(token === '|' && depth === 0) && (EXCLUDES_LINE_BREAK.test(token) || !TAKES_LINE_BREAK.test(token))
  })
}

const isSafeInside = (block: Directive): boolean => {
  const { name, args } = block
  const [first = '', second] = args
  if (name === 'location') return first.startsWith('=') || (isRegex(block) && isClosed(second ?? first.replace(/^~\*?/, '')))
  if (name !== 'if') return false
  const condition = args.join(' ')
  const [, sign, value] = PATH_CONDITION.exec(condition) ?? []
  return FILE_CONDITION.test(condition) || sign === '=' || (sign !== undefined && isClosed(value))
}

const targetOf = ({ name, args }: Directive): string | null => {
  const [first = '', second] = args
  if (name === 'rewrite') return second !== undefined && redirects(args) && !isClosed(first) ? second : null
  if (name !== 'return') return null
  if (second === undefined) return OTHER_SITE.test(first) ? first : null
  return REDIRECT_CODE.test(first) ? second : null
}

const usesIn = (block: Directive[], server: Directive[], around: Directive[]): Use[] =>
  block.flatMap((directive) => {
    const { name, at, args, block: inner } = directive
    if (inner) return CONTEXTS.has(name) ? usesIn(inner, server, [...around, directive]) : []
    return PATH.test(targetOf(directive) ?? '') ? [{ directive, key: JSON.stringify([at, args]), around, server }] : []
  })

const changesPath = ({ name, args }: Directive): boolean => name === UNREAD || (name === 'rewrite' && !redirects(args))

const withRequestUri = (url: string): string => url.replace(PATH_AT_END, () => '$request_uri')

const withCapture = (url: string): string => url.replace(PATH, () => '$1')

const captured = (regex: string): string => {
  const tokens = tokensOf(regex)
  const isFromStart = tokens[0] === '^'
  const isToEnd = tokens.at(-1) === '$'
  const inside = tokens.slice(isFromStart ? 1 : 0, isToEnd ? -1 : undefined).join('')
  const hasRest = isToEnd || /(?:^|[^\\])\.\*$/.test(inside)
  return `^(${isFromStart ? '' : '.*'}${inside}${hasRest ? '' : '.*'})$`
}

const isFixable = ({ name, args }: Directive): boolean => {
  if (args.some((arg) => arg.includes('\n'))) return false
  if (name === 'return') return !PATH.test(withRequestUri(args[args.length - 1]))
  const [regex, url] = args
  const hasGroup = tokensOf(regex).some((token) => token.startsWith('(') || token === '|')
  return !hasGroup && isClosed(captured(regex)) && url.split(PATH).length === 2 && !/\$\d/.test(url) && !/\$1\d/.test(withCapture(url))
}

const inQuotes = (word: string, edit: (value: string) => string): string =>
  word.replace(/^(["']?)([\s\S]*)\1$/, (_, quote: string, value: string) => quote + edit(value) + quote)

const withBoth = (text: string): string => {
  if (text.includes('\n')) return ''
  const [regex, url] = headOf(`${text} `, 0).words
  return inQuotes(text.slice(0, regex.end), captured) + text.slice(regex.end, url.start) + inQuotes(text.slice(url.start), withCapture)
}

export const explainUri = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  check: (files: Files) => Message | null,
  treeIn: (files: Files) => Directive[] | null,
): UriExplanation[] => {
  let checks = 0
  const fixOf = (directive: Directive, servers: Directive[][]): string | null => {
    const isReturn = directive.name === 'return'
    if (!isFixable(directive) || (isReturn && servers.some((server) => directivesIn(server).some(changesPath)))) return null
    const fix = withWord(
      files,
      directive,
      (text) => (isReturn ? inQuotes(text, withRequestUri) : withBoth(text)),
      (words) => (isReturn ? words[words.length - 1] : { start: words[1].start, end: words[2].end }),
    )
    if (!fix || checks >= MAX_CHECKS) return null
    checks++
    const left = check(fix.next)
    return !left || isSame(left, error) ? fix.fixed : null
  }

  const order = Object.keys(files)
  const seen = new Set<string>()
  const uses = named(treeIn(withUnread(files, notes, KNOWN_INCLUDES)), 'http')
    .flatMap(({ block }) => named(block, 'server'))
    .flatMap(({ block }) => usesIn(block ?? [], block ?? [], []))
  return uses
    .filter(({ around }) => !around.some(isSafeInside))
    .flatMap(({ directive, key }) => {
      const { at } = directive
      const { file, line } = at
      const [variable] = PATH.exec(targetOf(directive) ?? '') ?? []
      if (variable === undefined || file === null || line === null || seen.has(key) || (error && samePlace(error, at))) return []
      seen.add(key)
      const servers = uses.filter((use) => use.key === key).map(({ server }) => server)
      return [{ kind: 'uri' as const, file, line, directive: directive.name, variable, fix: () => fixOf(directive, servers) }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
    .map(({ fix, ...one }) => ({ ...one, fixed: fix() }))
}
