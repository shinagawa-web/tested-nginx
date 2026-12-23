import type { Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { mimeOf, samePlace } from './check-view'
import { headsAt, readOf } from './explain-advice'
import type { SilentSemicolon } from './explain-silent'
import { CONTEXTS } from './look-past'

export type MimeExplanation = Message & {
  kind: 'mime-type'
  type: string
  directive: string
  always: boolean
  remove: string
  at: number
}

type Word = { directive: Directive; index: number; type: string; repeated: boolean; warned: boolean; needed: boolean }

const HTML = 'text/html'
const TYPES = new Set(['gzip_types', 'sub_filter_types', 'ssi_types', 'charset_types', 'addition_types'])

const typeOf = (arg: string): string => arg.replace(/[A-Z]/g, (c) => c.toLowerCase())
const hasOther = (directives: Directive[], name: string): boolean =>
  directives.some((d) => d.name === name && d.args.some((arg) => typeOf(arg) !== HTML))

const wordsIn = (block: Directive[], outer: Directive[] = []): Word[] => {
  const seen = new Map([...TYPES].map((name) => [name, new Set<string>()]))
  return block.flatMap((directive) => {
    const { name, args, block: inner } = directive
    if (inner) return CONTEXTS.has(name) ? wordsIn(inner, [...outer, ...block]) : []
    const types = seen.get(name)
    if (!types) return []
    const overrides = !hasOther(block, name) && hasOther(outer, name)
    return args.map((arg, index) => {
      const type = typeOf(arg)
      const repeated = types.has(type)
      const warned = !types.has('*') && (repeated || type === HTML)
      types.add(type)
      return { directive, index, type, repeated, warned, needed: !warned || (overrides && !repeated) }
    })
  })
}

const keyOf = ({ name, args, at }: Directive, index: number): string => JSON.stringify([at.file, at.line, name, args, index])

const writtenAt = (files: Files, { directive: { name, args, at }, index }: Word) => {
  const [head] = headsAt(files, at, name, (own) => JSON.stringify(own) === JSON.stringify(args))
  if (!head) return null
  const { file, words, written, read } = head
  const [text] = readOf(files[file])
  return {
    word: read(written[index + 1]),
    line: text.slice(0, words[index + 1].start).split('\n').length,
    whole: read(`${written.join(' ')};`),
  }
}

const isSwallowed = ({ name, at }: Directive, line: number, silent: SilentSemicolon[]): boolean =>
  silent.some((s) => s.directive === name && s.file === at.file && at.line !== null && at.line <= s.line && s.next.line <= line)

export const explainMime = (files: Files, tree: Directive[], warnings: Message[], silent: SilentSemicolon[]): MimeExplanation[] => {
  const words = wordsIn(tree)
  const needed = new Set(words.filter((w) => w.needed).map((w) => keyOf(w.directive, w.index)))
  const isNeeded = (directive: Directive, index: number) => needed.has(keyOf(directive, index))
  const explain = (word: Word): Omit<MimeExplanation, keyof Message> | null => {
    const { directive, index, type, repeated } = word
    const written = isNeeded(directive, index) ? null : writtenAt(files, word)
    if (!written || isSwallowed(directive, written.line, silent)) return null
    const isWhole = !directive.args.some((_, i) => isNeeded(directive, i))
    const [remove, at] = isWhole ? [written.whole, directive.at.line ?? written.line] : [written.word, written.line]
    return { kind: 'mime-type', type, directive: directive.name, always: !repeated, remove, at }
  }
  return warnings.flatMap((warning, i) => {
    const { message, file, line } = warning
    const type = mimeOf(warning)
    if (type === null) return []
    const same = words.filter((w) => w.warned && w.type === type && samePlace(w.directive.at, warning)).map(explain)
    const own = same[warnings.slice(0, i).filter((m) => m.message === message && samePlace(m, warning)).length]
    return own && !same.includes(null) ? [{ ...own, message, file, line }] : []
  })
}
