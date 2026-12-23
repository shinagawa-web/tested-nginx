import type { Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { lineAt } from './explain'
import { headsAt, isExact, prefixOf, readOf, withSlash } from './explain-advice'
import { isSame, MAX_CHECKS } from './explain-silent'
import { changed, CONTEXTS, directivesIn } from './look-past'

export type AliasExplanation = {
  kind: 'alias'
  cause: 'above' | 'joined'
  file: string
  line: number
  location: string
  alias: string
  request: string
  path: string
  fixed: string | null
  redirect: string | null
}

type Pair = { location: Directive; alias: Directive; server: Directive[] }
type Fix = { fixed: string; word: string }

const ENDS_IN_VARIABLE = /\$(?:\w+|\{\w+\})$/
export const NAMES_A_FILE = /\.[a-z0-9]{1,5}$/i

const pairsIn = (tree: Directive[], server = tree): Pair[] =>
  tree.flatMap((location) => {
    const { name, block } = location
    if (!block || !CONTEXTS.has(name)) return []
    const alias = name === 'location' ? block.find((d) => d.name === 'alias') : undefined
    const isAnswered = block.some((d) => d.name === 'return' || d.name.endsWith('_pass'))
    return [...(alias && !isAnswered ? [{ location, alias, server }] : []), ...pairsIn(block, name === 'server' ? block : server)]
  })

const causeOf = (location: string, alias: string): AliasExplanation['cause'] | null => {
  if (!location.startsWith('/') || location.endsWith('/') === alias.endsWith('/')) return null
  if (alias.endsWith('/')) return location.endsWith('.') || /^\/+$/.test(alias) ? null : 'above'
  return ENDS_IN_VARIABLE.test(alias) || NAMES_A_FILE.test(alias) ? null : 'joined'
}

const isClosed = (block: Directive[]): boolean =>
  block.some(({ name }) => name === 'internal') ||
  (block.some(({ name, args }) => name === 'deny' && args[0] === 'all') && !block.some(({ name }) => name === 'allow'))

const folderAbove = (alias: string): string => {
  const [, above, last] = /^([\s\S]*\/)?([^/]*)\/$/.exec(alias) ?? []
  return above === undefined || /^\.{0,2}$|\$/.test(last) ? `${alias}../` : above
}

const withoutSlash = (word: string): string => word.replace(/\/+(["']?)$/, '$1')

export const explainAlias = (
  files: Files,
  error: Message | null,
  check: (files: Files) => Message | null,
  tree: Directive[],
): AliasExplanation[] => {
  let checks = 0
  const fixOf = ({ name, at, args }: Directive, edit: (word: string) => string): Fix | null => {
    const [head, ...others] = headsAt(files, at, name, (own) => JSON.stringify(own) === JSON.stringify(args))
    if (!head || others.length > 0 || checks >= MAX_CHECKS) return null
    const { file, words, written, read } = head
    const { start, end } = words[words.length - 1]
    const next = changed(files[file], (text) => text.slice(0, start) + edit(text.slice(start, end)) + text.slice(end))
    const [text] = readOf(next)
    if (lineAt(text, start) !== at.line) return null
    checks++
    const left = check({ ...files, [file]: next })
    if (left && !isSame(left, error)) return null
    return { fixed: read(text.split('\n')[at.line - 1].trim()), word: read(written[written.length - 1]) }
  }

  const groups = new Map<string, Pair & { servers: Directive[][] }>()
  for (const pair of pairsIn(tree)) {
    const key = JSON.stringify([pair.location.at, pair.location.args, pair.alias.at, pair.alias.args])
    const group = groups.get(key)
    if (group) group.servers.push(pair.server)
    else groups.set(key, { ...pair, servers: [pair.server] })
  }
  const order = Object.keys(files)
  const found = [...groups.values()].flatMap(({ location: d, alias: a, servers }) => {
    const location = prefixOf(d.args)
    const alias = a.args[0]
    const cause = location === null || alias === undefined ? null : causeOf(location, alias)
    if (location === null || cause === null) return []
    const own = { kind: 'alias' as const, cause, location, alias }
    const explain = (
      { at }: Directive,
      rest: Pick<AliasExplanation, 'request' | 'path'>,
      fix: () => (Omit<Fix, 'word'> & { redirect: string | null }) | null,
    ) => (at.file === null || at.line === null ? [] : [{ ...own, file: at.file, line: at.line, ...rest, fix }])
    if (cause === 'joined')
      return explain(a, { request: `${location}x.html`, path: `${alias}x.html` }, () => {
        const fix = fixOf(a, withSlash)
        return fix && { fixed: fix.fixed, redirect: null }
      })
    const request = `${location}../`
    const locations = servers.map((server) => directivesIn(server).filter(({ name }) => name === 'location'))
    const isCovered = (all: Directive[]) =>
      all.some(({ args }) => {
        const prefix = prefixOf(args)
        return prefix !== null && prefix.length > location.length && request.startsWith(prefix)
      })
    if (locations.every(isCovered) || isClosed(d.block ?? [])) return []
    const all = locations.flat()
    const hasSlashed = all.some(({ args }) => prefixOf(args) === `${location}/`)
    const hasExact = all.some(({ args }) => isExact(args, location))
    return explain(hasSlashed ? a : d, { request, path: folderAbove(alias) }, () => {
      const fix = hasSlashed ? fixOf(a, withoutSlash) : fixOf(d, withSlash)
      if (!fix) return null
      const word = fix.word.replace(/^(["']?)\^~/, '$1')
      const redirect = hasSlashed || hasExact || word.includes('$') ? null : `location = ${word} { return 301 ${withSlash(word)}; }`
      return { fixed: fix.fixed, redirect }
    })
  })
  return found
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
    .map(({ fix, ...one }) => ({ ...one, ...(fix() ?? { fixed: null, redirect: null }) }))
}
