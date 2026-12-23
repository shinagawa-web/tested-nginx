import type { Directive, Files, Message, NginxDirective } from '@shinagawa-web/twinx-engine'
import { isOfModule } from './check-view'
import type { AddressExplanation } from './explain-address'
import type { BuffersExplanation } from './explain-buffers'
import { explainByText } from './explain-by-text'
import type { CertificateExplanation } from './explain-certificate'
import type { CharactersExplanation } from './explain-characters'
import type { ChoiceExplanation } from './explain-choice'
import type { CopiedExplanation } from './explain-copied'
import type { DuplicateNameExplanation } from './explain-duplicate-name'
import type { IfErrorExplanation } from './explain-if'
import type { LoadModuleExplanation } from './explain-load-module'
import type { MapExplanation } from './explain-map'
import type { NestedExplanation } from './explain-nested'
import type { OpenBraceExplanation } from './explain-open-brace'
import type { ParameterExplanation } from './explain-parameter'
import type { RangeExplanation } from './explain-range'
import type { RegexErrorExplanation } from './explain-regex'
import type { RootOrAliasExplanation } from './explain-root-or-alias'
import type { SslExplanation } from './explain-ssl'
import type { SyntaxExplanation } from './explain-syntax'
import type { UndefinedExplanation } from './explain-undefined'
import type { ValueExplanation } from './explain-value'
import { changed, headOf, latin1, NO_NOTE, scan, type Statement } from './look-past'

export type MissingSemicolon = {
  kind: 'missing-semicolon'
  line: number
  text: string
  fixed: string
  directive: string
  next: { name: string; line: number } | null
  file?: string
}

export type At = { line: number; file: string | null }

export type Explanation =
  | MissingSemicolon
  | SslExplanation
  | ParameterExplanation
  | AddressExplanation
  | CharactersExplanation
  | CopiedExplanation
  | SyntaxExplanation
  | IfErrorExplanation
  | CertificateExplanation
  | UndefinedExplanation
  | LoadModuleExplanation
  | RootOrAliasExplanation
  | NestedExplanation
  | RegexErrorExplanation
  | BuffersExplanation
  | DuplicateNameExplanation
  | OpenBraceExplanation
  | ValueExplanation
  | ChoiceExplanation
  | RangeExplanation
  | MapExplanation
  | {
      kind: 'wrong-place'
      directive: string
      inside: (At & { name: string }) | null
      outsideToo: boolean
      places: string[][]
      web: string[] | null
    }
  | { kind: 'duplicate'; directive: string; isBlock: boolean; inBlock: boolean; line: number; file: string; earlier: At; off?: boolean }
  | { kind: 'omitted'; text: string; line: number; file: string }
  | { kind: 'slash-comment'; line: number; file: string; fixed: string }
  | {
      kind: 'extra-brace'
      line: number
      file: string
      last: { text: string; line: number; closed: number } | null
      extra: number | null
    }
  | { kind: 'missing-brace'; open: { text: string; line: number }[]; closedAfter: boolean }
  | { kind: 'unclosed-block'; directive: string; line: number; blocks: { text: string; line: number }[]; closedAfter: boolean }
  | { kind: 'value-count'; directive: string; min: number; max: number | null; count: number; quote: boolean }
  | {
      kind: 'proxy-pass-uri'
      where: 'regex' | 'named' | 'if' | 'limit_except'
      line: number
      uri: string
      fixed: string
      rewritten: boolean
      rewrite: string | null
      example: boolean
    }
  | {
      kind: 'unknown-variable'
      written: string
      directive: string
      line: number
      file: string | null
      cause: 'environment' | 'similar' | 'upgrade' | 'undefined' | 'zero' | 'whole-match' | 'in-if' | 'braces' | 'in-log-format'
      suggestion: string | null
    }
  | {
      kind: 'duplicate-listen'
      what: 'default' | 'listen' | 'options'
      address: string
      line: number
      file: string
      earlier: At
      options: string[]
      merge: boolean
    }
  | {
      kind: 'duplicate-location'
      path: string
      written: string
      line: number
      file: string
      earlier: At & { written: string }
      exact: boolean
      modifier: boolean
      same: boolean
    }
  | {
      kind: 'names-hash'
      name: string
      at: At
      size: number
      fix: { directive: string; existing: (At & { from: string }) | null }
    }

export type Gap = { at: number; next: number | null }

const MAX_CHECKS = 10
const UNEXPECTED_END = /^unexpected end of file/

export const linesIn = (text: string, from: number, to: number): number => {
  let lines = 0
  for (let i = text.indexOf('\n', from); i >= 0 && i < to; i = text.indexOf('\n', i + 1)) lines++
  return lines
}
export const lineAt = (text: string, index: number): number => 1 + linesIn(text, 0, index)

export const gapsOf = (text: string, start: number, isDirective: (name: string) => boolean): Gap[] => {
  const { words, end } = headOf(text, start)
  const word = (i: number) => text.slice(words[i].start, words[i].end)
  const gaps: Gap[] = []
  for (let i = 1; i < words.length; i++) {
    const at = words[i - 1].end
    const isFlag = i === 3 && word(0) === 'rewrite' && word(i) === 'break'
    if (linesIn(text, at, words[i].start) > 0 && isDirective(word(i)) && !isFlag) gaps.push({ at, next: words[i].start })
  }
  if (words.length > 0 && (end >= text.length || text[end] === '}')) gaps.push({ at: words[words.length - 1].end, next: null })
  return gaps
}

export const splitAt = (text: string, at: number, next: number) => {
  const own = text.slice(text.lastIndexOf('\n', at - 1) + 1, at).trim()
  const name = text.slice(next, headOf(text, next).words[0].end)
  return { line: lineAt(text, at), text: own, fixed: `${own};`, next: { name, line: lineAt(text, next) } }
}

export const around = (text: string, line: number): Statement[] => {
  const { found, unfinished } = scan(text)
  const all = unfinished ? [...found, unfinished] : found
  return all.filter((s, i) => {
    if (s.line > line || (s.line < line && i + 1 < all.length && all[i + 1].line < line)) return false
    const { end } = headOf(text, s.start)
    return end >= text.length || s.line + linesIn(text, s.start, end) >= line
  })
}

const missingSemicolon = (
  text: string,
  error: Message & { line: number },
  check: (text: string) => Message | null,
  isDirective: (name: string) => boolean,
): MissingSemicolon | null => {
  let checks = 0
  const gapIn = (given: string, start: number): Gap | null =>
    gapsOf(given, start, isDirective).find((gap) => {
      if (checks++ >= MAX_CHECKS) return false
      const fixed = `${given.slice(0, gap.at)};${given.slice(gap.at)}`
      const left = check(fixed)
      if (!left || left.line === null || left.file !== error.file) return true
      const atEnd = UNEXPECTED_END.test(left.message)
      if (gap.next === null) {
        if (atEnd && headOf(given, start).end >= given.length) return true
      } else {
        const next = gap.next + 1
        const { end } = headOf(fixed, next)
        const itsOwn = left.line >= lineAt(fixed, next) && left.line <= lineAt(fixed, end)
        if (itsOwn && !(atEnd && end < fixed.length)) return gapIn(fixed, next) !== null
      }
      if (left.line < lineAt(given, start)) return true
      return left.line > lineAt(given, gap.at) && !(left.line === error.line && left.message === error.message)
    }) ?? null

  for (const { name, start } of around(text, error.line)) {
    const gap = gapIn(text, start)
    if (!gap) continue
    const { at, next } = gap
    if (next !== null) return { kind: 'missing-semicolon', directive: name, ...splitAt(text, at, next) }
    const from = text.lastIndexOf('\n', at - 1) + 1
    const line = lineAt(text, at)
    const own = text.slice(from, at).trim()
    const { end } = headOf(text, start)
    if (end >= text.length || linesIn(text, at, end) > 0)
      return { kind: 'missing-semicolon', line, text: own, fixed: `${own};`, directive: name, next: null }
    const to = text.indexOf('\n', at)
    const rest = text.slice(at, to < 0 ? text.length : to)
    return {
      kind: 'missing-semicolon',
      line,
      text: text.slice(Math.max(from, start), at),
      fixed: `${text.slice(from, at)};${rest}`.trim(),
      directive: name,
      next: null,
    }
  }
  return null
}

export const namesOf = (directives: () => NginxDirective[]) => {
  let table: NginxDirective[] | null = null
  const known = () => (table ??= directives())
  let names: Set<string> | null = null
  const isDirective = (name: string) => {
    names ??= new Set(known().map((d) => d.name))
    return names.has(name) || NO_NOTE.has(name) || isOfModule(name)
  }
  return { known, isDirective }
}

export const fromLatin1 = (text: string): string => new TextDecoder().decode(Uint8Array.from(text, (c) => c.charCodeAt(0)))

export const readBytes = <T extends { text: string; fixed: string; directive: string }>(found: T): T => ({
  ...found,
  text: fromLatin1(found.text),
  fixed: fromLatin1(found.fixed),
  directive: fromLatin1(found.directive),
})

export const explain = (
  files: Files,
  { file, line, message }: Message,
  check: (files: Files) => Message | null,
  directives: () => NginxDirective[],
  tree: () => Directive[] | null,
): Explanation | null => {
  if (file === null || line === null || !Object.hasOwn(files, file)) return null
  const given = files[file]
  const recheck = (change: (text: string) => string) => check({ ...files, [file]: changed(given, change) })
  const { known, isDirective } = namesOf(directives)
  const found = missingSemicolon(
    typeof given === 'string' ? given : latin1(given),
    { file, line, message },
    (text) => recheck(() => text),
    isDirective,
  )
  if (!found) return explainByText(files, { file, line, message }, known, tree, recheck)
  return typeof given === 'string' ? found : readBytes(found)
}
