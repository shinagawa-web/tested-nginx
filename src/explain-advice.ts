import type { Directive, Message, NginxDirective } from '@shinagawa-web/twinx-engine'
import { droppedOf, samePlace } from './check-view'
import type { At } from './explain'
import { CONTEXTS } from './look-past'

type Holder = 'location' | 'server' | 'if'

export type AdviceExplanation = {
  kind: 'dropped'
  directive: string
  block: Holder
  dropped: (At & { name: string })[]
  fix: 'merge' | 'repeat'
  file: string | null
  line: number | null
}

type Use = { block: string; canMerge: boolean }
type Group = { directive: string; at: Message; dropped: Map<string, At & { name: string }> }

const isHolder = (name: string): name is Holder => name === 'location' || name === 'server' || name === 'if'

const namesIn = (block: Directive[], directive: string): string[] =>
  block.filter((d) => d.name === directive).map((d) => (d.args[0] ?? '').toLowerCase())

const setsAgain = (block: Directive[], directive: string, above: string[]): boolean => {
  const own = namesIn(block, directive)
  if (own.some((name) => above.includes(name))) return true
  return block.some((d) => d.block && CONTEXTS.has(d.name) && setsAgain(d.block, directive, [...above, ...own]))
}

const usesOf = (tree: Directive[], directive: string, at: Message, above: string[] = []): Use[] => {
  const known = [...above, ...namesIn(tree, directive)]
  return tree.flatMap(({ name, block }) => {
    if (!block || !CONTEXTS.has(name)) return []
    const inner = usesOf(block, directive, at, known)
    if (!block.some((d) => d.name === directive && samePlace(d.at, at))) return inner
    const canMerge = !block.some((d) => d.name === `${directive}_inherit`) && !setsAgain(block, directive, known)
    return [{ block: name, canMerge }, ...inner]
  })
}

export const explainAdvice = (advice: Message[], tree: Directive[] | null, directives: () => NginxDirective[]): AdviceExplanation[] => {
  const groups = new Map<string, Group>()
  for (const at of advice) {
    const found = droppedOf(at)
    if (!found) continue
    const { directive, name, file, line } = found
    const key = JSON.stringify([directive, at.file, at.line])
    const group = groups.get(key) ?? { directive, at, dropped: new Map() }
    group.dropped.set(JSON.stringify([name, file, line]), { name, line, file: file === at.file ? null : file })
    groups.set(key, group)
  }
  if (!tree || groups.size === 0) return []
  const known = new Set(directives().map((d) => d.name))
  return [...groups.values()].flatMap(({ directive, at, dropped }): AdviceExplanation[] => {
    const uses = usesOf(tree, directive, at)
    const block = uses[0]?.block ?? ''
    if (!isHolder(block) || uses.some((use) => use.block !== block)) return []
    const fix = known.has(`${directive}_inherit`) && uses.every((use) => use.canMerge) ? 'merge' : 'repeat'
    return [{ kind: 'dropped', directive, block, dropped: [...dropped.values()], fix, file: at.file, line: at.line }]
  })
}
