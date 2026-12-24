import type { Directive, Files, Message, NginxDirective } from '@shinagawa-web/twinx-engine'
import { type Explanation, linesIn } from './explain'
import { readOf } from './explain-advice'
import { hasTopBlock } from './explain-by-text'
import { changed, directivesIn, headOf, latin1, statementsOf } from './look-past'
import { HEADER_VARIABLES, isElsewhere, NGINX_VARIABLES } from './nginx-variables'

type Use = { directive: string; file: string; line: number; start: number; end: number; head: string }

type Captured = { wrap: boolean; fixed: string | null }

export const UNKNOWN_VARIABLE = /^unknown "(\w+)" variable$/
export const useOf = (name: string, flags = 'i') => new RegExp(`\\$(?:${name}(?!\\w)|\\{${name}\\})`, flags)

const MAX_PLACES = 10
const UPPER = /^[A-Z0-9_]+$/
export const SETS = new Set(['set', 'auth_request_set', 'js_set', 'js_var', 'perl_set'])
export const MAPS = new Set(['map', 'geo', 'split_clients'])
const WHOLE_REGEX = /^("\^?|'\^?|\^?)([\s\S]*?)((?<!\\)\$["']?|["']?)$/
const UNKNOWN_IN_IF = /^unknown "\{([1-9])\}" variable$/
const IF_CAPTURE = /^if\s*\(\s*\$[1-9](?!\w)/
const CAPTURE = /\(\?P?<(\w+)>/g

export const definedIn = (directives: Directive[]): string[] =>
  directives.flatMap(({ name, args }) => {
    const words = [name, ...args]
    const set = words.filter((_, i) => i > 0 && SETS.has(words[i - 1]))
    const variables = MAPS.has(name) ? [...set, ...args.slice(-1)] : set
    return [
      ...variables.filter((v) => /^\$\w+$/.test(v)).map((v) => v.slice(1)),
      ...args.flatMap((arg) => [...arg.matchAll(CAPTURE)].map((m) => m[1])),
    ]
  })

export const replaced = (text: string, use: RegExp, name: string): string =>
  text.replace(use, (v) => (v[1] === '{' ? `\${${name}}` : `$${name}`))

const allReplaced = (files: Files, use: RegExp, name: string, except?: Use): Files =>
  Object.fromEntries(
    Object.entries(files).map(([file, given]) => [
      file,
      changed(given, (text) => {
        if (file !== except?.file) return replaced(text, use, name)
        const { start, end } = except
        return replaced(text.slice(0, start), use, name) + text.slice(start, end) + replaced(text.slice(end), use, name)
      }),
    ]),
  )

const wholeCaptured = (files: Files, { file, start, end }: Use, isRight: (files: Files) => boolean): Captured => {
  const [text, read] = readOf(files[file])
  const { words } = headOf(text, start)
  const { start: from, end: to } = words[1]
  const [, before, regex, after] = WHOLE_REGEX.exec(text.slice(from, to)) ?? ['', '', '(', '']
  if (regex.startsWith('(')) return { wrap: false, fixed: null }
  if (regex === '' || /[(|]/.test(regex) || linesIn(text, start, end) > 0) return { wrap: true, fixed: null }
  const fixed = `${text.slice(start, from)}${before}(${regex})${after}${text.slice(to, end).replace(useOf('0', 'g'), () => '$1')}`
  const next = changed(files[file], (given) => given.slice(0, start) + fixed + given.slice(end))
  return { wrap: true, fixed: isRight({ ...files, [file]: next }) ? read(fixed) : null }
}

const useAt = (files: Files, { name, at: { file, line } }: Directive, use: RegExp): Use[] => {
  if (file === null || line === null || !Object.hasOwn(files, file)) return []
  const given = files[file]
  const text = typeof given === 'string' ? given : latin1(given)
  for (const s of statementsOf(text)) {
    const end = s.inside ?? s.end
    const head = text.slice(s.start, end)
    if (s.name === name && s.line === line && use.test(head)) return [{ directive: name, file, line, start: s.start, end, head }]
  }
  return []
}

export const distance = (a: string, b: string): number => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]
}

const joinedWith = (name: string, rest: string): { written: string; name: string }[] => {
  const parts = /^(?:-\w+)*/.exec(rest)?.[0].split('-').slice(1) ?? []
  return parts.map((_, i) => [name, ...parts.slice(0, parts.length - i)]).map((all) => ({ written: all.join('-'), name: all.join('_') }))
}

const bracesInIf = (files: Files, main: string, number: string, tree: Directive[]): Explanation | null => {
  const use = new RegExp(`^if\\s*\\(\\s*\\$\\{${number}\\}`)
  const used = directivesIn(tree)
    .filter((d) => d.name === 'if')
    .flatMap((d) => useAt(files, d, use))[0]
  if (!used) return null
  const { directive, line, file } = used
  return {
    kind: 'unknown-variable',
    written: `\${${number}}`,
    directive,
    line,
    file: file === main ? null : file,
    cause: 'in-if',
    suggestion: null,
  }
}

export const explainVariable = (
  files: Files,
  main: string,
  { message }: Message,
  check: (files: Files) => Message | null,
  directives: () => NginxDirective[],
  tree: () => Directive[] | null,
): Explanation | null => {
  const inIf = UNKNOWN_IN_IF.exec(message)?.[1]
  if (inIf) return bracesInIf(files, main, inIf, tree() ?? [])
  const name = UNKNOWN_VARIABLE.exec(message)?.[1].toLowerCase()
  if (!name || NGINX_VARIABLES.has(name) || !hasTopBlock(files)) return null
  const all = directivesIn(tree() ?? [])
  const defined = definedIn(all)
  if (defined.some((v) => v.toLowerCase() === name)) return null
  const use = useOf(name)
  const everyUse = useOf(name, 'gi')
  const isRead = new Set(directives().map((d) => d.name))
  const isName = (word: string) => word.toLowerCase() === `$${name}`
  if (all.some((d) => !isRead.has(d.name) && [...d.args, ...(d.block ?? []).map((entry) => entry.name)].some(isName))) return null

  const isNumber = /^[1-9]$/.test(name)
  const inBraces = `\${${name}}`
  const isRefused = (d: Directive, arg: string) => !isNumber || d.name === 'if' || d.name === 'log_format' || arg.includes(inBraces)
  const used = all
    .filter((d) => d.args.some((arg) => use.test(arg) && isRefused(d, arg)))
    .slice(0, MAX_PLACES)
    .flatMap((d) => useAt(files, d, use))
    .find((u) => check(allReplaced(files, everyUse, 'hostname', u))?.message === message)
  const match = used && use.exec(used.head)
  if (!match) return null
  const [written] = match
  const place = { directive: used.directive, line: used.line, file: used.file === main ? null : used.file }
  if (used.directive === 'log_format' && /^[1-9]/.test(name))
    return { kind: 'unknown-variable', written, ...place, cause: 'in-log-format', suggestion: null }
  if (isNumber)
    return IF_CAPTURE.test(used.head)
      ? { kind: 'unknown-variable', written: `$${name}`, ...place, cause: 'in-if', suggestion: null }
      : { kind: 'unknown-variable', written: inBraces, ...place, cause: 'braces', suggestion: `$${name}` }
  if (name === '0') {
    const isRight = (next: Files) =>
      check(allReplaced(next, everyUse, 'hostname'))?.message === check(allReplaced(files, everyUse, 'hostname'))?.message
    const { wrap, fixed } = used.directive === 'rewrite' ? wholeCaptured(files, used, isRight) : { wrap: false, fixed: null }
    return { kind: 'unknown-variable', written, ...place, cause: wrap ? 'whole-match' : 'zero', suggestion: fixed }
  }
  if (/^\d/.test(name)) return { kind: 'unknown-variable', written, ...place, cause: 'zero', suggestion: null }
  const own = written.replace(/[${}]/g, '')
  const isUpper = UPPER.test(own)
  if (isElsewhere(name) && !isUpper) return null

  const works = (from: RegExp, to: string): boolean => {
    const left = check(allReplaced(files, from, to))?.message
    return left !== message && left !== `unknown "${to.toLowerCase()}" variable`
  }
  const names = new Map([...NGINX_VARIABLES, ...HEADER_VARIABLES, ...defined].map((v) => [v.toLowerCase(), v]))
  const nameOf = (v: string) =>
    names.get(v.toLowerCase()) ?? (HEADER_VARIABLES.has(`http_${v.toLowerCase()}`) ? `http_${v.toLowerCase()}` : null)
  const similar = (as: string, to: string): Explanation => ({
    kind: 'unknown-variable',
    written: as,
    ...place,
    cause: 'similar',
    suggestion: replaced(as, /^.*$/, to),
  })

  const rest = written.endsWith('}') ? '' : used.head.slice(match.index + written.length)
  for (const joined of joinedWith(own, rest)) {
    const to = nameOf(joined.name)
    if (to && works(useOf(joined.written, 'gi'), to)) return similar(`$${joined.written}`, to)
  }
  const header = isUpper ? null : nameOf(name)
  if (header && works(everyUse, header)) return similar(written, header)
  if (name.length >= 3 && !isUpper) {
    const near = [...names].filter(([v]) => distance(name, v) <= (name.length >= 8 ? 2 : 1)).map(([, v]) => v)
    if (near.length === 1 && works(everyUse, near[0])) return similar(written, near[0])
  }
  const isEnvironment = isUpper && /[A-Z].*[A-Z]/.test(own)
  const cause = name === 'connection_upgrade' ? 'upgrade' : isEnvironment ? 'environment' : 'undefined'
  return { kind: 'unknown-variable', written, ...place, cause, suggestion: null }
}
