import type { Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import type { Explanation } from './explain'
import { headsAt } from './explain-advice'
import { textOf, unclosedBlock } from './explain-by-text'
import { pathOf } from './explain-location'
import { holdersOf } from './explain-parameter'
import { changed } from './look-past'

export type NestedExplanation = {
  kind: 'nested-location'
  cause: 'prefix' | 'regex' | 'closed'
  line: number
  file: string
  written: string
  outer: string
  path: string
}

const NESTED = /^location "([\s\S]*)" (?:is outside|cannot be inside the (exact|named)) location "([\s\S]*)"$/

const nameOf = (d: Directive): string => {
  const { modifier, path } = pathOf(d.args)
  return modifier === '@' ? `@${path}` : path
}

const writtenAt = (files: Files, d: Directive): string | null => {
  const [head] = headsAt(files, d.at, d.name, (args) => JSON.stringify(args) === JSON.stringify(d.args))
  return head ? head.read(head.written.join(' ')) : null
}

export const explainNested = (
  files: Files,
  error: Message,
  check: (files: Files) => Message | null,
  tree: () => Directive[] | null,
): Explanation | null => {
  const { file, line, message } = error
  const [, inner, closed, around] = NESTED.exec(message) ?? []
  if (inner === undefined || inner.startsWith('$') || file === null || line === null || !Object.hasOwn(files, file)) return null
  const parsed = tree()
  if (!parsed)
    return unclosedBlock(textOf(files[file]), 'location', { file, line, message }, (change) =>
      check({ ...files, [file]: changed(files[file], change) }),
    )
  const isInner = (d: Directive) => d.name === 'location' && samePlace(d.at, error) && nameOf(d) === inner
  const found = holdersOf(parsed, isInner)
    .map(({ directive, within }) => ({ directive, outer: within.at(-1) }))
    .find(({ outer }) => outer?.name === 'location' && nameOf(outer) === around)
  if (!found?.outer) return null
  const written = writtenAt(files, found.directive)
  const outer = writtenAt(files, found.outer)
  if (written === null || outer === null) return null
  const cause = closed ? 'closed' : pathOf(found.outer.args).modifier.startsWith('~') ? 'regex' : 'prefix'
  return { kind: 'nested-location', cause, line, file, written, outer, path: around }
}
