export type At = { file: string | null; line: number | null }
export type Directive = { name: string; args: string[]; block: Directive[] | null; at: At }
export type ParseError = { message: string } & At
export type Parse = (files: Record<string, string>, main: string) => { directives: Directive[] } | { error: ParseError }
export type Config = { directives: Directive[]; errors: ParseError[]; missing: string[] }
type ConfigFile = { path: string; text: string }

const INCLUDE = ''
const hide = (s: string) => s.replaceAll('include', INCLUDE)
const show = (s: string) => s.replaceAll(INCLUDE, 'include')
const restore = (d: Directive): Directive => ({
  ...d,
  name: show(d.name),
  args: d.args.map(show),
  block: d.block?.map(restore) ?? null,
})

export function splitFiles(pasted: string): ConfigFile[] {
  const files: { path: string; lines: string[] }[] = [{ path: 'nginx.conf', lines: [] }]
  for (const line of pasted.replace(/^﻿/, '').split(/\r?\n/)) {
    const path = /^\s*# configuration file (.+):\s*$/.exec(line)?.[1]
    if (path) files.push({ path, lines: [] })
    else files[files.length - 1].lines.push(/^\s*nginx: /.test(line) ? '' : line)
  }
  return files.map((f) => ({ path: f.path, text: f.lines.join('\n').replace(/^﻿/, '') })).filter((f, i) => i > 0 || f.text.trim() !== '')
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

function findIncluded(files: ConfigFile[], main: string, pattern: string): ConfigFile[] {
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
  const trees = new Map<ConfigFile, Directive[]>()
  for (const f of files) {
    const r = parse({ [f.path]: hide(f.text) }, f.path)
    if ('error' in r) errors.push({ ...r.error, message: show(r.error.message) })
    trees.set(f, 'error' in r ? [] : r.directives.map(restore))
  }

  const included = new Set<ConfigFile>()
  const collect = (list: Directive[], from: ConfigFile) => {
    for (const d of list) {
      if (d.name !== 'include') collect(d.block ?? [], from)
      else if (d.block || d.args.length !== 1) errors.push({ message: 'invalid "include" directive', ...d.at })
      else {
        const hit = findIncluded(files, main, d.args[0])
        if (!hit.length) missing.add(d.args[0])
        for (const h of hit) if (h !== from) included.add(h)
      }
    }
  }
  for (const [f, list] of trees) collect(list, f)

  const reached = new Set<ConfigFile>()
  const expand = (list: Directive[], open: ConfigFile[]): Directive[] =>
    list.flatMap((d) => {
      if (d.name !== 'include') return [d.block ? { ...d, block: expand(d.block, open) } : d]
      if (d.block || d.args.length !== 1) return [d]
      return [d, ...findIncluded(files, main, d.args[0]).flatMap((f) => visit(f, open))]
    })
  const visit = (f: ConfigFile, open: ConfigFile[]): Directive[] => {
    if (open.includes(f)) return []
    reached.add(f)
    return expand(trees.get(f) ?? [], [...open, f])
  }
  const directives = files.filter((f) => !included.has(f)).flatMap((f) => visit(f, []))
  for (const f of files) if (!reached.has(f)) directives.push(...visit(f, []))
  return { directives, errors, missing: [...missing] }
}
