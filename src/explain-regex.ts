import type { Files, Message } from '@shinagawa-web/twinx-engine'
import { lineAt } from './explain'
import { readOf } from './explain-advice'
import { isSame } from './explain-silent'
import { changed, headOf, latin1, statementsOf } from './look-past'

type Cause = 'no-close' | 'no-bracket' | 'no-open' | 'repeat'

export type RegexErrorExplanation = {
  kind: 'regex-error'
  cause: Cause
  regex: string
  sign: string
  line: number
  file: string
  fixed: string | null
}

type Word = { start: number; text: string; rest: string }

const FAILED = /^pcre2?_compile\(\) failed: ([^"]+) in "([\s\S]*?)"(?: at "([\s\S]*)")?$/
const CAUSES = new Map<string, Cause>([
  ['missing )', 'no-close'],
  ['missing closing parenthesis', 'no-close'],
  ['missing terminating ] for character class', 'no-bracket'],
  ['unmatched parentheses', 'no-open'],
  ['unmatched closing parenthesis', 'no-open'],
  ['nothing to repeat', 'repeat'],
  ['quantifier does not follow a repeatable item', 'repeat'],
])
const WILDCARD = /^\*\.(?=[\w([])/

const wordsWith = (text: string, line: number, regex: string): Word[] =>
  statementsOf(text).flatMap(({ line: from, start }) => {
    if (from !== line) return []
    const { words, end } = headOf(text, start)
    return words
      .map((w) => ({ start: w.start, text: text.slice(w.start, w.end), rest: text.slice(w.end, end) }))
      .filter((w) => w.text.includes(regex))
  })

const fixedRegex = (cause: Cause, regex: string): string | null => {
  if (cause === 'repeat' && WILDCARD.test(regex)) return regex.replace(WILDCARD, '\\.')
  return cause === 'no-open' && !/[(|]/.test(regex) && regex.split(')').length === 2 ? regex.replace(')', '') : null
}

export const explainRegex = (files: Files, error: Message, check: (files: Files) => Message | null): RegexErrorExplanation | null => {
  const { file, line, message } = error
  const [, said, regex, at = ''] = FAILED.exec(message) ?? []
  const cause = CAUSES.get(said ?? '')
  if (!cause || file === null || line === null || !Object.hasOwn(files, file)) return null
  const sign = { 'no-close': '(', 'no-bracket': '[', 'no-open': ')', repeat: at.slice(0, 1) }[cause]
  if (cause === 'repeat' && !/[*+?{]/.test(sign)) return null

  const [text, read] = readOf(files[file])
  const own = typeof files[file] === 'string' ? regex : latin1(new TextEncoder().encode(regex))
  const words = wordsWith(text, line, own)
  const close = { 'no-close': ')', 'no-bracket': ']', 'no-open': null, repeat: null }[cause]
  if (close && words.some(({ rest }) => rest.includes(close))) return null

  const better = fixedRegex(cause, own)
  const attempt = ({ start, text: word }: Word): string | null => {
    if (better === null) return null
    const from = start + word.lastIndexOf(own)
    const next = text.slice(0, from) + better + text.slice(from + own.length)
    const left = check({ ...files, [file]: changed(files[file], () => next) })
    return isSame(left, error) || (left && FAILED.test(left.message) && left.line === line)
      ? null
      : read(next.split('\n')[lineAt(text, from) - 1].trim())
  }
  const [word] = words
  const fixed = word ? attempt(word) : null
  return { kind: 'regex-error', cause, regex, sign, line: word ? lineAt(text, word.start) : line, file, fixed }
}
