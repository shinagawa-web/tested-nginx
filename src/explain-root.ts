import type { CheckAnswer, Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { prefixOf } from './explain-advice'
import { NAMES_A_FILE } from './explain-alias'
import { KNOWN_INCLUDES, UNREAD, withUnread, withWord } from './explain-resolver'
import { isSame, MAX_CHECKS } from './explain-silent'
import { named } from './explain-ssl'

export type RootExplanation = {
  kind: 'root'
  file: string
  line: number
  location: string
  root: string
  request: string
  path: string
  fixed: string | null
}

type Rooted = { directive: Directive; location: Directive | null }

const ANSWERS_OTHERWISE = /^(?:return|alias|rewrite|\w+_pass)$/
const SAME_PATH = /^(?:\$(?:uri|document_uri)(?!\w)|\$\{(?:uri|document_uri)\}|=|@)/

const withoutSlash = (path: string): string => path.replace(/\/+$/, '')
const isExact = ([first = '']: string[]): boolean => first.startsWith('=')
const pathOf = (args: string[]): string | null => (isExact(args) ? (args[1] ?? args[0].slice(1)) : prefixOf(args))
const keyOf = ({ at, args }: Directive): string => JSON.stringify([at, args])
const rootOf = ({ args: [root = ''] }: Directive): string => withoutSlash(root)

const rootsIn = (block: Directive[], location: Directive | null = null): Rooted[] => [
  ...named(block, 'root').map((directive) => ({ directive, location })),
  ...named(block, 'location').flatMap((inner) => rootsIn(inner.block ?? [], inner)),
]

const isAnsweredOtherwise = (block: Directive[]): boolean =>
  block.some(
    ({ name, args }) =>
      name === UNREAD || ANSWERS_OTHERWISE.test(name) || (name === 'try_files' && args.some((value) => !SAME_PATH.test(value))),
  )

const repeatedIn = ({ directive, location }: Rooted): string | null => {
  const path = withoutSlash((location && pathOf(location.args)) ?? '')
  const isRepeated = path.startsWith('/') && rootOf(directive).endsWith(path)
  return isRepeated && !isAnsweredOtherwise(location?.block ?? []) ? path : null
}

const without = (path: string, word: string): string => {
  const [, open, root, close] = /^(["']?)([\s\S]*?)\/*(["']?)$/.exec(word) ?? []
  const above = root.split('/').slice(0, 1 - path.split('/').length)
  return `${open}${withoutSlash(above.join('/')) || '/'}${close}`
}

export const explainRoot = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  check: (files: Files) => Message | null,
  treeIn: (files: Files) => Directive[] | null,
): RootExplanation[] => {
  let checks = 0
  const fixOf = (directive: Directive, path: string): string | null => {
    const fix = withWord(files, directive, (word) => without(path, word))
    if (!fix || checks >= MAX_CHECKS) return null
    checks++
    const left = check(fix.next)
    return !left || isSame(left, error) ? fix.fixed : null
  }

  const all = named(treeIn(withUnread(files, notes, KNOWN_INCLUDES)), 'http')
    .flatMap(({ block }) => named(block, 'server'))
    .flatMap(({ block }) => rootsIn(block ?? []))
  const order = Object.keys(files)
  const seen = new Set<string>()
  return all
    .flatMap((rooted) => {
      const { directive, location } = rooted
      const { file, line } = directive.at
      const path = repeatedIn(rooted)
      if (path === null || !location || file === null || line === null || (error && samePlace(error, directive.at))) return []
      const key = JSON.stringify([keyOf(directive), location.args])
      if (seen.has(key)) return []
      seen.add(key)
      const own = pathOf(location.args) ?? path
      const request = isExact(location.args) || NAMES_A_FILE.test(own) ? own : `${path}/x.html`
      const isShared = all.some((other) => keyOf(other.directive) === keyOf(directive) && repeatedIn(other) !== path)
      const fix = () => (isShared ? null : fixOf(directive, path))
      const root = directive.args[0]
      return [{ kind: 'root' as const, file, line, location: own, root, request, path: rootOf(directive) + request, fix }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
    .map(({ fix, ...one }) => ({ ...one, fixed: fix() }))
}
