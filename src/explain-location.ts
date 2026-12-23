import type { Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import type { Explanation } from './explain'
import { headsAt } from './explain-advice'
import { atOf } from './explain-by-text'
import { blank } from './explain-listen'
import { isSame } from './explain-silent'
import { changed, directivesIn } from './look-past'

type Path = { modifier: string; path: string }

export const pathOf = ([first = '', second]: string[]): Path => {
  if (second !== undefined) return { modifier: first, path: second }
  const [, modifier = '', path = ''] = /^(=|\^~|~\*?|@)?([\s\S]*)$/.exec(first) ?? []
  return { modifier, path }
}

const pairIn = (block: Directive[], path: string, error: Message): [Directive, Directive] | null => {
  const all = block.filter((d) => d.name === 'location' && pathOf(d.args).path === path)
  const pairs = [['='], ['', '^~']].map((modifiers) => all.filter((d) => modifiers.includes(pathOf(d.args).modifier)))
  const [earlier, later] = pairs.find(([, second]) => second && samePlace(second.at, error)) ?? []
  return earlier && later ? [earlier, later] : null
}

const contentOf = ({ block }: Directive): string => JSON.stringify(block, (key, value: unknown) => (key === 'at' ? undefined : value))

export const explainLocation = (
  files: Files,
  error: Message,
  check: (files: Files) => Message | null,
  tree: () => Directive[] | null,
): Explanation | null => {
  const { file, line, message } = error
  const path = /^duplicate location "([\s\S]*)"$/.exec(message)?.[1]
  if (path === undefined || file === null || line === null) return null
  const pair = directivesIn(tree() ?? [])
    .map((d) => pairIn(d.block ?? [], path, error))
    .find((found) => found !== null)
  if (!pair) return null
  const [earlier, later] = pair
  const headsOf = ({ at, args }: Directive) => headsAt(files, at, 'location', (own) => JSON.stringify(own) === JSON.stringify(args))
  const [first] = headsOf(earlier)
  const heads = headsOf(later)
  if (!first || (heads.length === 1 && samePlace(earlier.at, later.at) && heads[0].words[0].start === first.words[0].start)) return null
  const head = heads.find(({ words, end }) => {
    const next = changed(files[file], (text) => blank(text, words[0].start, end))
    return !isSame(check({ ...files, [file]: next }), error)
  })
  if (!head) return null
  const [modifier, other] = [later, earlier].map(({ args }) => pathOf(args).modifier)
  return {
    kind: 'duplicate-location',
    path,
    written: head.read(head.written.join(' ')),
    line,
    file,
    earlier: { ...atOf(earlier, file), written: first.read(first.written.join(' ')) },
    exact: modifier === '=',
    modifier: modifier !== other,
    same: contentOf(earlier) === contentOf(later),
  }
}
