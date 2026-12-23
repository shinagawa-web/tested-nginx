import type { CheckAnswer, Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { noteOf } from './check-view'
import { lineAt } from './explain'
import { headsAt, readOf } from './explain-advice'
import { isSame, MAX_CHECKS } from './explain-silent'
import { changed, CONTEXTS, latin1, statementsOf } from './look-past'

export type ResolverExplanation = {
  kind: 'no-resolver'
  cause: 'local' | 'port' | 'name'
  file: string
  line: number
  host: string
  fixed: string | null
  add: string | null
}

type Target = { scheme: string; host: string; port: string | null; hasPort: boolean; hasVariable: boolean }
type Pass = Target & { directive: Directive; around: Directive[][] }
type Range = { start: number; end: number }
type Fix = Pick<ResolverExplanation, 'fixed' | 'add'>

export const UNREAD = 'unread'
export const KNOWN_INCLUDES =
  /(?:^|\/)(?:mime\.types|(?:fastcgi|uwsgi|scgi|proxy)_params|fastcgi\.conf|koi-utf|koi-win|win-utf|options-ssl-nginx\.conf)$/
const URL = /^(?:(\w+):\/\/)?([^/:?#$@[\]{}"'\\]+)(?::(\d+|\$\w+|\$\{\w+\}))?(?=[/?$]|$)/
export const STARTS_AFTER_HOST = /^\$(?:\{(?:request_uri|uri|document_uri|is_args)\}|(?:request_uri|uri|document_uri|is_args)(?!\w))/i
const PORT = /^(["']?\w+:\/\/[^:]+):(?:\d+|\$\w+|\$\{\w+\})/
const PATH_WITHOUT_VARIABLE = /^\w+:\/\/[^/?$]+[/?][^$]*$/
const IP = /^\d+(?:\.\d+){3}$/
const NO_FIX: Fix = { fixed: null, add: null }

const targetOf = ({ name, args: [url = ''] }: Directive): Target | null => {
  const [whole, given = '', host, written] = URL.exec(url) ?? []
  if (whole === undefined || host.toLowerCase() === 'unix') return null
  const rest = url.slice(whole.length)
  if (written === undefined && rest.startsWith('$') && !STARTS_AFTER_HOST.test(rest)) return null
  const scheme = given.toLowerCase()
  const usual = /^(?:https|grpcs)$/.test(scheme) ? '443' : /^(?:http|grpc)$/.test(scheme) || name === 'grpc_pass' ? '80' : null
  return { scheme, host, port: written ?? usual, hasPort: written !== undefined, hasVariable: url.includes('$') }
}

const passesIn = (block: Directive[], outer: Directive[][] = []): Pass[] => {
  const around = [...outer, block]
  return block.flatMap((directive) => {
    if (directive.block) return CONTEXTS.has(directive.name) ? passesIn(directive.block, around) : []
    const target = directive.name.endsWith('_pass') ? targetOf(directive) : null
    return target ? [{ ...target, directive, around }] : []
  })
}

const isHost = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

export const withUnread = (files: Files, notes: Message[], holdsNone: RegExp): Files => {
  const next = { ...files }
  for (const at of notes) {
    const note = noteOf(at)
    const path = note.kind === 'include-not-given' ? note.path : note.kind === 'include-no-match' ? note.pattern : null
    if (path === null || holdsNone.test(path)) continue
    for (const { file, words } of headsAt(next, at, 'include', (args) => args[0] === path).reverse())
      next[file] = changed(next[file], (text) => text.slice(0, words[0].start) + UNREAD + text.slice(words[0].end))
  }
  return next
}

const withAdded = (files: Files, { file, line }: Directive['at'], add: string): Files | null => {
  if (file === null || !Object.hasOwn(files, file)) return null
  const given = files[file]
  const inside = statementsOf(readOf(given)[0]).find((s) => s.name === 'http' && s.line === line && s.within.length === 0)?.inside
  if (!inside) return null
  const written = typeof given === 'string' ? add : latin1(new TextEncoder().encode(add))
  return { ...files, [file]: changed(given, (text) => `${text.slice(0, inside)} ${written} ${text.slice(inside)}`) }
}

export const withWord = (
  files: Files,
  { name, at, args }: Directive,
  edit: (word: string) => string,
  rangeOf: (words: Range[], end: number) => Range = (words) => words[1],
): { next: Files; fixed: string } | null => {
  const [head, ...others] = headsAt(files, at, name, (own) => JSON.stringify(own) === JSON.stringify(args))
  if (!head || others.length > 0) return null
  const { file, words, read } = head
  const { start, end } = rangeOf(words, head.end)
  const next = changed(files[file], (text) => text.slice(0, start) + edit(text.slice(start, end)) + text.slice(end))
  const [text] = readOf(next)
  if (lineAt(text, start) !== at.line) return null
  return { next: { ...files, [file]: next }, fixed: read(text.split('\n')[at.line - 1].trim()) }
}

export const explainResolver = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  check: (files: Files) => Message | null,
  treeIn: (files: Files) => Directive[] | null,
): ResolverExplanation[] => {
  let checks = 0
  const fixOf = ({ directive, host, port, hasPort }: Pass, cause: ResolverExplanation['cause'], http: Directive, passes: Pass[]): Fix => {
    if (cause === 'port' && PATH_WITHOUT_VARIABLE.test(directive.args[0].replace(PORT, '$1'))) return NO_FIX
    const isAdded = cause === 'name'
    if (isAdded && (port?.startsWith('$') || passes.some((p) => isHost(p.host, host) && p.port !== port))) return NO_FIX
    const add = isAdded ? `upstream ${host} { server ${host}:${port}; }` : null
    const edit = (word: string) => (cause === 'local' ? word.replace(/localhost/i, '127.0.0.1') : word.replace(PORT, '$1'))
    const edited = cause === 'local' || hasPort ? withWord(files, directive, edit) : { next: files, fixed: null }
    const next = edited && (add === null ? edited.next : withAdded(edited.next, http.at, add))
    if (!next || checks >= MAX_CHECKS) return NO_FIX
    checks++
    const left = check(next)
    return left && !isSame(left, error) ? NO_FIX : { fixed: edited.fixed, add }
  }

  const order = Object.keys(files)
  const seen = new Set<string>()
  return (treeIn(withUnread(files, notes, KNOWN_INCLUDES)) ?? [])
    .filter(({ name }) => name === 'http')
    .flatMap((http) => {
      const block = http.block ?? []
      const passes = passesIn(block)
      const upstreams = block.filter(({ name }) => name === 'upstream').map(({ args }) => args[0] ?? '')
      return passes.flatMap((pass) => {
        const { directive, around, scheme, host, port, hasPort, hasVariable } = pass
        const { name, args, at } = directive
        const { file, line } = at
        if (name !== 'proxy_pass' || !hasVariable || !/^https?$/.test(scheme) || IP.test(host) || file === null || line === null) return []
        if (around.some((inside) => inside.some((d) => d.name === 'resolver' || d.name === UNREAD))) return []
        const isUpstream = upstreams.some((own) => isHost(own, host))
        const isMade = passes.some(
          (p) => !p.hasVariable && p.port !== null && isHost(p.host, host) && (port?.startsWith('$') || p.port === port),
        )
        if (isUpstream ? !hasPort : isMade) return []
        const key = JSON.stringify([at, args])
        if (seen.has(key)) return []
        seen.add(key)
        const cause = isUpstream ? ('port' as const) : isHost(host, 'localhost') ? ('local' as const) : ('name' as const)
        return [{ kind: 'no-resolver' as const, cause, file, line, host, fix: () => fixOf(pass, cause, http, passes) }]
      })
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
    .map(({ fix, ...one }) => ({ ...one, ...fix() }))
}
