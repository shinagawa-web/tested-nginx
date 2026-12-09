// Whether a change affects a configuration. Used on the server and, through the upgrade island, in the browser,
// so this module must not import data: anything it imports goes into the client bundle.
import type { Condition, Part } from './data'

export function matches(k: Condition | Part, conf: string): boolean {
  const listens = [...conf.replace(/#.*$/gm, '').matchAll(/(?<=^|[;{}])\s*listen\s+([^;{}]+);/gm)].map((m) => m[1].trim().split(/\s+/))
  if (k.type === 'any') return true
  const hit = (w: string) => k.type === 'param' && (k.parameter.endsWith('=') ? w.startsWith(k.parameter) : w === k.parameter)
  if (k.type === 'param' && k.block) {
    const stack: string[] = []
    for (const m of conf.replace(/#.*$/gm, '').matchAll(/([^;{}]*)([;{}])/g)) {
      const words = m[1].trim().split(/\s+/)
      if (m[2] === '{') stack.push(words[0])
      else if (m[2] === '}') stack.pop()
      else if (words[0] === k.directive && stack.includes(k.block) && words.slice(1).some(hit)) return true
    }
    return false
  }
  if (k.type === 'param') {
    const c = conf.replace(/#.*$/gm, '')
    return (
      [...c.matchAll(new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s+([^;{}]+);`, 'gm'))].some((m) =>
        m[1].trim().split(/\s+/).slice(1).some(hit),
      ) ||
      [...c.matchAll(new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s[^;{}]*\\{([^{}]*)\\}`, 'gm'))].some((m) =>
        m[1].split(';').some((s) => s.trim() === k.parameter),
      )
    )
  }
  if (k.type === 'var') {
    if ('prefix' in k) return conf.includes(k.prefix)
    const n = k.name.slice(1)
    return new RegExp(`\\$(?:${n}(?![A-Za-z0-9_])|\\{${n}\\})`).test(conf)
  }
  if (k.type === 'uses' && 'directives' in k) return k.directives.some((d) => new RegExp(`(?<=^|[;{}])\\s*${d}\\s`, 'm').test(conf))
  if (k.type === 'uses' || k.type === 'fileLacks' || k.type === 'fileHas' || k.type === 'missingDir')
    return new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s`, 'm').test(conf)
  if (k.type === 'usesWith') {
    // These directives take a list in any order, so the arguments may be anywhere in it.
    if (['dav_methods'].includes(k.directive)) {
      const want = k.args.trim().split(/\s+/)
      const uses = [...conf.matchAll(new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s+([^;{}]+);`, 'gm'))]
      return uses.some((u) => want.every((a) => u[1].trim().split(/\s+/).includes(a)))
    }
    const args = k.args
      .trim()
      .split(/\s+/)
      .map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s+')
    return new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s+${args}(?=[\\s;])`, 'm').test(conf)
  }
  if (k.type === 'usesVar') return new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s[^;{}]*\\$`, 'm').test(conf.replace(/#.*$/gm, ''))
  if (k.type === 'includeWildcard')
    return [...conf.replace(/#.*$/gm, '').matchAll(new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s[^;{}]*\\{([^{}]*)\\}`, 'gm'))].some((m) =>
      m[1].split(';').some((s) => /^include\s+\S*[*?[]/.test(s.trim())),
    )
  if (k.type === 'longParamName')
    return [...conf.replace(/#.*$/gm, '').matchAll(new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s+(\\S+)`, 'gm'))].some(
      (m) => new TextEncoder().encode(m[1].replace(/^["']|["']$/g, '')).length > 127,
    )
  if (k.type === 'longLocation')
    return [...conf.replace(/#.*$/gm, '').matchAll(/(?<=^|[;{}])\s*location\s+(?:(?:=|\^~)\s+)?([^\s{;~=^][^\s{;]*)\s*\{/gm)].some(
      (m) => m[1].replace(/^["']|["']$/g, '').length > 255,
    )
  if (k.type === 'rewriteCaptures')
    return [
      ...conf
        .replace(/#.*$/gm, '')
        .matchAll(/(?<=^|[;{}])\s*rewrite\s+(?:"[^"]*"|'[^']*'|[^\s;{}]+)\s+("[^"]*"|'[^']*'|(?:\$\{\w+\}|[^\s;{}])+)/gm),
    ].some((m) => new Set([...m[1].matchAll(/\$(?:\{(\d)\}|(\d))/g)].map((c) => c[1] ?? c[2])).size > 1)
  if (k.type === 'mapRegex')
    return [...conf.replace(/#.*$/gm, '').matchAll(/(?<=^|[;{}])\s*map\s[^;{}]*\{([^{}]*)\}/gm)].some((m) =>
      m[1].split(';').some((s) => /^["']?~/.test(s.trim())),
    )
  if (k.type === 'inBlock') {
    const stack: string[] = []
    for (const m of conf.replace(/#.*$/gm, '').matchAll(/([^;{}]*)([;{}])/g)) {
      const name = m[1].trim().split(/\s+/)[0]
      if (m[2] === '{') stack.push(name)
      else if (m[2] === '}') stack.pop()
      else if (name === k.directive && stack.includes(k.block)) return true
    }
    return false
  }
  if (k.type === 'usesWithout') {
    const has = (d: string) => new RegExp(`(?<=^|[;{}])\\s*${d}\\s`, 'm').test(conf.replace(/#.*$/gm, ''))
    return k.directives.every(has) && !has(k.without)
  }
  if (k.type === 'streamNoHandler') {
    const stack: { name: string; handler: boolean }[] = []
    for (const m of conf.replace(/#.*$/gm, '').matchAll(/([^;{}]*)([;{}])/g)) {
      const name = m[1].trim().split(/\s+/)[0]
      if (m[2] === '{') stack.push({ name, handler: false })
      else if (m[2] === ';') {
        if (['proxy_pass', 'return', 'pass'].includes(name) && stack.length) stack[stack.length - 1].handler = true
      } else {
        const b = stack.pop()
        if (b?.name === 'server' && !b.handler && stack.some((x) => x.name === 'stream')) return true
      }
    }
    return false
  }
  if (k.type === 'ipv6Brackets')
    return new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s+\\[[^\\]\\s;]*\\](?=[\\s;])`, 'm').test(conf.replace(/#.*$/gm, ''))
  if (k.type === 'proxyPassUri')
    return [...conf.replace(/#.*$/gm, '').matchAll(/(?<=^|[;{}])\s*proxy_pass\s+([^;{}]+);/gm)].some((m) => {
      const u = m[1].trim().replace(/^["']|["']$/g, '')
      if (u.includes('$')) return false
      const rest = u.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
      return /^unix:/i.test(rest) ? /^unix:[^:]*:./i.test(rest) : rest.includes('/')
    })
  if (k.type === 'together') {
    const stack: { open: boolean; body: string[] }[] = []
    for (const m of conf.replace(/#.*$/gm, '').matchAll(/([^;{}]*)([;{}])/g)) {
      const stmt = m[1].trim()
      if (m[2] === '{') stack.push({ open: /^(location|server)$/.test(stmt.split(/\s+/)[0]), body: [] })
      else if (m[2] === ';') stack[stack.length - 1]?.body.push(`${stmt};`)
      else {
        const b = stack.pop()
        if (b?.open && k.all.every((p) => matches(p, b.body.join('\n')))) return true
      }
    }
    return false
  }
  if (k.type === 'absent') return listens.some((a) => a.includes('ssl')) && !new RegExp(`\\b${k.directive}\\b`).test(conf)
  if (k.type === 'unset') return !new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s`, 'm').test(conf.replace(/#.*$/gm, ''))
  if (k.type === 'predicateLocation') {
    const stack: string[] = []
    for (const m of conf.replace(/#.*$/gm, '').matchAll(/([^;{}]*)([;{}])/g)) {
      const stmt = m[1].trim()
      if (m[2] === '{') {
        if (/^location\s+\$/.test(stmt) && stack.includes('location') === k.nested) return true
        stack.push(stmt.split(/\s+/)[0])
      } else if (m[2] === '}') stack.pop()
    }
    return false
  }
  if (k.type === 'protocolRedefined') {
    const key = (a: string) => {
      if (a.startsWith('unix:')) return a
      const s = /^\d+$/.test(a) ? `*:${a}` : /:\d+$/.test(a) ? a : `${a}:80`
      return s.replace(/^0\.0\.0\.0:/, '*:')
    }
    const sock = (o: string) =>
      ['reuseport', 'bind', 'deferred'].includes(o) ||
      ['backlog=', 'rcvbuf=', 'sndbuf=', 'accept_filter=', 'setfib=', 'fastopen=', 'so_keepalive=', 'ipv6only='].some((p) =>
        o.startsWith(p),
      )
    const proto = ['ssl', 'http2', 'proxy_protocol']
    const by: Record<string, string[][]> = {}
    for (const a of listens) (by[key(a[0])] ??= []).push(a.slice(1))
    return Object.values(by).some((g) => g.some((x) => x.some(sock) && g.some((y) => y.some((o) => proto.includes(o) && !x.includes(o)))))
  }
  if (k.type === 'http2') {
    type B = { name: string; on?: boolean; http?: B }
    const root: B = { name: 'http' }
    const stack: B[] = []
    const servers: B[] = []
    for (const m of conf.replace(/#.*$/gm, '').matchAll(/([^;{}]*)([;{}])/g)) {
      const words = m[1].trim().split(/\s+/)
      const top = stack[stack.length - 1] ?? root
      if (m[2] === '{') {
        const b: B = { name: words[0], http: ['mail', 'stream'].includes(words[0]) ? undefined : top.name === 'http' ? top : top.http }
        stack.push(b)
        if (b.name === 'server' && b.http) servers.push(b)
      } else if (m[2] === '}') stack.pop()
      else if (words[0] === 'http2' && ['http', 'server'].includes(top.name)) top.on = words[1] === 'on'
    }
    return listens.some((a) => a.includes('http2')) || servers.some((s) => s.on ?? s.http?.on ?? false)
  }
  if (k.type === 'mailProtocol') {
    const byPort: Record<string, string> = { 25: 'smtp', 110: 'pop3', 143: 'imap', 465: 'smtp', 587: 'smtp', 993: 'imap', 995: 'pop3' }
    const port = (a = '') => /^\d+$/.exec(a)?.[0] ?? /:(\d+)$/.exec(a)?.[1] ?? ''
    const stack: { name: string; protocol?: string; listen?: string }[] = []
    let bare: string | undefined
    for (const m of conf.replace(/#.*$/gm, '').matchAll(/([^;{}]*)([;{}])/g)) {
      const words = m[1].trim().split(/\s+/)
      const top = stack[stack.length - 1]
      if (m[2] === '{') stack.push({ name: words[0] })
      else if (m[2] === '}') {
        const b = stack.pop()
        const mail = stack.some((x) => x.name === 'mail')
        if (b?.name === 'server' && (b.protocol ?? (mail ? b.listen : undefined)) === k.protocol) return true
      } else if (words[0] === 'protocol') {
        if (top) top.protocol = words[1]
        else bare = words[1]
      } else if (words[0] === 'listen' && top && !top.listen) top.listen = byPort[port(words[1])]
    }
    return bare === k.protocol
  }
  return false
}

export function toCheck(k: Condition | Part, conf: string): string[] {
  if (k.type !== 'fileHas' && k.type !== 'fileLacks' && k.type !== 'missingDir') return []
  const uses = conf.replace(/#.*$/gm, '').matchAll(new RegExp(`(?<=^|[;{}])\\s*${k.directive}\\s+([^;{}]+);`, 'gm'))
  return [...new Set([...uses].map((m) => m[1].trim().replace(/^["']|["']$/g, '')))]
}

export function clean(conf: string) {
  return conf.replace(/^\s*nginx: .*$/gm, '').replace(/#.*$/gm, '')
}

export function resolveIncludes(files: { path: string; text: string }[]) {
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
    for (let i = 0; i < parts.length; i++) {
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
  const seen = new Set<string>()
  const out: string[] = []
  const visit = (f: { path: string; text: string }) => {
    if (seen.has(f.path)) return
    seen.add(f.path)
    out.push(`# configuration file ${f.path}:\n${f.text.replace(/\n?$/, '\n')}`)
    for (const p of incs(f.text)) for (const h of find(p, seen)) visit(h)
  }
  for (const r of roots.length ? roots : fs.slice(0, 1)) visit(r)
  for (const f of fs) visit(f)
  return out.join('\n')
}
