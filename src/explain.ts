// Finds the cause of the error of a config check (#207), for the page to say what is wrong and how to fix it. nginx's
// message often names something else, so the cause is taken from the text, and only when the error is gone once it is
// fixed: a wrong explanation is worse than none. No wording here.
import type { Files, Message } from '@shinagawa-web/twinx-engine'
import { isOfModule } from './check-view'
import { changed, headOf, latin1, NO_NOTE, scan, type Statement } from './look-past'

/** The lines are of the file of the error. */
export type Explanation = {
  kind: 'missing-semicolon'
  /** The line that lacks the ";", its text without the comment, and the text it should have. */
  line: number
  text: string
  fixed: string
  directive: string
  /** The directive that is read as a value, or null when a "}" or the end of the file follows. */
  next: { name: string; line: number } | null
}

/** A place where a directive may lack its ";": after its word that ends at the index. */
type Gap = { at: number; next: number | null }

const MAX_CHECKS = 10
const UNEXPECTED_END = /^unexpected end of file/

const linesIn = (text: string, from: number, to: number): number => {
  let lines = 0
  for (let i = text.indexOf('\n', from); i >= 0 && i < to; i = text.indexOf('\n', i + 1)) lines++
  return lines
}
const lineAt = (text: string, index: number): number => 1 + linesIn(text, 0, index)

/** The places in the directive that starts at the index, in reading order. */
const gapsOf = (text: string, start: number, isDirective: (name: string) => boolean): Gap[] => {
  const { words, end } = headOf(text, start)
  const word = (i: number) => text.slice(words[i].start, words[i].end)
  const gaps: Gap[] = []
  for (let i = 1; i < words.length; i++) {
    const at = words[i - 1].end
    // break is a directive with no value, but here it is the flag of rewrite.
    const isFlag = i === 3 && word(0) === 'rewrite' && word(i) === 'break'
    if (linesIn(text, at, words[i].start) > 0 && isDirective(word(i)) && !isFlag) gaps.push({ at, next: words[i].start })
  }
  if (words.length > 0 && (end >= text.length || text[end] === '}')) gaps.push({ at: words[words.length - 1].end, next: null })
  return gaps
}

/** The directives whose text, up to the ";" or "{", has the line in it. */
const around = (text: string, line: number): Statement[] => {
  const { found, unfinished } = scan(text)
  const all = unfinished ? [...found, unfinished] : found
  return all.filter((s, i) => {
    // Only the last one that starts before the line can reach it.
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
): Explanation | null => {
  let checks = 0
  /** The first place in the directive where a ";" takes nginx past the directive and past the one that follows. */
  const gapIn = (given: string, start: number): Gap | null =>
    gapsOf(given, start, isDirective).find((gap) => {
      if (checks++ >= MAX_CHECKS) return false
      const fixed = `${given.slice(0, gap.at)};${given.slice(gap.at)}`
      const left = check(fixed)
      // nginx reads the files in order, so an error in another file, or with no place, comes later.
      if (!left || left.line === null || left.file !== error.file) return true
      const atEnd = UNEXPECTED_END.test(left.message)
      if (gap.next === null) {
        if (atEnd && headOf(given, start).end >= given.length) return true
      } else {
        // An error in the directive that follows: it may lack its ";" too. Otherwise its name may be a value after
        // all, as the http2 of listen.
        const next = gap.next + 1
        const { end } = headOf(fixed, next)
        const itsOwn = left.line >= lineAt(fixed, next) && left.line <= lineAt(fixed, end)
        if (itsOwn && !(atEnd && end < fixed.length)) return gapIn(fixed, next) !== null
      }
      // nginx had read what is before the directive, so an error there is one it finds after it has read everything.
      if (left.line < lineAt(given, start)) return true
      return left.line > lineAt(given, gap.at) && !(left.line === error.line && left.message === error.message)
    }) ?? null

  for (const { name, start } of around(text, error.line)) {
    const gap = gapIn(text, start)
    if (!gap) continue
    const { at, next } = gap
    const from = text.lastIndexOf('\n', at - 1) + 1
    const line = lineAt(text, at)
    const own = text.slice(from, at).trim()
    if (next !== null) {
      const word = text.slice(next, headOf(text, next).words[0].end)
      return {
        kind: 'missing-semicolon',
        line,
        text: own,
        fixed: `${own};`,
        directive: name,
        next: { name: word, line: lineAt(text, next) },
      }
    }
    const { end } = headOf(text, start)
    if (end >= text.length || linesIn(text, at, end) > 0)
      return { kind: 'missing-semicolon', line, text: own, fixed: `${own};`, directive: name, next: null }
    // The "}" is on the same line, so the directive is not the end of the line.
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

/**
 * What explains the error of the files, or null. check gives the error of other files, and directives the names nginx
 * has; both are asked only when there may be a cause.
 */
export const explain = (
  files: Files,
  { file, line, message }: Message,
  check: (files: Files) => Message | null,
  directives: () => string[],
): Explanation | null => {
  if (file === null || line === null || !Object.hasOwn(files, file)) return null
  const given = files[file]
  let names: Set<string> | null = null
  const isDirective = (name: string) => {
    names ??= new Set(directives())
    return names.has(name) || NO_NOTE.has(name) || isOfModule(name)
  }
  const found = missingSemicolon(
    typeof given === 'string' ? given : latin1(given),
    { file, line, message },
    (text) => check({ ...files, [file]: changed(given, () => text) }),
    isDirective,
  )
  if (!found || typeof given === 'string') return found
  // The text of bytes has one character for each.
  const read = (text: string) => new TextDecoder().decode(Uint8Array.from(text, (c) => c.charCodeAt(0)))
  return { ...found, text: read(found.text), fixed: read(found.fixed), directive: read(found.directive) }
}
