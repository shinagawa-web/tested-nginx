import type { Files, Message } from '@shinagawa-web/twinx-engine'
import { around, lineAt } from './explain'
import { textOf } from './explain-by-text'
import { isSame } from './explain-silent'
import { headOf, statementsOf, stopOf } from './look-past'

type Cause = 'open-quote' | 'cut-line' | 'extra-semicolon' | 'template' | 'regex-brace' | 'after-quote'

export type SyntaxExplanation = { kind: 'syntax'; cause: Cause; line: number; file: string; value: string; fixed: string | null }

type Found = Omit<SyntaxExplanation, 'kind' | 'file'>
type Recheck = (next: string) => Message | null
type IsGone = (next: string, at: number) => boolean
type Given = { text: string; message: string; line: number; starts: number[]; isGone: IsGone; recheck: Recheck }

const MAX_LINES = 10
const MIN_CUT = 60
const QUOTED = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/y
const LAST_SEMICOLON = /;[\s}]*(?:#.*)?$/
const QUOTE_ERROR = /^(?:unexpected|invalid number of arguments|invalid parameter) /
const COUNT = /\{\d+(?:,\d*)?\}/y
const TEMPLATE = /\{\{[^\n]*?\}\}|\{%[^\n]*?%\}|\{[a-z_][\w.-]*\}/iy
const TEMPLATES = new RegExp(TEMPLATE.source, 'gi')
const NOT_TERMINATED = /^directive "[\s\S]*" is not terminated by ";"$/
const TAKES_REGEX = new Set(['rewrite', 'if', 'fastcgi_split_path_info', 'gzip_disable'])

const FIXES: [written: RegExp, normal: string][] = [
  [/^(["'])\1([^"'\n]+)\1\1(?=[\s;{)])/, '$1$2$1'],
  [/^(["'])([^"'\n]+)\1\1(?=[\s;{)])/, '$1$2$1'],
  [/^'((?:[^'"\n]|(?<=\w)'(?=\w))*)'(?=[\s;{)])/, '"$1"'],
  [/^(["'])([^"'\n]*)\1\$(?=[\s;{)])/, '$1$2$$$1'],
  [/^((["'])[^"'\n]*\2)(?=\}[\s}]*(?:#.*)?$)/m, '$1;'],
]

const replaced = (text: string, from: number, to: number, by: string): string => text.slice(0, from) + by + text.slice(to)

const matchAt = (re: RegExp, text: string, at: number): string | null => {
  re.lastIndex = at
  return re.exec(text)?.[0] ?? null
}

const lineEnd = (text: string, at: number): number => {
  const end = text.indexOf('\n', at)
  return end < 0 ? text.length : end
}

const lineOf = (text: string, line: number): string => text.split('\n')[line - 1].trim()

const extraSemicolon = ({ text, message, isGone }: Given): Found | null => {
  const { words, end } = stopOf(text)
  if (!message.startsWith('unexpected ') || words.length > 0 || text[end] !== ';') return null
  if (!/^[\s;}]*(?:#.*)?$/.test(text.slice(end + 1, lineEnd(text, end)))) return null
  const next = replaced(text, end, end + 1, '')
  if (!isGone(next, end)) return null
  const line = lineAt(text, end)
  const before = text.slice(text.lastIndexOf('\n', end) + 1, end)
  return { cause: 'extra-semicolon', line, value: ';', fixed: /(?:^|\})\s*$/.test(before) ? null : lineOf(next, line) }
}

const template = ({ text, message, starts, isGone }: Given): Found | null => {
  for (const start of starts) {
    const { end } = headOf(text, start)
    const value = matchAt(TEMPLATE, text, end)
    if (value === null) continue
    const to = lineEnd(text, end)
    const isBlock = /^\{\w/.test(value) && !NOT_TERMINATED.test(message)
    if (isBlock && !/^(?:[^\s{}]|[ \t]*\{)/.test(text.slice(end + value.length, to))) continue
    const filled = text.slice(end, to).replace(TEMPLATES, (one) => (one.startsWith('{%') ? '' : 'x'))
    if (isGone(replaced(text, end, to, filled), end)) return { cause: 'template', line: lineAt(text, end), value, fixed: null }
  }
  return null
}

const regexEnd = (text: string, start: number): number => {
  let depth = 0
  let inClass = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (c === '\n') return i
    if (c === '\\') i++
    else if (inClass) inClass = c !== ']'
    else if (c === '[') {
      inClass = true
      if (text[i + 1] === '^') i++
      if (text[i + 1] === ']') i++
    } else if (c === '(') depth++
    else if (c === ')' && depth > 0) depth--
    else if (c === '{' && matchAt(COUNT, text, i)) i = text.indexOf('}', i)
    else if (depth === 0 && /[\s;(){}]/.test(c)) return i
  }
  return text.length
}

const regexIn = (text: string, start: number): { from: number; to: number } | null => {
  const { words, end } = headOf(text, start)
  const last = words.at(-1)
  if (!last || last.end !== end || matchAt(COUNT, text, end) === null) return null
  const [name, first] = words.map((w) => text.slice(w.start, w.end))
  const isRegex = TAKES_REGEX.has(name) || (name === 'location' && /^~\*?$/.test(first)) || text[last.start] === '~'
  return isRegex ? { from: last.start, to: regexEnd(text, last.start) } : null
}

const withQuotes = (text: string, start: number): string | null => {
  const regex = regexIn(text, start)
  if (!regex) return text
  const { from, to } = regex
  const value = text.slice(from, to)
  const quote = ['"', "'"].find((q) => !value.includes(q))
  return quote ? withQuotes(replaced(text, from, to, quote + value + quote), start) : null
}

const regexBrace = ({ text, starts, isGone }: Given): Found | null => {
  for (const start of starts) {
    const regex = regexIn(text, start)
    if (!regex) continue
    const { from, to } = regex
    const next = withQuotes(text, start)
    if (next !== null && !isGone(next, to)) continue
    const line = lineAt(text, from)
    return { cause: 'regex-brace', line, value: text.slice(from, to), fixed: next && lineOf(next, line) }
  }
  return null
}

const closeOf = (text: string, at: number): number => at + (matchAt(QUOTED, text, at)?.length ?? text.length - at + 1) - 1

const isLeftOpen = (text: string, at: number): boolean => {
  if (!/["']/.test(text[at] ?? '')) return false
  const close = closeOf(text, at)
  const end = lineEnd(text, at)
  return close >= text.length || (close > end && text.slice(at + 1, end).trim() !== '' && /[^\w(]/.test(text[close - 1]))
}

const openQuote = ({ text, message, starts, isGone, recheck }: Given): Found | null => {
  if (!QUOTE_ERROR.test(message)) return null
  const isClean = (next: string) => (recheck(next)?.line ?? null) === null
  const openers = starts.flatMap((start) => {
    const { words, end } = headOf(text, start)
    return [...words.map((w) => w.start), end].filter((at) => isLeftOpen(text, at))
  })
  for (const at of openers) {
    const value = text[at]
    const line = lineAt(text, at)
    const own = text.slice(at, lineEnd(text, at)).trimEnd()
    const end = at + own.length
    const found = (next: string | null): Found => ({ cause: 'open-quote', line, value, fixed: next && lineOf(next, line) })
    const closedAt = (from: number): string | null => {
      const semicolon = LAST_SEMICOLON.exec(text.slice(from, lineEnd(text, from)))
      return semicolon && replaced(text, from + semicolon.index, from + semicolon.index, value)
    }
    const ended = [value, `${value};`].map((by) => replaced(text, end, end, by))
    if (own.endsWith('$') && isGone(ended[1], at)) return { cause: 'cut-line', line, value, fixed: null }
    const closed = closedAt(at)
    if (closed && isGone(closed, at)) return found(closed)
    if (closeOf(text, at) >= text.length) {
      let from = lineEnd(text, at) + 1
      for (let n = 0; from < text.length && n < MAX_LINES; from = lineEnd(text, from) + 1, n++) {
        const next = closedAt(from)
        if (next && isGone(next, at)) return found(null)
      }
    }
    const clean = own.length > 1 && !closed ? ended.find(isClean) : undefined
    if (clean !== undefined) return found(clean)
    if (isGone(ended[1], at)) return found(null)
  }
  return null
}

const cutLine = ({ text, starts, isGone }: Given): Found | null => {
  for (const start of starts) {
    const { words, end } = headOf(text, start)
    const last = words.find((w) => {
      const from = text.lastIndexOf('\n', w.end - 1) + 1
      const own = text.slice(from, lineEnd(text, w.end)).trim()
      return w.end < end && own.length >= MIN_CUT && /[a-z\d]\$$/i.test(own) && text.slice(w.end, lineEnd(text, w.end)).trim() === ''
    })
    if (last && isGone(replaced(text, last.end, last.end, ';'), last.end))
      return { cause: 'cut-line', line: lineAt(text, last.end), value: '$', fixed: null }
  }
  return null
}

const afterQuote = ({ text, message, line, isGone }: Given): Found | null => {
  const { end: at } = stopOf(text)
  if (!/["']/.test(text[at] ?? '') || isLeftOpen(text, at) || !message.startsWith('unexpected "')) return null
  const close = closeOf(text, at)
  const value = /^(?:[^\s;{}]+|[{}])/.exec(text.slice(close + 1))?.[0]
  if (value === undefined || lineAt(text, close + 1) !== line) return null
  const rest = text.slice(at)
  const next = FIXES.filter(([written]) => written.test(rest))
    .map(([written, normal]) => text.slice(0, at) + rest.replace(written, normal))
    .find((one) => isGone(one, at))
  return { cause: 'after-quote', line, value, fixed: next === undefined ? null : lineOf(next, line) }
}

export const explainSyntax = (files: Files, error: Message, check: (files: Files) => Message | null): SyntaxExplanation | null => {
  const { file, line, message } = error
  if (file === null || line === null || !Object.hasOwn(files, file)) return null
  const given = files[file]
  const text = textOf(given)
  const recheck = (next: string) =>
    check({ ...files, [file]: typeof given === 'string' ? next : Array.from(new TextEncoder().encode(next)) })
  const isGone = (next: string, at: number) => {
    const after = recheck(next)
    return !isSame(after, error) || (message.startsWith('unexpected ') && stopOf(next).end > at)
  }
  const { words, end } = stopOf(text)
  const stop = words[0]?.start ?? end
  const last = statementsOf(text).at(-1)?.start ?? stop
  const starts = [...new Set([...around(text, line).map((s) => s.start), last, stop])].filter((at) => !text.startsWith('//', at))
  const all = { text, message, line, starts, isGone, recheck }
  const found =
    extraSemicolon(all) ??
    template(all) ??
    regexBrace(all) ??
    openQuote(all) ??
    cutLine(all) ??
    (starts.includes(stop) ? afterQuote(all) : null)
  return found && { kind: 'syntax', file, ...found }
}
