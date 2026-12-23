import type { Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { type At, lineAt } from './explain'
import { headsAt, readOf } from './explain-advice'
import { atOf } from './explain-by-text'
import { blank } from './explain-listen'
import { lineOf, withFixed } from './explain-parameter'
import { changed, directivesIn, headOf } from './look-past'

export type BuffersExplanation = {
  kind: 'buffers'
  cause: 'size' | 'total' | 'busy'
  module: string
  size: string
  at: At
  fix: 'add' | 'change'
  fixed: string
}

type Settings = { size?: Directive; buffers?: Directive; busy?: Directive }
type Problem = 'few' | 'small' | 'large'
type Change = { cause: BuffersExplanation['cause']; directive: Directive; added: boolean; written: string }
type Edit = Pick<BuffersExplanation, 'at' | 'fix' | 'fixed'> & { next: Files }

const TOO_FEW = /^there must be at least 2 "(proxy|fastcgi|uwsgi|scgi)_buffers"$/
const BUSY = /^"(proxy|fastcgi|uwsgi|scgi)_busy_buffers_size" must be (equal to or greater|less) than /
const PAGE = '4k'
const COUNTS = [4, 8, 16, 32]

const bytesOf = (size: string): number => parseInt(size) * (/k$/i.test(size) ? 1024 : /m$/i.test(size) ? 1024 ** 2 : 1)
const twice = (size: string): string => size.replace(/^\d+/, (number) => `${Number(number) * 2}`)
const largerOf = (a: string, b: string): string => (bytesOf(a) > bytesOf(b) ? a : b)

const problemIn = (message: string): { module: string; problem: Problem } | null => {
  const few = TOO_FEW.exec(message)
  if (few) return { module: few[1], problem: 'few' }
  const busy = BUSY.exec(message)
  return busy && { module: busy[1], problem: busy[2] === 'less' ? 'large' : 'small' }
}

const settingsOf = (block: Directive[], module: string, outer: Settings): Settings => {
  const own = (name: string) => block.find((d) => d.name === `${module}_${name}`)
  return { size: own('buffer_size') ?? outer.size, buffers: own('buffers') ?? outer.buffers, busy: own('busy_buffers_size') ?? outer.busy }
}

const settingsIn = (block: Directive[], module: string, outer: Settings): Settings[] =>
  block
    .filter((d) => d.name === 'server' || d.name === 'location')
    .flatMap((d) => {
      const inner = d.block ?? []
      const own = settingsOf(inner, module, outer)
      return [own, ...settingsIn(inner, module, own)]
    })

const valuesOf = ({ size, buffers, busy }: Settings) => {
  const [count = '8', each = PAGE] = buffers?.args ?? []
  const first = size?.args[0] ?? PAGE
  return { count: Number(count), each, first, larger: largerOf(first, each), busy: busy?.args[0] }
}

const problemOf = (settings: Settings): Problem | null => {
  const { count, each, larger, busy = twice(larger) } = valuesOf(settings)
  if (count < 2) return 'few'
  if (bytesOf(busy) < bytesOf(larger)) return 'small'
  return bytesOf(busy) > (count - 1) * bytesOf(each) ? 'large' : null
}

const changesFor = (settings: Settings, module: string): Change[] => {
  const { size, buffers, busy } = settings
  const { count, each, first, larger } = valuesOf(settings)
  const withBuffers = (cause: Change['cause'], directive: Directive): Change[] =>
    COUNTS.map((n) => ({
      cause,
      directive,
      added: directive !== buffers,
      written: lineOf([`${module}_buffers`, `${buffers ? Math.max(n, count) : n}`, larger]),
    }))
  const bySize = size && bytesOf(first) > bytesOf(each) ? withBuffers('size', buffers ?? size) : []
  const byBusy = busy
    ? [twice(larger), larger].map((value) => ({
        cause: 'busy' as const,
        directive: busy,
        added: false,
        written: lineOf([busy.name, value]),
      }))
    : []
  const byTotal = buffers ? withBuffers('total', buffers) : []
  return [...bySize.slice(0, 1), ...byBusy, ...(bySize.length > 0 ? bySize.slice(1) : byTotal)]
}

const headsOf = (files: Files, { at, name, args }: Directive) =>
  headsAt(files, at, name, (own) => JSON.stringify(own) === JSON.stringify(args))

const editsFor = (files: Files, { directive, added, written }: Change, from: string): Edit[] => {
  const heads = headsOf(files, directive)
  if (heads.length === 0) return []
  const [{ file, words, end, read }] = heads
  const [text] = readOf(files[file])
  const lineIn = (next: Files, line: number) => read(readOf(next[file])[0].split('\n')[line - 1].trim())
  if (!added) {
    const next = withFixed(files, file, heads, () => [written])
    const at = atOf(directive, from)
    const isAlone = /^[^;{}]*;\s*(?:#.*)?$/.test(lineIn(files, at.line)) || lineAt(text, words[0].start) !== lineAt(text, end)
    return [{ at, fix: 'change', fixed: isAlone ? written : lineIn(next, at.line), next }]
  }
  const line = lineAt(text, end)
  const lineEnd = text.indexOf('\n', end)
  const withLine = (at: number, more: string): Files => ({
    ...files,
    [file]: changed(files[file], (given) => given.slice(0, at) + more + given.slice(at)),
  })
  const at = { ...atOf(directive, from), line }
  const inLine = withLine(end, ` ${written}`)
  return [
    ...(lineEnd < 0 ? [] : [{ at, fix: 'add' as const, fixed: written, next: withLine(lineEnd, `\n${written}`) }]),
    { at, fix: 'change', fixed: lineIn(inLine, line), next: inLine },
  ]
}

const withoutOthers = (files: Files, others: Directive[]): Files =>
  others.reduce<Files>((left, directive) => {
    const heads = headsOf(left, directive)
    return heads.reduce<Files>(
      (next, { file, words }) => ({
        ...next,
        [file]: changed(next[file], (text) => blank(text, words[0].start, headOf(text, words[0].start).end + 1)),
      }),
      left,
    )
  }, files)

export const explainBuffers = (
  files: Files,
  error: Message,
  check: (files: Files) => Message | null,
  tree: () => Directive[] | null,
): BuffersExplanation | null => {
  const { module, problem } = problemIn(error.message) ?? {}
  if (!module || error.file === null) return null
  const from = error.file
  const http = tree()?.find((d) => d.name === 'http')?.block ?? []
  const settings = settingsIn(http, module, settingsOf(http, module, {})).find((s) => problemOf(s) === problem)
  if (!settings) return null
  const isAbout = new RegExp(`"${module}_(?:busy_)?buffer`)
  const isFixed = ({ next }: Edit) => !isAbout.test(check(next)?.message ?? '')
  const used = Object.values(settings).filter((d) => d !== undefined)
  const others = directivesIn(http).filter(
    ({ name, at }) =>
      [`${module}_buffer_size`, `${module}_buffers`, `${module}_busy_buffers_size`].includes(name) &&
      !used.some((d) => d.name === name && samePlace(d.at, at)),
  )
  for (const given of others.length > 0 ? [files, withoutOthers(files, others)] : [files]) {
    for (const change of changesFor(settings, module)) {
      const edit = editsFor(given, change, from).find(isFixed)
      if (!edit) continue
      const { at, fix, fixed } = edit
      return { kind: 'buffers', cause: change.cause, module, size: valuesOf(settings).first, at, fix, fixed }
    }
  }
  return null
}
