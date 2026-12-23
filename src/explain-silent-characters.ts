import type { CheckAnswer, Directive, Files, Message, Place } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { lineAt } from './explain'
import { type CharactersExplanation, type Mark, marksIn, read, replaced, written } from './explain-characters'
import { isSame, MAX_CHECKS } from './explain-silent'
import { CONTEXTS, headOf, type Statement, statementsOf } from './look-past'

export type SilentCharacters = {
  kind: 'silent-characters'
  what: 'quote' | 'space'
  file: string
  line: number
  found: string[]
  directive: string
  fixed: string | null
}

type Slip = { what: 'quote' | 'space'; word: number; marks: Mark[] }
type Answer = Pick<CheckAnswer, 'error' | 'notes'>
type Base = { files: Files; answer: Answer }
type Read = { name: string; at: Place; parent: string | null }

const OPENED = /^(?:(?:access|error)_log|pid|\w+_(?:cache|temp)_path)$/
const LOOKED_UP_LAST = /^(?:server|ssl_\w+|\w+_pass)$/
const NO_MATCH = /no matching file was given$/

const slipsIn = (text: string, { name, start }: Statement): Slip[] => {
  const { words } = headOf(text, start)
  const marks = words.map((word) => marksIn(text.slice(word.start, word.end)).map((m) => ({ ...m, at: m.at + word.start })))
  const isClosing = (open: Mark, word: number): boolean => {
    const { end } = words[word]
    const last = marks[word].at(-1)
    const to = name === 'if' && text[end - 1] === ')' ? end - 1 : end
    return last?.what === 'quote' && last.normal === open.normal && last.at > open.at && last.at === to - 1
  }
  const slips: Slip[] = marks.flatMap((own, word) => {
    const spaces = own.filter((m) => m.what === 'space')
    return spaces.length > 0 ? [{ what: 'space', word, marks: spaces }] : []
  })
  for (let word = 0; word < words.length; word++) {
    const open = marks[word].at(0)
    if (open?.what !== 'quote' || open.at !== words[word].start) continue
    const last = words.findIndex((_, i) => i >= word && isClosing(open, i))
    const close = marks[last]?.at(-1)
    if (!close) continue
    slips.push({ what: 'quote', word, marks: [open, close] })
    word = last
  }
  return slips
}

const readIn = (tree: Directive[], parent: string | null = null): Read[] =>
  tree.flatMap(({ name, at, block }) => [{ name, at, parent }, ...readIn(block ?? [], name)])

const stopIn = (reads: Read[], error: Message | null): number => {
  if (!error || error.file === null || error.line === null) return Infinity
  const { file, line } = error
  const stop = reads.findIndex(({ at }) => at.file === file && at.line !== null && at.line >= line)
  return stop >= 0 ? stop : reads.findLastIndex(({ at }) => at.file === file) + 1
}

const withoutFailed = (files: Files, error: Message | null): Files | null => {
  if (!error || error.file === null || !Object.hasOwn(files, error.file)) return null
  const text = read(files[error.file])
  const [failed, ...others] = statementsOf(text).filter((s) => s.line === error.line)
  if (!failed || others.length > 0 || failed.inside !== null) return null
  const blank = text.slice(failed.start, failed.end).replace(/[^\n]/g, ' ')
  return { ...files, [error.file]: written(files[error.file], text.slice(0, failed.start) + blank + text.slice(failed.end)) }
}

const failsOutside = ({ error, notes }: Answer, { name, at }: Read, { what, marks }: Slip): boolean =>
  (what === 'quote' && OPENED.test(name)) ||
  (error !== null && LOOKED_UP_LAST.test(name)) ||
  notes.some((n) => samePlace(n, at) && !NO_MATCH.test(n.message) && marks.some(({ char }) => n.message.includes(char)))

export const explainSilentCharacters = (
  files: Files,
  answer: Answer,
  explained: CharactersExplanation | null,
  check: (files: Files) => Answer,
  tree: () => Directive[],
): SilentCharacters[] => {
  const slipsOf = Object.entries(files).map(([file, given]) => {
    const text = read(given)
    const slips = statementsOf(text).flatMap((s) => slipsIn(text, s).map((slip) => ({ ...slip, name: s.name, line: s.line })))
    return { file, given, text, slips }
  })
  if (slipsOf.every(({ slips }) => slips.length === 0)) return []
  const reads = readIn(tree())
  const stop = stopIn(reads, answer.error)
  let checks = 0
  let past: (Base & { stop: number }) | null | undefined
  const pastError = () => {
    if (past !== undefined) return past
    const next = withoutFailed(files, answer.error)
    if (!next) return (past = null)
    checks++
    const left = check(next)
    return (past = { files: next, answer: left, stop: stopIn(reads, left.error) })
  }
  const baseOf = (index: number): Base | null => {
    if (index < stop) return { files, answer }
    const base = index > stop ? pastError() : null
    return base && index < base.stop ? base : null
  }
  return slipsOf.flatMap(({ file, text, slips }) => {
    const byLine = new Map<number, { directive: string; base: Base; slips: Slip[] }>()
    for (const { name, line, ...slip } of slips) {
      const index = reads.findIndex((r) => r.name === name && r.at.file === file && r.at.line === line)
      if (index < 0) continue
      const { parent } = reads[index]
      const block = parent !== null && !CONTEXTS.has(parent) ? parent : null
      const base = block === null && slip.word === 0 ? null : baseOf(index)
      if (!base || failsOutside(base.answer, reads[index], slip)) continue
      const own = lineAt(text, slip.marks[0].at)
      if (explained?.file === file && explained.lines.includes(own)) continue
      const known = byLine.get(own)
      if (known) known.slips.push(slip)
      else byLine.set(own, { directive: block ?? name, base, slips: [slip] })
    }
    const fixedOf = (line: number, base: Base, marks: Mark[]): string | null => {
      if (checks >= MAX_CHECKS || marks.some(({ at }) => lineAt(text, at) !== line)) return null
      checks++
      const sorted = marks.toSorted((a, b) => a.at - b.at)
      const { error } = check({ ...base.files, [file]: written(files[file], replaced(read(base.files[file]), sorted)) })
      return !error || isSame(error, base.answer.error) ? replaced(text, sorted).split('\n')[line - 1].trim() : null
    }
    return [...byLine]
      .sort(([a], [b]) => a - b)
      .map(([line, { directive, base, slips: own }]): SilentCharacters => {
        const what = own.some((slip) => slip.what === 'quote') ? 'quote' : 'space'
        const found = own.filter((slip) => slip.what === what).flatMap(({ marks }) => marks.map(({ char }) => char))
        const fixed = fixedOf(
          line,
          base,
          own.flatMap(({ marks }) => marks),
        )
        return { kind: 'silent-characters', what, file, line, found: [...new Set(found)], directive, fixed }
      })
  })
}
