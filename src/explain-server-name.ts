import type { Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { HOST, isSwallowed, type NameExplanation } from './explain-names'
import { withWord } from './explain-resolver'
import { isSame, MAX_CHECKS, type SilentSemicolon } from './explain-silent'
import { named } from './explain-ssl'

export type ServerNameExplanation = {
  kind: 'server-name'
  cause: 'port' | 'comma'
  file: string
  line: number
  name: string
  bare: string
  fixed: string | null
}

const PORT = /:\d+$/

const partsOf = (word: string): string[] =>
  word
    .replace(/^(["'])(.*)\1$/, '$2')
    .split(',')
    .filter((part) => part !== '')
    .map((part) => part.replace(PORT, ''))

const isWrong = (name: string): boolean => (name.includes(',') || PORT.test(name)) && partsOf(name).every((part) => HOST.test(part))

const withoutFaults = ({ args }: Directive, server: Directive[], text: string): string => {
  const names = named(server, 'server_name').flatMap((d) => d.args)
  const taken = new Set(names.filter((name) => !isWrong(name)).map((name) => name.toLowerCase()))
  const isNew = (name: string): boolean => !taken.has(name.toLowerCase()) && taken.add(name.toLowerCase()).size > 0
  return text
    .split(/\s+/)
    .flatMap((word, i) => {
      if (!isWrong(args[i])) return [word]
      const bare = partsOf(args[i])
      return partsOf(word).filter((_, n) => isNew(bare[n]))
    })
    .join(' ')
}

export const explainServerName = (
  files: Files,
  error: Message | null,
  explained: NameExplanation[],
  silent: SilentSemicolon[],
  check: (files: Files) => Message | null,
  tree: Directive[],
): ServerNameExplanation[] => {
  let checks = 0
  const fixOf = (directive: Directive, server: Directive[]): string | null => {
    const { args } = directive
    const isOneLine = (text: string) => !text.includes('\n') && text.split(/\s+/).length === args.length
    const fix = withWord(
      files,
      directive,
      (text) => (isOneLine(text) ? withoutFaults(directive, server, text) : ''),
      (words) => ({ start: words[1].start, end: words[words.length - 1].end }),
    )
    if (!fix || /server_name\s*;/.test(fix.fixed) || checks >= MAX_CHECKS) return null
    checks++
    const left = check(fix.next)
    return !left || isSame(left, error) ? fix.fixed : null
  }

  const servers = named(tree, 'http').flatMap(({ block }) => named(block, 'server').map((server) => server.block ?? []))
  const directives = servers.flatMap((server) => named(server, 'server_name'))
  const order = Object.keys(files)
  const seen = new Set<string>()
  return servers
    .flatMap((server) =>
      named(server, 'server_name').flatMap((directive) => {
        const { at, args } = directive
        const { file, line } = at
        const name = args.find((one) => isWrong(one) && partsOf(one).length > 0)
        const key = JSON.stringify([at, args])
        if (name === undefined || file === null || line === null || seen.has(key) || (error && samePlace(error, at))) return []
        if (explained.some((e) => samePlace(e, at)) || isSwallowed(at, silent, directives)) return []
        seen.add(key)
        const cause = name.includes(',') ? ('comma' as const) : ('port' as const)
        const bare = partsOf(name).join(' ')
        return [{ kind: 'server-name' as const, cause, file, line, name, bare, fix: () => fixOf(directive, server) }]
      }),
    )
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
    .map(({ fix, ...one }) => ({ ...one, fixed: fix() }))
}
