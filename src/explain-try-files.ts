import type { CheckAnswer, Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { isRegex, prefixOf, regexOf } from './explain-advice'
import { KNOWN_INCLUDES, UNREAD, withUnread, withWord } from './explain-resolver'
import { isSame, MAX_CHECKS } from './explain-silent'
import { named } from './explain-ssl'
import { distance } from './explain-variable'
import { directivesIn } from './look-past'

export type TryFilesExplanation = {
  kind: 'try-files'
  cause: 'cycle' | 'no-slash' | 'no-name'
  file: string
  line: number
  value: string
  fixed: string | null
}

type Tried = { directive: Directive; location: Directive | null; server: Directive[] }

const SAME_URI = /^\$(?:(?:document_)?uri|\{(?:document_)?uri\})(?:\/([^?]*).*)?$/is
const SAME_REQUEST = /^\$(?:request_uri|\{request_uri\})$/i
const FILE_WITHOUT_SLASH = /^(?!\w+:\/\/)(?:\.|[a-z\d].*[./])/is

const valueOf = ({ args }: Directive): string => (args.length > 1 ? args[args.length - 1] : '')
const isUnread = (block: Directive[]): boolean => named(block, UNREAD).length > 0
const namesOf = (server: Directive[]): string[] =>
  named(server, 'location').flatMap(({ args: [name = ''] }) => (name.startsWith('@') ? [name] : []))

const triedIn = (block: Directive[], server: Directive[], location: Directive | null = null): Tried[] => [
  ...named(block, 'try_files').map((directive) => ({ directive, location, server })),
  ...named(block, 'location').flatMap((inner) => triedIn(inner.block ?? [], server, inner)),
]

const isReached = ({ location, server }: Tried): boolean =>
  location !== null || !named(server, 'location').some(({ args }) => prefixOf(args) === '/')

const comesBack = ({ directive, location, server }: Tried): boolean => {
  const value = valueOf(directive)
  const [whole, rest = ''] = SAME_URI.exec(value) ?? []
  if (whole === undefined && !SAME_REQUEST.test(value)) return false
  if (location?.args[0]?.startsWith('@') || named(location?.block ?? [], 'rewrite').length > 0) return false
  if (!value.includes('/')) return true
  const others = directivesIn(server).filter((d) => d.name === 'location' && d !== location && isRegex(d))
  return !(rest && isUnread(server)) && !others.some(({ args }) => regexOf(args)?.test(`/x/${rest}`) ?? true)
}

const causeOf = (tried: Tried[]): TryFilesExplanation['cause'] | null => {
  const value = valueOf(tried[0].directive)
  if (value.startsWith('@')) {
    const isMissing = tried.every(({ server }) => !isUnread(server) && !namesOf(server).includes(value))
    return isMissing && !value.includes('$') ? 'no-name' : null
  }
  if (FILE_WITHOUT_SLASH.test(value)) return 'no-slash'
  return tried.some(comesBack) ? 'cycle' : null
}

const editOf = (cause: TryFilesExplanation['cause'], tried: Tried[]): ((word: string) => string) | null => {
  if (cause === 'cycle') return (word) => `${word} =404`
  if (cause === 'no-slash') return (word) => word.replace(/^["']?/, '$&/')
  const value = valueOf(tried[0].directive)
  const near = new Set(
    tried.flatMap(({ server }) => namesOf(server)).filter((name) => distance(value, name) <= Math.min(2, value.length - 3)),
  )
  const [name] = near
  return near.size === 1 && tried.every(({ server }) => namesOf(server).includes(name)) ? (word) => word.replace(value, () => name) : null
}

export const explainTryFiles = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  check: (files: Files) => Message | null,
  treeIn: (files: Files) => Directive[] | null,
): TryFilesExplanation[] => {
  let checks = 0
  const fixOf = (cause: TryFilesExplanation['cause'], tried: Tried[]): string | null => {
    const edit = editOf(cause, tried)
    const fix = edit && withWord(files, tried[0].directive, edit, (words) => words[words.length - 1])
    if (!fix || checks >= MAX_CHECKS) return null
    checks++
    const left = check(fix.next)
    return !left || isSame(left, error) ? fix.fixed : null
  }

  const groups = new Map<string, Tried[]>()
  const all = named(treeIn(withUnread(files, notes, KNOWN_INCLUDES)), 'http')
    .flatMap(({ block }) => named(block, 'server'))
    .flatMap(({ block }) => triedIn(block ?? [], block ?? []))
  for (const tried of all.filter(isReached)) {
    const key = JSON.stringify([tried.directive.at, tried.directive.args])
    groups.set(key, [...(groups.get(key) ?? []), tried])
  }
  const order = Object.keys(files)
  return [...groups.values()]
    .flatMap((tried) => {
      const { directive } = tried[0]
      const { file, line } = directive.at
      const cause = causeOf(tried)
      if (cause === null || file === null || line === null || (error && samePlace(error, directive.at))) return []
      return [{ kind: 'try-files' as const, cause, file, line, value: valueOf(directive), fix: () => fixOf(cause, tried) }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
    .map(({ fix, ...one }) => ({ ...one, fixed: fix() }))
}
