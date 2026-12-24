import type { CheckAnswer, Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { isRegex } from './explain-advice'
import { OTHER_SITE, redirects } from './explain-hidden'
import { KNOWN_INCLUDES, withUnread, withWord } from './explain-resolver'
import { isSame, MAX_CHECKS } from './explain-silent'
import { named } from './explain-ssl'
import { changesPath, headersIn } from './explain-uri-header'
import { CONTEXTS, directivesIn, headOf } from './look-past'

export type UriExplanation = {
  kind: 'uri'
  file: string
  line: number
  directive: string
  variable: string
  fixed: string | null
}

type Range = { start: number; end: number }
type Use = { directive: Directive; key: string; target: string; around: Directive[]; server: Directive[]; isSent: boolean }
type Edit = { edit: (text: string) => string; rangeOf: (words: Range[]) => Range }

const PATH = /\$(?:(?:document_)?uri(?!\w)|\{(?:document_)?uri\})/i
const PATH_AT_END = /\$(?:(?:document_)?uri(?!\w)|\{(?:document_)?uri\})(?:(?:\$is_args|\?)\$(?:args|query_string))?$/i
const PATH_WITH_QUERY = new RegExp(`${PATH.source}(?:(?:\\$is_args|\\?)\\$(?:args|query_string)(?!\\w))?`, 'gi')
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
  const last = args.at(-1) ?? ''
  if (name === 'rewrite') return second !== undefined && redirects(args) && !isClosed(first) ? second : null
  if (name === 'error_page') return OTHER_SITE.test(last) ? last : null
  if (name !== 'return') return null
  if (second === undefined) return OTHER_SITE.test(first) ? first : null
  return REDIRECT_CODE.test(first) ? second : null
}

const useOf = (directive: Directive, target: string | null, place: Pick<Use, 'around' | 'server' | 'isSent'>): Use[] =>
  target !== null && PATH.test(target) ? [{ directive, key: JSON.stringify([directive.at, directive.args]), target, ...place }] : []

const usesIn = (block: Directive[], server: Directive[], around: Directive[]): Use[] =>
  block.flatMap((directive) => {
    const { name, block: inner } = directive
    if (inner) return CONTEXTS.has(name) ? usesIn(inner, server, [...around, directive]) : []
    return useOf(directive, targetOf(directive), { around, server, isSent: true })
  })

const withRequestUri = (url: string): string => url.replace(PATH_AT_END, () => '$request_uri')

const withRequestUris = (value: string): string => value.replace(PATH_WITH_QUERY, () => '$request_uri')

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
  if (name === 'add_header') return true
  if (name !== 'rewrite') return !PATH.test(withRequestUri(args[args.length - 1]))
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

const editOf = ({ name }: Directive): Edit => {
  if (name === 'rewrite') return { edit: withBoth, rangeOf: (words) => ({ start: words[1].start, end: words[2].end }) }
  if (name === 'add_header') return { edit: withRequestUris, rangeOf: (words) => words[2] }
  return { edit: (text) => inQuotes(text, withRequestUri), rangeOf: (words) => words[words.length - 1] }
}

export const explainUri = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  check: (files: Files) => Message | null,
  treeIn: (files: Files) => Directive[] | null,
): UriExplanation[] => {
  let checks = 0
  const fixOf = (directive: Directive, servers: Directive[][]): string | null => {
    const usesRequestUri = directive.name !== 'rewrite'
    if (!isFixable(directive) || (usesRequestUri && servers.some((server) => directivesIn(server).some(changesPath)))) return null
    const { edit, rangeOf } = editOf(directive)
    const fix = withWord(files, directive, edit, rangeOf)
    if (!fix || checks >= MAX_CHECKS) return null
    checks++
    const left = check(fix.next)
    return !left || isSame(left, error) ? fix.fixed : null
  }

  const order = Object.keys(files)
  const seen = new Set<string>()
  const tree = treeIn(withUnread(files, notes, KNOWN_INCLUDES)) ?? []
  const isInherited = !directivesIn(tree).some(({ name }) => name === 'add_header_inherit')
  const uses = named(tree, 'http').flatMap(({ block }) => [
    ...named(block, 'server').flatMap((server) => usesIn(server.block ?? [], server.block ?? [], [])),
    ...headersIn(block ?? [], isInherited).flatMap(({ directive, ...place }) => useOf(directive, directive.args[1] ?? null, place)),
  ])
  return uses
    .filter(({ around, isSent }) => isSent && !around.some(isSafeInside))
    .flatMap(({ directive, key, target }) => {
      const { at } = directive
      const { file, line } = at
      const [variable] = PATH.exec(target) ?? []
      if (variable === undefined || file === null || line === null || seen.has(key) || (error && samePlace(error, at))) return []
      seen.add(key)
      const servers = uses.filter((use) => use.key === key).map(({ server }) => server)
      return [{ kind: 'uri' as const, file, line, directive: directive.name, variable, fix: () => fixOf(directive, servers) }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
    .map(({ fix, ...one }) => ({ ...one, fixed: fix() }))
}
