import type { Directive, Message, Place } from '@shinagawa-web/twinx-engine'
import { samePlace, suspiciousOf } from './check-view'
import type { SilentSemicolon } from './explain-silent'

export type NameExplanation = Message & {
  kind: 'server-name-slash'
  name: string
  host: string | null
  path: string | null
  port: string | null
  fix: 'replace' | 'remove' | 'location'
}

type Parts = Pick<NameExplanation, 'host' | 'path' | 'port'>
type Found = Parts & Pick<NameExplanation, 'name' | 'fix'> & { at: Place; server: Directive }

const URL_NAME = /^(?:https?:\/\/)?(\[[^\]]*\]|[^/:]*)(?::(\d+))?(\/[^\s?#%*{};"'\\]*)?\*?$/i
const LABELS = String.raw`[\p{L}\p{M}\p{N}_-]+(?:\.[\p{L}\p{M}\p{N}_-]+)*`
export const HOST = new RegExp(String.raw`^(?:(?:\*?\.)?${LABELS}|${LABELS}\.\*|\[[\da-f:.]+\])$`, 'iu')
const IP_RANGE = /^[\d.]+\/\d+$/
const NEEDS_SLASH = /^~\^?[^|([/^][^|([/]*\/(?![/?*{])[^|]*$/

const isRegexWithPath = (name: string): boolean =>
  NEEDS_SLASH.test(
    name
      .replace(/\\(.)/g, (_, c: string) => (c === '/' ? c : 'x'))
      .replace(/\[[^\]]*\]/g, 'x')
      .replace(/\([^()]*\)/g, 'x'),
  )

const partsOf = (name: string): Parts | null => {
  if (name.startsWith('~')) return isRegexWithPath(name) ? { host: null, path: null, port: null } : null
  const [, host = '', port = null, path = ''] = (!name.includes('$') && !IP_RANGE.test(name) && URL_NAME.exec(name)) || []
  return HOST.test(host) ? { host, port, path: /^\/*$/.test(path) ? null : path } : null
}

const namesIn = ({ block }: Directive): Directive[] => (block ?? []).filter((d) => d.name === 'server_name')

const foundIn = (server: Directive): Found[] => {
  const directives = namesIn(server)
  const taken = new Set(directives.flatMap(({ args }) => args.map((name) => name.toLowerCase())))
  return directives.flatMap(({ args, at }) =>
    args.flatMap((name) => {
      const parts = name.includes('/') ? partsOf(name) : null
      if (!parts) return []
      const host = parts.host?.toLowerCase()
      const fix = host === undefined ? 'location' : taken.has(host) ? 'remove' : 'replace'
      if (host !== undefined) taken.add(host)
      return [{ ...parts, name, fix, at, server }]
    }),
  )
}

export const isSwallowed = ({ file, line }: Place, silent: SilentSemicolon[], directives: Directive[]): boolean =>
  silent.some((s) => {
    const starts = directives.flatMap(({ at }) => (at.file === s.file && at.line !== null && at.line <= s.line ? [at.line] : []))
    return s.directive === 'server_name' && s.file === file && line === Math.max(...starts)
  })

export const explainNames = (tree: Directive[], warnings: Message[], silent: SilentSemicolon[]): NameExplanation[] => {
  const servers = tree.flatMap(({ name, block }) => (name === 'http' ? (block ?? []).filter((d) => d.name === 'server') : []))
  const directives = servers.flatMap(namesIn)
  const all = servers.flatMap(foundIn)
  return warnings.flatMap((warning, i) => {
    const { message, file, line } = warning
    const isSame = (m: Message) => m.message === message && samePlace(m, warning)
    const same = all.filter(({ name, at }) => name === suspiciousOf(warning) && samePlace(at, warning))
    const own = same.at(warnings.slice(0, i).filter(isSame).length)
    if (!own || isSwallowed(warning, silent, directives)) return []
    const { name, host, path, port, server } = own
    const fix = same.some((other) => other.server !== server && other.fix === 'replace') ? 'replace' : own.fix
    return [{ kind: 'server-name-slash', name, host, path, port, fix, message, file, line }]
  })
}
