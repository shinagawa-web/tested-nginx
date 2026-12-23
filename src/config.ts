export type At = { file: string | null; line: number | null }
export type Directive = { name: string; args: string[]; block: Directive[] | null; at: At; missing?: true }
export type ParseError = { message: string } & At
export type Parse = (files: Record<string, string>, main: string) => { directives: Directive[] } | { error: ParseError }
export type Config = { directives: Directive[]; errors: ParseError[]; missing: string[] }
type ConfigFile = { path: string; text: string }
type PastedFile = ConfigFile & { named: boolean }

const INCLUDE = ''
const hide = (s: string) => s.replaceAll('include', INCLUDE)
const show = (s: string) => s.replaceAll(INCLUDE, 'include')
const restore = (d: Directive): Directive => ({
  ...d,
  name: show(d.name),
  args: d.args.map(show),
  block: d.block?.map(restore) ?? null,
})

const MARKER = /^\s*# configuration file (.+):\s*$/
const PROMPT = /^(?:[\w.-]+@[\w.-]+(?::[~/][^\s;{}"']*[$#]| [^\s;{}"']+ %)|\[[\w.-]+@[\w.-]+ [^\];{}"']+\][$#])(?:\s+\S.*)?$/
const SHORT = String.raw`(?:(?:~|~?/[^\s;{}"'$#]*) [$#]|(?:ba)?sh-\d+\.\d+[$#]|\$)`
const WORDS = `[^;{}"'#]*`
const SUDO = String.raw`(?:sudo (?:-u [\w-]+ |-[\w-]+ )*)?`
const EXEC = `(?:(?:docker|docker-compose|podman|kubectl) (?:${WORDS} )?exec ${WORDS} )?`
const SHORT_PROMPT = new RegExp(`^${SHORT}$`)
const SHORT_COMMAND = new RegExp(String.raw`^${SHORT} ${SUDO}${EXEC}(?:/[\w./-]*/|/)?nginx(?: ${WORDS})? -T(?: ${WORDS})?$`)
const COMMENT = /^\s*(?:#|$)/
export const PROMPT_LINE = new RegExp(String.raw`^(?:${SHORT}|>)(?:\s+\S.*)?$`)
export const LOG = /^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d \[(?:debug|info|notice|warn|error|crit|alert|emerg)\] /
const OUTPUT = [
  /^\s*nginx: /,
  LOG,
  /^\[sudo\b[^\]]*\] .*[:：]$/,
  /^Defaulted container "[\w.-]+" out of: [\w.-]+(?: \([\w -]+\))?(?:, [\w.-]+(?: \([\w -]+\))?)*$/,
]
export const isPrompt = (line: string) => PROMPT.test(line.trimEnd()) && !/[;{}]\s*$/.test(line)
const isLastPrompt = (line: string) => isPrompt(line) || SHORT_PROMPT.test(line.trimEnd())
const isTerminal = (line: string) => isPrompt(line) || OUTPUT.some((re) => re.test(line.trimEnd()))

export function dropTerminalLines(pasted: string): string {
  const lines = pasted.replace(/^﻿/, '').split(/\r?\n/)
  const first = lines.findIndex((l) => MARKER.test(l))
  if (first < 0) return pasted
  let typed = false
  const before = lines.slice(0, first).map((l) => {
    if (isTerminal(l) || (!typed && SHORT_COMMAND.test(l.trimEnd()))) return ''
    typed ||= !COMMENT.test(l)
    return l
  })
  const files = lines.slice(first)
  let end = files.length
  for (let i = end - 1; files[i].trim() === '' || isLastPrompt(files[i]); i--) if (isLastPrompt(files[i])) end = i
  if (end < files.length) files.splice(end, files.length, '')
  return [...(typed ? before : []), ...files].join('\n')
}

export function splitFiles(pasted: string): PastedFile[] {
  const files: { path: string; named: boolean; lines: string[] }[] = [{ path: 'nginx.conf', named: false, lines: [] }]
  for (const line of pasted.replace(/^﻿/, '').split(/\r?\n/)) {
    const path = MARKER.exec(line)?.[1]
    if (path) files.push({ path, named: true, lines: [] })
    else files[files.length - 1].lines.push(/^\s*nginx: /.test(line) ? '' : line)
  }
  return files
    .map((f) => ({ path: f.path, named: f.named, text: f.lines.join('\n').replace(/^﻿/, '') }))
    .filter((f, i) => i > 0 || f.text.trim() !== '')
}

const isWildcard = (p: string) => /[*?[]/.test(p)
const segments = (p: string) => p.split('/').filter((s) => s && s !== '.')
const globSource = (g: string) =>
  g
    .replace(/[.+^${}()|\\]/g, '\\$&')
    .replace(/\[(?![^/]*\])/g, '\\[')
    .replace(/\[(?:!|\\\^)/g, '[^')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')

function findIncluded(files: PastedFile[], main: string, pattern: string): PastedFile[] {
  const full = pattern.startsWith('/') ? pattern : main.replace(/[^/]*$/, '') + pattern
  const pick = (re: RegExp) => files.filter((f) => re.test(f.path)).sort((a, b) => (a.path < b.path ? -1 : 1))
  const exact = pick(new RegExp(`^${globSource(full)}$`))
  if (exact.length || main.startsWith('/')) return exact
  const parts = segments(pattern)
  const least = isWildcard(pattern) ? 2 : 1
  for (let i = 0; parts.length - i >= least; i++) {
    const hit = pick(new RegExp(`(^|/)${globSource(parts.slice(i).join('/'))}$`))
    if (hit.length) return hit
  }
  return []
}

export function readConfig(pasted: string, parse: Parse): Config {
  const files = splitFiles(pasted)
  const main = files[0]?.path ?? ''
  const errors: ParseError[] = []
  const missing = new Set<string>()
  const trees = new Map<PastedFile, Directive[]>()
  for (const f of files) {
    const r = parse({ [f.path]: hide(f.text) }, f.path)
    if ('error' in r) errors.push({ ...r.error, message: show(r.error.message), file: f.named ? r.error.file : null })
    trees.set(f, 'error' in r ? [] : r.directives.map(restore))
  }

  const included = new Set<PastedFile>()
  const collect = (list: Directive[], from: PastedFile) => {
    for (const d of list) {
      if (d.name !== 'include') collect(d.block ?? [], from)
      else if (d.block || d.args.length !== 1)
        errors.push({ message: 'invalid "include" directive', line: d.at.line, file: from.named ? d.at.file : null })
      else {
        const hit = findIncluded(files, main, d.args[0])
        if (!hit.length) missing.add(d.args[0])
        for (const h of hit) if (h !== from) included.add(h)
      }
    }
  }
  for (const [f, list] of trees) collect(list, f)

  const reached = new Set<PastedFile>()
  const expand = (list: Directive[], open: PastedFile[]): Directive[] =>
    list.flatMap((d) => {
      if (d.name !== 'include') return [d.block ? { ...d, block: expand(d.block, open) } : d]
      if (d.block || d.args.length !== 1) return [d]
      const hit = findIncluded(files, main, d.args[0])
      return hit.length ? [d, ...hit.flatMap((f) => visit(f, open))] : [{ ...d, missing: true }]
    })
  const visit = (f: PastedFile, open: PastedFile[]): Directive[] => {
    if (open.includes(f)) return []
    reached.add(f)
    return expand(trees.get(f) ?? [], [...open, f])
  }
  const directives = files.filter((f) => !included.has(f)).flatMap((f) => visit(f, []))
  for (const f of files) if (!reached.has(f)) directives.push(...visit(f, []))
  return { directives, errors, missing: [...missing] }
}

export function resolveIncludes(files: ConfigFile[], readable: (text: string) => boolean = () => true) {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '')
  const fs = files.map((f) => ({ path: norm(f.path), text: f.text }))
  const glob = (g: string) =>
    g
      .replace(/[.+^${}()|\\]/g, '\\$&')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]')
  const find = (pattern: string, skip: Set<string>) => {
    const parts = pattern
      .replace(/^["']|["']$/g, '')
      .replace(/^\/+/, '')
      .split('/')
      .filter((x) => x && x !== '.')
    const least = isWildcard(pattern) && parts.length > 1 ? 2 : 1
    for (let i = 0; parts.length - i >= least; i++) {
      const re = new RegExp(`(^|/)${glob(parts.slice(i).join('/'))}$`)
      const hit = fs.filter((f) => re.test(f.path) && !skip.has(f.path))
      if (hit.length) return hit.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    }
    return []
  }
  const incs = (text: string) => [...text.replace(/#.*$/gm, '').matchAll(/(?<=^|[;{}])\s*include\s+([^;{}\s]+)\s*;/gm)].map((m) => m[1])
  const included = new Set<string>()
  for (const f of fs) for (const p of incs(f.text)) for (const h of find(p, new Set([f.path]))) included.add(h.path)
  const depth = (p: string) => p.split('/').length
  const roots = fs
    .filter((f) => !included.has(f.path))
    .sort((a, b) => Number(/(^|\/)nginx\.conf$/.test(b.path)) - Number(/(^|\/)nginx\.conf$/.test(a.path)) || depth(a.path) - depth(b.path))
  const whole = /(^|\/)nginx\.conf$/.test(roots[0]?.path ?? '')
  const seen = new Set<string>()
  const out: string[] = []
  const visit = (f: ConfigFile, always: boolean) => {
    if (seen.has(f.path) || !(always || readable(f.text))) return
    seen.add(f.path)
    out.push(`# configuration file ${f.path}:\n${f.text.replace(/\n?$/, '\n')}`)
    for (const p of incs(f.text)) for (const h of find(p, seen)) visit(h, always)
  }
  for (const [i, r] of (roots.length ? roots : fs.slice(0, 1)).entries()) visit(r, !whole || i === 0)
  for (const f of fs) visit(f, !whole)
  return out.join('\n')
}
