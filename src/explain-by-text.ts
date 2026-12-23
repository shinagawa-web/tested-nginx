import type { Directive, Files, Message, NginxDirective } from '@shinagawa-web/twinx-engine'
import type { At, Explanation } from './explain'
import { CONTEXTS, headOf, scan, type Statement } from './look-past'

type Protocol = 'http' | 'stream' | 'mail'
type Place = { protocol: Protocol | null; context: string }
type Failed = { file: string; line: number; message: string }
type Found = { directive: Directive; within: Directive[]; before: Directive[] }

const PROTOCOLS: Protocol[] = ['http', 'stream', 'mail']
const TOP_BLOCKS = new Set(['events', ...PROTOCOLS])
const MAX_CLOSED = 5
const NOT_ALLOWED = /^"([^"]+)" directive is not allowed here$/
const REPEATABLE = new Set([
  'limit_conn',
  'limit_req',
  'mirror',
  'proxy_cookie_domain',
  'proxy_cookie_flags',
  'proxy_cookie_path',
  'proxy_redirect',
])

export const textOf = (given: Files[string]): string =>
  typeof given === 'string' ? given : new TextDecoder().decode(Uint8Array.from(given))

const wordsAt = (text: string, start: number): string[] => headOf(text, start).words.map((w) => text.slice(w.start, w.end))

export const find = (tree: Directive[], name: string, { file, line }: Failed, within: Directive[] = []): Found[] =>
  tree.flatMap((d, i) => [
    ...(d.name === name && d.at.file === file && d.at.line === line ? [{ directive: d, within, before: tree.slice(0, i) }] : []),
    ...(d.block && CONTEXTS.has(d.name) ? find(d.block, name, { file, line, message: '' }, [...within, d]) : []),
  ])

const placeOf = (within: Directive[]): Place => {
  const names = within.map((d) => d.name)
  const last = names.at(-1) ?? 'main'
  return {
    protocol: PROTOCOLS.find((p) => names.includes(p)) ?? null,
    context: last === 'if' ? `if in ${names.at(-2)}` : last,
  }
}

const placesOf = ({ module, contexts }: NginxDirective): Place[] => {
  const protocol = PROTOCOLS.find((p) => module.startsWith(`ngx_${p}_`)) ?? null
  return contexts.map((context) => ({ protocol: context === 'main' || context === 'events' ? null : protocol, context }))
}

const takes = (d: NginxDirective, here: Place): boolean =>
  placesOf(d).some(
    ({ protocol, context }) => context === 'any' || (context === here.context && (protocol === null || protocol === here.protocol)),
  )

export const atOf = ({ at }: Directive, file: string): At => ({ line: at.line ?? 0, file: at.file === file ? null : at.file })

const pathOf = (context: string): string[] => (context.startsWith('if in ') ? [context.slice(6), 'if'] : [context])

export const hasTopBlock = (files: Files): boolean =>
  Object.values(files).some((given) => scan(textOf(given)).found.some((s) => s.inside !== null && TOP_BLOCKS.has(s.name)))

const wrongPlace = (found: Found[], { file }: Failed, table: NginxDirective[]): Explanation | null => {
  const wrong = found.find(({ within }) => !table.some((d) => takes(d, placeOf(within))))
  if (!wrong) return null
  const { directive, within } = wrong
  const here = placeOf(within)
  const all = table.filter((d) => d.block === (directive.block !== null)).flatMap(placesOf)
  const near = all.filter((p) => here.protocol === null || p.protocol === null || p.protocol === here.protocol)
  if (near.length === 0) return null
  const inHttp = near.filter((p) => p.protocol === 'http').map((p) => p.context)
  const paths = [null, ...PROTOCOLS].flatMap((protocol) =>
    near
      .filter((p) => p.protocol === protocol && p.context !== 'main')
      .map(({ context }) => {
        const unclear = here.protocol === null && (context === 'server' || context === 'upstream') && !inHttp.includes(context)
        return unclear && protocol ? [protocol, context] : pathOf(context)
      }),
  )
  const places = paths.filter((p, i) => paths.findIndex((q) => q.join(' ') === p.join(' ')) === i)
  const ofOthers = near.some((p) => p.protocol === 'stream' || p.protocol === 'mail')
  const block = within.at(-1)
  return {
    kind: 'wrong-place',
    directive: directive.name,
    inside: block ? { name: block.name, ...atOf(block, file) } : null,
    outsideToo: near.some((p) => p.context === 'main'),
    places,
    web:
      here.protocol !== null || inHttp.length === 0 || !ofOthers
        ? null
        : inHttp.includes('http')
          ? ['http']
          : ['http', ...pathOf(inHttp[0])],
  }
}

const isOff = ({ args }: Directive): boolean => args[0] === 'off'

const duplicate = (found: Found[], { file, line }: Failed): Explanation | null => {
  for (const { directive, within, before } of found) {
    const canRepeat = REPEATABLE.has(directive.name)
    const all = before.filter((d) => d.name === directive.name)
    const earlier = canRepeat && !isOff(directive) ? all.findLast(isOff) : all.at(-1)
    if (!earlier) continue
    if (earlier.at.file === file && earlier.at.line === line) return null
    return {
      kind: 'duplicate',
      directive: directive.name,
      isBlock: directive.block !== null,
      inBlock: within.length > 0,
      line,
      file,
      earlier: atOf(earlier, file),
      ...(canRepeat && { off: true }),
    }
  }
  return null
}

const rangeOf = (args: string): { min: number; max: number | null; every: boolean } => {
  if (args === 'flag') return { min: 1, max: 1, every: true }
  if (args.endsWith('+')) return { min: parseInt(args), max: null, every: true }
  const counts = args.split('|').map(Number)
  const min = Math.min(...counts)
  const max = Math.max(...counts)
  return { min, max, every: counts.length === max - min + 1 }
}

const overLines = (text: string, name: string, line: number): boolean =>
  scan(text).found.some((s) => {
    if (s.name !== name || s.line !== line) return false
    const { words } = headOf(text, s.start)
    return text.slice(s.start, words[words.length - 1].end).includes('\n')
  })

const valueCount = (found: Found[], { file, line }: Failed, table: NginxDirective[], files: Files): Explanation | null => {
  for (const { directive, within } of found) {
    const known = table.find((d) => d.name === directive.name && takes(d, placeOf(within)))
    if (!known) return null
    const { min, max, every } = rangeOf(known.args)
    const count = directive.args.length
    const tooMany = max !== null && count > max
    if (tooMany && directive.args.slice(max).some((arg) => table.some((d) => d.name === arg))) return null
    if (tooMany && overLines(textOf(files[file]), directive.name, line)) return null
    if (count < min || tooMany) return { kind: 'value-count', directive: directive.name, min, max, count, quote: known.args !== 'flag' }
    if (!every) return null
  }
  return null
}

export const quoted = (text: string, { start, line }: Statement) => ({ text: `${wordsAt(text, start).join(' ')} {`, line })

const missingBrace = (text: string): Explanation | null => {
  const { found, open } = scan(text)
  if (!open || open.length === 0) return null
  const [{ line }] = open
  return {
    kind: 'missing-brace',
    open: open.map((s) => quoted(text, s)),
    closedAfter: found.some((s) => s.inside !== null && s.line > line && !open.includes(s)),
  }
}

export const unclosedBlock = (
  text: string,
  directive: string,
  { file, line }: Failed,
  check: (change: (text: string) => string) => Message | null,
): Explanation | null => {
  const { found, open } = scan(text)
  const named = found.filter((s) => s.name === directive && s.line === line)
  if (!open || named.length !== 1) return null
  const [statement] = named
  const index = found.indexOf(statement)
  const around = found.slice(0, index).filter((s) => s.inside !== null && (s.end > statement.start || open.includes(s)))
  const allowedAfter = (braces: number): boolean => {
    const left = check((given) => {
      const { start } = scan(given).found[index]
      return `${given.slice(0, start)}${'}'.repeat(braces)} ${given.slice(start)}`
    })
    if (!left || left.line === null) return true
    if (braces === open.length && NOT_ALLOWED.test(left.message)) return false
    return left.file === file && (left.line > line || left.message.startsWith('unexpected end of file'))
  }
  for (let braces = 1; braces <= Math.min(open.length, around.length, MAX_CLOSED); braces++) {
    if (!allowedAfter(braces)) continue
    const blocks = around.slice(-braces)
    const { start } = blocks[braces - 1]
    return {
      kind: 'unclosed-block',
      directive,
      line,
      blocks: blocks.map((s) => quoted(text, s)),
      closedAfter: found.some((s) => s.inside !== null && s.start > start && s.end <= statement.start),
    }
  }
  return null
}

const URI_PART = '"proxy_pass" cannot have URI part'
const URL_WITH_URI = /^(https?:\/\/(?:unix:[^:\s"'$;{}]+(?=:)|(?!unix:)[^/?\s"'$;{}]+)):?([/?][^$]*)$/i
const NOT_IN_REWRITE = /[%\s"';{}]/

const uriPlaceOf = (block: Directive | undefined) => {
  if (block?.name === 'if' || block?.name === 'limit_except') return block.name
  if (block?.name !== 'location') return null
  if (block.args[0].startsWith('~')) return 'regex'
  return block.args[0].startsWith('@') ? 'named' : null
}

const proxyPassUri = (found: Found[]): Explanation | null => {
  for (const { directive, within } of found) {
    const where = uriPlaceOf(within.at(-1))
    const url = URL_WITH_URI.exec(directive.args[0])
    if (!where || !url) continue
    const [, base, uri] = url
    if (uri.startsWith('?')) return null
    const around = within.slice(where === 'if' ? -2 : -1)
    const rewritten = around.some(({ block }) => block?.some((d) => d.name === 'rewrite' && d.args[2] === 'break'))
    const samePath = where === 'if' && around[0].args.join('').replace(/^(?:=|\^~)/, '') === uri
    const noRewrite = where === 'limit_except' || rewritten || samePath || NOT_IN_REWRITE.test(uri)
    const example = !noRewrite && uri.endsWith('/') && !uri.includes('?')
    return {
      kind: 'proxy-pass-uri',
      where,
      line: directive.at.line ?? 0,
      uri,
      fixed: `proxy_pass ${base};`,
      rewritten,
      rewrite: noRewrite ? null : example ? `rewrite ^/api/(.*)$ ${uri}$1 break;` : `rewrite ^ ${uri} break;`,
      example,
    }
  }
  return null
}

const DUPLICATE = /^"([^"]+)" directive is duplicate$/
const VALUES = /^invalid number of arguments in "([^"]+)" directive$/

export const explainByText = (
  files: Files,
  error: Failed,
  directives: () => NginxDirective[],
  tree: () => Directive[] | null,
  check: (change: (text: string) => string) => Message | null,
): Explanation | null => {
  const { file, message } = error
  if (!hasTopBlock(files)) return null
  if (message === 'unexpected end of file, expecting "}"') return missingBrace(textOf(files[file]))
  if (message.startsWith(URI_PART)) return proxyPassUri(find(tree() ?? [], 'proxy_pass', error))
  const nameBy = (re: RegExp) => re.exec(message)?.[1]
  const placed = nameBy(NOT_ALLOWED)
  const repeated = nameBy(DUPLICATE)
  const name = placed ?? repeated ?? nameBy(VALUES)
  if (name === undefined) return null
  const parsed = tree()
  if (!parsed) return placed === undefined ? null : unclosedBlock(textOf(files[file]), name, error, check)
  const found = find(parsed, name, error)
  if (repeated !== undefined) return duplicate(found, error)
  return placed !== undefined
    ? wrongPlace(
        found,
        error,
        directives().filter((d) => d.name === name),
      )
    : valueCount(found, error, directives(), files)
}
