import type { Files, Message, NginxDirective } from '@shinagawa-web/twinx-engine'
import { LOG, PROMPT_LINE, isPrompt } from './config'
import { around, lineAt, namesOf } from './explain'
import { read, written } from './explain-characters'
import { isSame } from './explain-silent'
import { CONTEXTS, headOf, isStray, scan } from './look-past'

type Cause = 'numbers' | 'fence' | 'backtick' | 'mark' | 'terminal' | 'file-name' | 'log' | 'php' | 'php-tag'

export type CopiedExplanation = {
  kind: 'copied'
  cause: Cause
  line: number
  last: number | null
  file: string
  value: string
  fixed: string | null
}

type Found = Omit<CopiedExplanation, 'kind' | 'file'> & { next: string }
type Given = {
  text: string
  lines: string[]
  starts: number[]
  start: number
  line: number
  own: string
  isKept: (at: number) => boolean
  isDirective: (name: string) => boolean
}

const NUMBER = /^[ \t]*(\d+)([ \t]*\||[:-]|[.)]?(?=\s|$))/
const FENCE = /^\s*```+\s*[\w-]*\s*$/
const FENCE_END = /^\s*```+\s*$/
const BACKTICK = /`(?=[\s;{}]|$)/g
const MARK = /^([-+*>]|[$%](?=\s))\s*(?=(\w+)[^\n]*[;{}]\s*(?:#.*)?$|\}\s*$|#)/
const FILE_NAME = /^(?=\S*(?:nginx|conf\.d|sites-(?:available|enabled)|\.conf:?$))(?:~?[\w./-]*\/)?[\w.-]*\w:?$/

const without = (lines: string[], numbers: (number | null)[]): string =>
  lines.map((own, i) => (numbers.includes(i + 1) ? '' : own)).join('\n')

const keptIn = (text: string): ((at: number) => boolean) => {
  const { found, unfinished } = scan(text)
  const ranges = (unfinished ? [...found, unfinished] : found).flatMap(({ name, start, end, inside }) => [
    ...headOf(text, start).words.filter((w) => /["']/.test(text[w.start])),
    ...(inside !== null && !CONTEXTS.has(name) && !isStray(name) ? [{ start: inside, end }] : []),
  ])
  return (at) => ranges.some(({ start, end }) => start < at && at < end)
}

const wholeLine =
  (cause: Cause, is: (given: Given) => boolean) =>
  (given: Given): Found | null =>
    is(given) ? { cause, line: given.line, last: null, value: given.own, fixed: null, next: without(given.lines, [given.line]) } : null

const php = wholeLine('php', ({ text, start }) => text.startsWith('<?php', start) && text.slice(0, start).trim() === '')
const log = wholeLine('log', ({ own }) => LOG.test(own))
const terminal = wholeLine('terminal', ({ own }) => isPrompt(own) || (PROMPT_LINE.test(own) && !/[;{}]$/.test(own)))
const fileName = wholeLine(
  'file-name',
  ({ text, start, own }) => /[/.]/.test(own) && FILE_NAME.test(own) && headOf(text, start).words.length > 1,
)

const fence = ({ lines, starts, line, own, isKept }: Given): Found | null => {
  if (!FENCE.test(own)) return null
  const end = lines.findIndex((one, i) => i >= line && FENCE_END.test(one) && !isKept(starts[i]))
  const last = end < 0 ? null : end + 1
  return { cause: 'fence', line, last, value: '```', fixed: null, next: without(lines, [line, last]) }
}

const isInComment = (text: string, at: number): boolean => /(?:^|\s)#/.test(text.slice(text.lastIndexOf('\n', at) + 1, at))

const backtick = ({ text, start, line, isKept }: Given): Found | null => {
  if (!/^`[^`\s]/.test(text.slice(start))) return null
  const end = [...text.matchAll(BACKTICK)].find(({ index }) => index > start && !isKept(index) && !isInComment(text, index))?.index
  const rest = end === undefined ? text.slice(start + 1) : text.slice(start + 1, end) + text.slice(end + 1)
  const last = end === undefined || lineAt(text, end) === line ? null : lineAt(text, end)
  return { cause: 'backtick', line, last, value: '`', fixed: null, next: text.slice(0, start) + rest }
}

const mark = ({ text, lines, start, line, own, isDirective }: Given): Found | null => {
  const [all, value, name] = MARK.exec(own) ?? []
  if (all === undefined || (name !== undefined && !isDirective(name))) return null
  if (value === '-' && lines.some((one) => MARK.exec(one.trim())?.[1] === '+'))
    return { cause: 'mark', line, last: null, value, fixed: null, next: without(lines, [line]) }
  return {
    cause: 'mark',
    line,
    last: null,
    value,
    fixed: own.slice(all.length),
    next: text.slice(0, start) + text.slice(start + all.length),
  }
}

const numbers = ({ lines, starts, line, isKept }: Given): Found | null => {
  const numberOf = (i: number) => {
    const number = NUMBER.exec(lines[i])?.[1]
    return number === undefined || isKept(starts[i]) ? null : Number(number)
  }
  const run = [line - 1]
  const extend = (step: 1 | -1) => {
    let number = numberOf(line - 1)
    for (let i = line - 1 + step; number !== null && i >= 0 && i < lines.length; i += step) {
      if (lines[i].trim() === '') continue
      if (numberOf(i) !== number + step) return
      number += step
      run.push(i)
    }
  }
  extend(-1)
  extend(1)
  if (run.length < 2) return null
  return {
    cause: 'numbers',
    line: Math.min(...run) + 1,
    last: Math.max(...run) + 1,
    value: NUMBER.exec(lines[line - 1])?.[2].trim() ?? '',
    fixed: null,
    next: lines.map((own, i) => (run.includes(i) ? own.replace(NUMBER, '') : own)).join('\n'),
  }
}

const CASES = [php, log, fence, backtick, mark, terminal, fileName, numbers]

export const explainCopied = (
  files: Files,
  error: Message,
  check: (files: Files) => Message | null,
  directives: () => NginxDirective[],
): CopiedExplanation | null => {
  const { file, line: failed } = error
  if (file === null || failed === null || !Object.hasOwn(files, file)) return null
  const text = read(files[file])
  const lines = text.split('\n')
  const starts = [0, ...[...text.matchAll(/\n/g)].map(({ index }) => index + 1)]
  let kept: ReturnType<typeof keptIn> | null = null
  const isKept = (at: number) => (kept ??= keptIn(text))(at)
  const { isDirective } = namesOf(directives)
  for (const { start } of around(text, failed)) {
    const line = lineAt(text, start)
    if (text.slice(starts[line - 1], start).trim() !== '') continue
    const given = { text, lines, starts, start, line, own: lines[line - 1].trim(), isKept, isDirective }
    for (const one of CASES) {
      const found = one(given)
      if (!found || isKept(start)) continue
      const { next, ...said } = found
      const after = check({ ...files, [file]: written(files[file], next) })
      if (isSame(after, error) && said.cause !== 'php') continue
      return { kind: 'copied', file, ...said, cause: said.cause === 'php' && !after ? 'php-tag' : said.cause }
    }
  }
  return null
}
