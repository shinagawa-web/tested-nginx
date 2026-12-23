import type { CheckAnswer, Directive, Files, Message, NginxDirective } from '@shinagawa-web/twinx-engine'
import { droppedOf, samePlace, type Slash, slashOf } from './check-view'
import { type At, fromLatin1 } from './explain'
import { isSame, MAX_CHECKS } from './explain-silent'
import { changed, CONTEXTS, headOf, latin1, statementsOf } from './look-past'

type Holder = 'location' | 'server' | 'if'

export type DroppedExplanation = {
  kind: 'dropped'
  directive: string
  block: Holder
  dropped: (At & { name: string })[]
  fix: 'merge' | 'repeat'
  file: string | null
  line: number | null
}

export type SlashExplanation = {
  kind: 'slash'
  cause: 'url' | 'location'
  location: string
  url: string
  request: string
  sent: string
  fix: At & { kind: 'location' | 'url' | 'exact'; from: string; to: string; sent: string; redirects: boolean }
  file: string | null
  line: number | null
}

export type AdviceExplanation = DroppedExplanation | SlashExplanation

type Use = { block: string; canMerge: boolean }
type Group = { directive: string; at: Message; dropped: Map<string, At & { name: string }> }

const isHolder = (name: string): name is Holder => name === 'location' || name === 'server' || name === 'if'

const namesIn = (block: Directive[], directive: string): string[] =>
  block.filter((d) => d.name === directive).map((d) => (d.args[0] ?? '').toLowerCase())

const isSetInside = (block: Directive[], directive: string): boolean =>
  block.some((d) => d.block && CONTEXTS.has(d.name) && (namesIn(d.block, directive).length > 0 || isSetInside(d.block, directive)))

const usesOf = (tree: Directive[], directive: string, at: Message, above: string[] = []): Use[] => {
  const known = [...above, ...namesIn(tree, directive)]
  return tree.flatMap(({ name, block }) => {
    if (!block || !CONTEXTS.has(name)) return []
    const inner = usesOf(block, directive, at, known)
    if (!block.some((d) => d.name === directive && samePlace(d.at, at))) return inner
    const canMerge =
      !block.some((d) => d.name === `${directive}_inherit`) &&
      !namesIn(block, directive).some((name) => known.includes(name)) &&
      !isSetInside(block, directive)
    return [{ block: name, canMerge }, ...inner]
  })
}

export const explainAdvice = (advice: Message[], tree: Directive[] | null, directives: () => NginxDirective[]): DroppedExplanation[] => {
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
  return [...groups.values()].flatMap(({ directive, at, dropped }): DroppedExplanation[] => {
    const uses = usesOf(tree, directive, at)
    const block = uses[0]?.block ?? ''
    if (!isHolder(block) || uses.some((use) => use.block !== block)) return []
    const fix = known.has(`${directive}_inherit`) && uses.every((use) => use.canMerge) ? 'merge' : 'repeat'
    return [{ kind: 'dropped', directive, block, dropped: [...dropped.values()], fix, file: at.file, line: at.line }]
  })
}

const prefixOf = ([first = '', second]: string[]): string | null => {
  if (second !== undefined) return first === '^~' ? second : null
  return /^[=~@]/.test(first) ? null : first.replace(/^\^~/, '')
}

const isExact = (args: string[], path: string): boolean =>
  args.length === 1 ? args[0] === `=${path}` : args[0] === '=' && args[1] === path

const holdersOf = (tree: Directive[], slash: Slash): Directive[][] => [
  ...(tree.some((d) => d.name === 'location' && samePlace(d.at, slash) && prefixOf(d.args) === slash.location) ? [tree] : []),
  ...tree.flatMap((d) => (d.block && CONTEXTS.has(d.name) ? holdersOf(d.block, slash) : [])),
]

const hasLocation = (block: Directive[], is: (args: string[]) => boolean): boolean => block.some((d) => d.name === 'location' && is(d.args))

const pathOf = (url: string): string => url.replace(/^https?:\/\/(?:unix:[^:]*:|[^/?]*)/, '')

const isFalse = (slash: Slash, holders: Directive[][]): boolean =>
  pathOf(slash.url).includes('?') ||
  (!slash.location.endsWith('/') &&
    holders.length > 0 &&
    holders.every((block) => hasLocation(block, (args) => prefixOf(args) === `${slash.location}/`)))

const valueOf = (word: string): string => word.replace(/^(["'])([\s\S]*)\1$/, '$2').replace(/\\(["'\\])/g, '$1')

const withSlash = (word: string): string => (/^["']/.test(word) ? `${word.slice(0, -1)}/${word.slice(-1)}` : `${word}/`)

type Edit = { from: string; to: string; apply: (text: string) => string }

const editsOf = (text: string, line: number, kind: SlashExplanation['fix']['kind'], isIt: (args: string[]) => boolean): Edit[] =>
  statementsOf(text).flatMap((s) => {
    if (s.line !== line || s.name !== (kind === 'url' ? 'proxy_pass' : 'location')) return []
    const { words } = headOf(text, s.start)
    const written = words.map(({ start, end }) => text.slice(start, end))
    if (!isIt(written.slice(1).map(valueOf))) return []
    const i = kind === 'exact' ? 1 : words.length - 1
    const exact = words.length > 2 ? '=' : `= ${written[1].replace(/^(["']?)\^~/, '$1')}`
    const word = kind === 'exact' ? exact : withSlash(written[i])
    const end = kind === 'url' ? ';' : ' {'
    return [
      {
        from: written.join(' ') + end,
        to: written.map((w, n) => (n === i ? word : w)).join(' ') + end,
        apply: (whole) => whole.slice(0, words[i].start) + word + whole.slice(words[i].end),
      },
    ]
  })

export const explainSlashes = (
  files: Files,
  { advice, error }: Pick<CheckAnswer, 'advice' | 'error'>,
  tree: Directive[],
  check: (files: Files) => Pick<CheckAnswer, 'advice' | 'error'>,
): { advice: Message[]; explanations: SlashExplanation[] } => {
  const tried: Message[] = []
  const explanations: SlashExplanation[] = []
  let checks = 0
  const isFixed = (next: Files, at: Message): boolean => {
    if (++checks > MAX_CHECKS) return false
    const after = check(next)
    return isSame(after.error, error) && after.advice.every((m) => !slashOf(m) || (!isSame(m, at) && advice.some((a) => isSame(a, m))))
  }
  const kept = advice.filter((at) => {
    const slash = slashOf(at)
    if (!slash) return true
    const { location, url, request, sent } = slash
    const holders = holdersOf(tree, slash)
    if (isFalse(slash, holders)) return false
    if (holders.length === 0 || location === '' || tried.some((m) => isSame(m, at))) return true
    tried.push(at)
    const path = pathOf(url)
    const cause = location.endsWith('/') ? 'location' : 'url'
    const kind = cause === 'url' ? 'location' : /\.[a-z][^/]*$/i.test(path) ? 'exact' : 'url'
    const { file, line } = kind === 'url' ? at : slash
    if (file === null || line === null || !Object.hasOwn(files, file)) return true
    const given = files[file]
    const [text, read] = typeof given === 'string' ? [given, (s: string) => s] : [latin1(given), fromLatin1]
    const isIt = (args: string[]) => (kind === 'url' ? read(args[0] ?? '') === url : prefixOf(args.map(read)) === location)
    const edit = editsOf(text, line, kind, isIt).find(({ apply }) => isFixed({ ...files, [file]: changed(given, apply) }, at))
    if (!edit) return true
    explanations.push({
      kind: 'slash',
      cause,
      location,
      url,
      request,
      sent,
      fix: {
        kind,
        line,
        file: file === at.file ? null : file,
        from: read(edit.from),
        to: read(edit.to),
        sent: { location: `${path}x`, url: `${path}/x`, exact: path }[kind],
        redirects: kind === 'location' && !holders.some((block) => hasLocation(block, (args) => isExact(args, location))),
      },
      file: at.file,
      line: at.line,
    })
    return true
  })
  return { advice: kept, explanations }
}
