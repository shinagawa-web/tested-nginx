import type { Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { type At, linesIn, type MissingSemicolon, readBytes, splitAt } from './explain'
import { readOf } from './explain-advice'
import { atOf } from './explain-by-text'
import { changed, directivesIn, headOf, statementsOf } from './look-past'

export type MapExplanation = { kind: 'map' } & (
  | { cause: 'twice'; value: string; earlier: At | null }
  | { cause: 'count'; directive: string; quote: boolean }
  | { cause: 'network'; value: string }
)

const TWICE = /^(?:conflicting parameter "([\s\S]*)"|duplicate default map parameter)$/
const COUNT = /^invalid number of the (map|geo) parameters$/
const NETWORK = /^invalid network "([\s\S]*)"$/

const twice = (error: Message, value: string, tree: Directive[]): MapExplanation | null => {
  const isIt = ({ name }: Directive) => name.replace(/^\\/, '').toLowerCase() === value.toLowerCase()
  for (const { name, block } of directivesIn(tree)) {
    if (name !== 'map' || !block) continue
    const own = block.findLastIndex((d) => isIt(d) && samePlace(d.at, error))
    const earlier = block.slice(0, Math.max(own, 0)).findLast(isIt)
    if (!earlier) continue
    return {
      kind: 'map',
      cause: 'twice',
      value: block[own].name || '""',
      earlier: samePlace(earlier.at, error) ? null : atOf(earlier, error.file ?? ''),
    }
  }
  return null
}

const count = (files: Files, error: Message, directive: string, check: (files: Files) => Message | null) => {
  const { file, line } = error
  if (file === null || !Object.hasOwn(files, file)) return null
  const given = files[file]
  const [text] = readOf(given)
  const entries = statementsOf(text).filter((s) => s.line === line && [directive, undefined].includes(s.within.at(-1)))
  const heads = entries.map((s) => ({ name: s.name, words: headOf(text, s.start).words })).filter(({ words }) => words.length !== 2)
  for (const { name, words } of heads) {
    for (const [i, { start }] of words.entries()) {
      const at = words[i - 1]?.end
      if (at === undefined || linesIn(text, at, start) === 0) continue
      const left = check({ ...files, [file]: changed(given, (own) => `${own.slice(0, at)};${own.slice(at)}`) })
      if (left && samePlace(left, error)) continue
      const found: MissingSemicolon = { kind: 'missing-semicolon', directive: name, ...splitAt(text, at, start) }
      return typeof given === 'string' ? found : readBytes(found)
    }
  }
  const quote = heads.some(({ words }) => words.length > 2)
  return { kind: 'map' as const, cause: 'count' as const, directive, quote }
}

export const explainMap = (
  files: Files,
  error: Message,
  check: (files: Files) => Message | null,
  tree: () => Directive[] | null,
): MapExplanation | MissingSemicolon | null => {
  const { message } = error
  const repeated = TWICE.exec(message)
  if (repeated) return twice(error, repeated[1] ?? 'default', tree() ?? [])
  const block = COUNT.exec(message)?.[1]
  if (block) return count(files, error, block, check)
  const value = NETWORK.exec(message)?.[1]
  return value === undefined ? null : { kind: 'map', cause: 'network', value }
}
