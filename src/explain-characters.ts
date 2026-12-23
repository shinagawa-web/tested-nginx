import type { Files, Message } from '@shinagawa-web/twinx-engine'
import { around, lineAt } from './explain'
import { isSame } from './explain-silent'
import { headOf } from './look-past'

type What = 'space' | 'semicolon' | 'brace' | 'quote'

export type CharactersExplanation = {
  kind: 'characters'
  what: What
  found: string[]
  normal: string[]
  lines: number[]
  line: number
  file: string
  fixed: string | null
}

export type Mark = { at: number; char: string; what: What; normal: string }

const WHATS: What[] = ['space', 'semicolon', 'brace', 'quote']
const NORMAL: Record<string, [what: What, normal: string]> = {
  '\u200b': ['space', ''],
  '\u2060': ['space', ''],
  '\ufeff': ['space', ''],
  '\uff1b': ['semicolon', ';'],
  '\uff5b': ['brace', '{'],
  '\uff5d': ['brace', '}'],
  '\u201c': ['quote', '"'],
  '\u201d': ['quote', '"'],
  '\u201e': ['quote', '"'],
  '\u2018': ['quote', "'"],
  '\u2019': ['quote', "'"],
}
const MARK = String.raw`\u00a0\u1680\u2000-\u200b\u202f\u205f\u2060\u3000\ufeff\uff1b\uff5b\uff5d\u201c-\u201e\u2018\u2019`
const TOKEN = new RegExp(
  String.raw`(?<![^\s;{}${MARK}])(?:#[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')|(?<=\w)\u2019(?=\w)|([${MARK}])`,
  'g',
)
const BROKEN = /^unexpected (?:"(?!\})|end of file, expecting ";")/

export const marksIn = (text: string): Mark[] =>
  [...text.matchAll(TOKEN)].flatMap(({ index, 1: char }) => {
    if (!char) return []
    const [what, normal] = NORMAL[char] ?? ['space', ' ']
    return [{ at: index, char, what, normal }]
  })

export const replaced = (text: string, marks: Mark[]): string =>
  marks.reduceRight((next, { at, normal }) => next.slice(0, at) + normal + next.slice(at + 1), text)

export const read = (given: Files[string]): string =>
  typeof given === 'string' ? given : new TextDecoder('utf-8', { ignoreBOM: true }).decode(Uint8Array.from(given))

export const written = (given: Files[string], text: string): Files[string] =>
  typeof given === 'string' ? text : Array.from(new TextEncoder().encode(text))

export const explainCharacters = (files: Files, error: Message, check: (files: Files) => Message | null): CharactersExplanation | null => {
  const { file, line } = error
  if (file === null || line === null || !Object.hasOwn(files, file)) return null
  const given = files[file]
  const text = read(given)
  const marks = marksIn(text)
  if (marks.length === 0) return null
  const failed = around(text, line).map(({ start }) => ({ start, end: headOf(text, start).end }))
  const recheck = (some: Mark[]) => check({ ...files, [file]: written(given, replaced(text, some)) })
  const isCause = (some: Mark[]): boolean => {
    if (some.length === 0) return false
    if (!recheck(some)) return true
    const own = some.filter(({ at }) => failed.some(({ start, end }) => at >= start && at <= end))
    const left = own.length > 0 ? recheck(own) : error
    return !left || !(isSame(left, error) || BROKEN.test(left.message))
  }
  const what =
    WHATS.find((one) => isCause(marks.filter((m) => m.what === one))) ??
    (isCause(marks) ? WHATS.findLast((one) => !isCause(marks.filter((m) => m.what !== one))) : undefined)
  if (!what) return null
  const causes = marks.filter((m) => m.what === what)
  const lines = [...new Set(causes.map(({ at }) => lineAt(text, at)))]
  return {
    kind: 'characters',
    what,
    found: [...new Set(causes.map((m) => m.char))],
    normal: [...new Set(causes.map((m) => m.normal))],
    lines,
    line,
    file,
    fixed: lines.length === 1 ? replaced(text, marks).split('\n')[lines[0] - 1].trim() : null,
  }
}
