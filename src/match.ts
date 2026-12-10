import type { Directive } from './config'
import type { Condition, Part, Setting } from './data'

type Node = { d: Directive; parents: Directive[] }

const walk = (list: Directive[], parents: Directive[] = []): Node[] =>
  list.flatMap((d) => [{ d, parents }, ...walk(d.block ?? [], [...parents, d])])
const inside = (n: Node, block: string) => n.parents.some((p) => p.name === block)
const words = (s: string) => s.trim().split(/\s+/)

const MAIL_PORTS: Record<string, string> = { 25: 'smtp', 110: 'pop3', 143: 'imap', 465: 'smtp', 587: 'smtp', 993: 'imap', 995: 'pop3' }
const PROTOCOLS = ['ssl', 'http2', 'proxy_protocol']
const SOCKET_FLAGS = ['reuseport', 'bind', 'deferred']
const SOCKET_VALUES = ['backlog=', 'rcvbuf=', 'sndbuf=', 'accept_filter=', 'setfib=', 'fastopen=', 'so_keepalive=', 'ipv6only=']

function listenKey(address: string) {
  if (address.startsWith('unix:')) return address
  const s = /^\d+$/.test(address) ? `*:${address}` : /:\d+$/.test(address) ? address : `${address}:80`
  return s.replace(/^0\.0\.0\.0:/, '*:')
}

function protocolRedefined(listens: string[][]) {
  const isSocket = (o: string) => SOCKET_FLAGS.includes(o) || SOCKET_VALUES.some((p) => o.startsWith(p))
  const by = new Map<string, string[][]>()
  for (const [address = '', ...options] of listens) by.set(listenKey(address), [...(by.get(listenKey(address)) ?? []), options])
  return [...by.values()].some((g) =>
    g.some((x) => x.some(isSocket) && g.some((y) => y.some((o) => PROTOCOLS.includes(o) && !x.includes(o)))),
  )
}

function mailProtocol(server: Node) {
  const own = server.d.block ?? []
  const written = own.find((d) => d.name === 'protocol')?.args[0]
  if (written || !inside(server, 'mail')) return written
  return own
    .filter((d) => d.name === 'listen')
    .map((d) => MAIL_PORTS[/(?:^|:)(\d+)$/.exec(d.args[0] ?? '')?.[1] ?? ''])
    .find(Boolean)
}

function hasProxyPassUri(url: string) {
  if (url.includes('$')) return false
  const rest = url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
  return /^unix:/i.test(rest) ? /^unix:[^:]*:./i.test(rest) : rest.includes('/')
}

const LISTS = ['dav_methods', 'error_page', 'imap_auth', 'proxy_ignore_headers']

function hasArgs(d: Directive, args: string) {
  const want = words(args).map((a) => a.replace(/^(["'])(.*)\1$/, '$2'))
  if (!LISTS.includes(d.name)) return want.every((a, i) => d.args[i] === a)
  const list = (d.name === 'error_page' ? d.args.slice(0, -1) : d.args).map((a) => a.toLowerCase())
  return want.every((a) => list.includes(a.toLowerCase()))
}

type Level = { name: string; args: string[]; block: Directive[] }
type Place = { levels: Level[]; own: Level; module: string }

const MODULES = ['http', 'stream', 'mail']
const PLACES = ['server', 'location', 'if', 'limit_except']

const isLevel = (d: Directive): d is Directive & Level => d.block !== null
const lines = (l: Level, name: string) => l.block.filter((d) => !d.block && d.name === name)

function places(tree: Directive[]): Place[] {
  const root: Level = { name: '', args: [], block: tree }
  const nodes = walk(tree)
  const http = nodes.map((n) => n.d).filter((d) => d.name === 'http')
  const found = nodes.flatMap(({ d, parents }): Place[] => {
    if (!isLevel(d) || ![...MODULES, ...PLACES].includes(d.name)) return []
    if (MODULES.includes(d.name) && walk(d.block).some((n) => n.d.name === 'server' && n.d.block)) return []
    const path = [...parents, d].filter(isLevel)
    const inModule = path.find((l) => MODULES.includes(l.name))?.name
    const module = inModule ?? (path.some((l) => l.name === 'server' && lines(l, 'proxy_pass').length) ? 'stream' : 'http')
    const outer = inModule || module !== 'http' ? [] : http.filter(isLevel)
    return [{ levels: [root, ...outer, ...path], own: d, module }]
  })
  const whole = nodes.some(({ d }) => d.block && ['server', ...MODULES].includes(d.name))
  return whole ? found : [{ levels: [root], own: root, module: 'http' }, ...found]
}

function inEffect({ levels }: Place, name: string): Directive[] {
  const names = name === 'alias' ? ['alias', 'root'] : [name]
  const location = levels.findLastIndex((l) => l.name === 'location')
  if (name === 'proxy_pass' && location < 0 && levels.some((l) => ['server', ...MODULES].includes(l.name))) return []
  const inherited = name === 'proxy_pass' ? levels.slice(Math.max(location, 0)) : levels
  const level = inherited.findLast((l) => names.some((x) => lines(l, x).length))
  if (!level || (name === 'alias' && level.args[0]?.startsWith('~'))) return []
  return lines(level, name)
}

const excluded = (p: Place, unless: readonly Setting[] = []) => unless.some((u) => inEffect(p, u.directive).some((d) => hasArgs(d, u.args)))

function servesRequests({ own, module }: Place) {
  if (module !== 'http' || own.name === 'if' || own.name === 'limit_except') return false
  if (own.name === 'location') return true
  if (own.name === 'server' && lines(own, 'return').length) return false
  const locations = own.block.filter((d) => d.name === 'location')
  if (own.name === '' && locations.length && !lines(own, 'listen').length) return false
  return !locations.some((d) => ['/', '^~ /', '^~/'].includes(d.args.join(' ')))
}

function canUseTls(p: Place) {
  const listens = p.levels.flatMap((l) => lines(l, 'listen'))
  return (
    !listens.length ||
    listens.some((d) => d.args.includes('ssl') || d.args.includes('quic')) ||
    inEffect(p, 'ssl_certificate').length > 0 ||
    inEffect(p, 'ssl_reject_handshake').some((d) => d.args[0] === 'on')
  )
}

function tlsDefaultServers(tree: Directive[]): Place[] {
  const by = new Map<string, { place: Place; options: string[] }[]>()
  for (const place of places(tree))
    for (const { args } of lines(place.own, 'listen')) {
      const [address = '', ...options] = args
      if (options.includes('quic') || options.includes('udp')) continue
      const key = `${place.module} ${listenKey(address)}`
      by.set(key, [...(by.get(key) ?? []), { place, options }])
    }
  return [...by.values()]
    .filter((g) => g.some((x) => x.options.includes('ssl')))
    .map((g) => (g.find((x) => x.options.includes('default_server') || x.options.includes('default')) ?? g[0]).place)
}

const strings = (nodes: Node[]) => nodes.flatMap(({ d }) => [d.name, ...d.args])
const usesName = (list: string[], name: string) => {
  const re = new RegExp(`\\$(?:${name}(?![A-Za-z0-9_])|\\{${name}\\})`)
  return list.some((s) => re.test(s))
}
const namesWith = (list: string[], prefix: string) => {
  const re = new RegExp(`\\$\\{?(${prefix}[A-Za-z0-9_]*)`, 'g')
  return list.flatMap((s) => [...s.matchAll(re)].map((m) => m[1]))
}

const CAPTURE = /\$\{?[1-9]/
const usesCapture = (list: string[]) =>
  list.some((s) => CAPTURE.test(s)) ||
  list.some((s) => [...s.matchAll(/\(\?(?:P?<|')([A-Za-z_]\w*)[>']/g)].some((m) => usesName(list, m[1])))

const inModule = (n: Node) => inside(n, 'http') || inside(n, 'stream')
const isWhole = (nodes: Node[], used: Node[]) =>
  used.every(inModule) && !nodes.some((n) => n.d.missing && inModule(n) && !/(?:^|\/)mime\.types$/.test(n.d.args[0]))

const AFTER_BODY = ['fastcgi_param', 'uwsgi_param', 'scgi_param', 'log_format']
const SUBREQUEST = /^(?:auth_request|mirror|ssi|add_before_body|add_after_body|js_\w+|perl\w*|\w+_by_lua\w*)$/
const readsBeforeBody = ({ name, args }: Directive) =>
  name.endsWith('_request_buffering') ? args[0] === 'off' : SUBREQUEST.test(name) && args[0] !== 'off'

function classEnd(regex: string, start: number) {
  let i = start + 1
  if (regex[i] === '^') i++
  if (regex[i] === ']') i++
  while (i < regex.length && regex[i] !== ']') {
    const posix = /^\[:\^?[a-z]+:\]/.exec(regex.slice(i, i + 12))
    i += regex[i] === '\\' ? 2 : (posix?.[0].length ?? 1)
  }
  return i
}

function capturesCanOverlap(regex: string) {
  if (/\\[Qc]|\(\*/.test(regex)) return true
  const open: boolean[] = []
  for (let i = 0; i < regex.length; i++) {
    const c = regex[i]
    if (c === '\\') i++
    else if (c === '[') i = classEnd(regex, i)
    else if (c === ')') open.pop()
    else if (c === '(') {
      const captures = !regex.startsWith('(?:', i)
      if (captures && (regex[i + 1] === '?' || open.includes(true))) return true
      open.push(captures)
    }
  }
  return false
}

function escapesCapture({ args }: Directive) {
  const [, to = '', flag] = args
  if (flag === 'redirect' || flag === 'permanent' || /^(?:https?:\/\/|\$scheme)/.test(to)) return CAPTURE.test(to)
  const query = to.includes('?') ? to.slice(to.indexOf('?') + 1) : ''
  return CAPTURE.test(query) || (!flag && query !== '')
}

function share(percent: string) {
  const m = /^(\d*)(?:\.(\d{0,2}))?%$/.exec(percent)
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : NaN
}

export function matches(k: Condition | Part, tree: Directive[]): boolean {
  const nodes = walk(tree)
  const named = (name: string) => nodes.filter((n) => n.d.name === name)
  const has = (name: string) => nodes.some((n) => n.d.name === name)
  const listens = named('listen').map((n) => n.d.args)
  const servers = named('server').filter((n) => n.d.block)

  switch (k.type) {
    case 'any':
      return true
    case 'param': {
      const hit = (w: string) => (k.parameter.endsWith('=') ? w.startsWith(k.parameter) : w === k.parameter)
      const { block } = k
      if (block) return named(k.directive).some((n) => !n.d.block && inside(n, block) && n.d.args.some(hit))
      return named(k.directive).some(({ d }) =>
        d.block
          ? d.block.some((x) => !x.block && [x.name, ...x.args].join(' ') === k.parameter)
          : d.args.slice(d.name === 'resolver' ? 0 : 1).some(hit),
      )
    }
    case 'var': {
      const all = strings(nodes)
      if ('prefix' in k)
        return (
          namesWith(all, k.prefix.slice(1)).some((n) => !k.except?.includes(`$${n}`)) ||
          (k.orDirective !== undefined && named(k.orDirective).some((n) => n.d.args[0] !== 'off'))
        )
      const name = k.name.slice(1)
      if (!usesName(all, name)) return false
      if (!k.beforeBody) return true
      const used = nodes.filter((n) => usesName(strings([n]), name))
      return !used.every((n) => AFTER_BODY.includes(n.d.name)) || !isWhole(nodes, used) || nodes.some((n) => readsBeforeBody(n.d))
    }
    case 'uses':
      return 'directives' in k ? k.directives.some(has) : has(k.directive)
    case 'fileLacks':
    case 'fileHas':
    case 'missingDir':
      return has(k.directive)
    case 'usesWith':
      return named(k.directive).some((n) => hasArgs(n.d, k.args))
    case 'usesVar':
      return named(k.directive).some((n) => n.d.args.some((a) => a.includes('$')))
    case 'usesWithout':
      return places(tree).some(
        (p) =>
          k.directives.every((d) => inEffect(p, d).length) &&
          !inEffect(p, k.without).length &&
          !excluded(p, k.unless) &&
          (!k.without.startsWith('ssl_') || canUseTls(p)),
      )
    case 'absent':
      return tlsDefaultServers(tree).some((p) => !inEffect(p, k.directive).length)
    case 'unset':
      return places(tree).some((p) => servesRequests(p) && !inEffect(p, k.directive).length && !excluded(p, k.unless))
    case 'includeWildcard':
      return named(k.directive).some((n) => n.d.block?.some((x) => x.name === 'include' && /[*?[]/.test(x.args[0] ?? '')))
    case 'longParamName':
      return named(k.directive).some((n) => new TextEncoder().encode(n.d.args[0] ?? '').length > 127)
    case 'longLocation':
      return named('location').some(({ d }) => {
        const path = (['=', '^~'].includes(d.args[0]) ? d.args[1] : d.args[0]) ?? ''
        return !/^[~=^]/.test(path) && path.length > 255
      })
    case 'rewriteCaptures':
      return named('rewrite').some(
        (n) =>
          new Set([...(n.d.args[1] ?? '').matchAll(/\$(?:\{(\d)\}|(\d))/g)].map((c) => c[1] ?? c[2])).size > 1 &&
          capturesCanOverlap(n.d.args[0] ?? ''),
      )
    case 'rewriteEscapes':
      return (
        named('rewrite').some((n) => escapesCapture(n.d)) || (has('rewrite') && named('set').some((n) => CAPTURE.test(n.d.args[1] ?? '')))
      )
    case 'sharesSum100':
      return named('split_clients').some((n) => n.d.block?.reduce((sum, x) => sum + share(x.name), 0) === 10000)
    case 'mapRegex': {
      const maps = named('map').filter((n) => n.d.block?.some((x) => x.name.startsWith('~')))
      if (!maps.length) return false
      return !isWhole(nodes, maps) || maps.some((n) => n.d.block?.some((x) => x.name === 'volatile')) || usesCapture(strings(nodes))
    }
    case 'inBlock':
      return named(k.directive).some((n) => !n.d.block && inside(n, k.block))
    case 'streamNoHandler':
      return servers.some((n) => inside(n, 'stream') && !n.d.block?.some((x) => ['proxy_pass', 'return', 'pass'].includes(x.name)))
    case 'ipv6Brackets':
      return named(k.directive).some((n) => /^\[[^\]\s]*\]$/.test(n.d.args[0] ?? ''))
    case 'proxyPassUri':
      return named('proxy_pass').some((n) => hasProxyPassUri(n.d.args[0] ?? ''))
    case 'together':
      if (k.inherited) {
        const { at } = k.inherited
        return places(tree).some(
          (p) => inEffect(p, at).length && k.all.every((x) => matches(x, inEffect(p, 'directive' in x ? x.directive : 'proxy_pass'))),
        )
      }
      return nodes.some(({ d }) => {
        if (!d.block || !['location', 'server'].includes(d.name)) return false
        const own = d.block.filter((x) => !x.block)
        return k.all.every((p) => matches(p, own))
      })
    case 'predicateLocation':
      return named('location').some((n) => n.d.args[0]?.startsWith('$') && inside(n, 'location') === k.nested)
    case 'protocolRedefined':
      return protocolRedefined(listens)
    case 'http2': {
      const value = (list: Directive[]) => list.findLast((d) => d.name === 'http2')?.args[0]
      return (
        listens.some((a) => a.includes('http2')) ||
        servers.some(
          (n) =>
            !inside(n, 'mail') &&
            !inside(n, 'stream') &&
            (value(n.d.block ?? []) ?? value(n.parents[n.parents.length - 1]?.block ?? tree)) === 'on',
        )
      )
    }
    case 'mailProtocol':
      return tree.findLast((d) => d.name === 'protocol')?.args[0] === k.protocol || servers.some((n) => mailProtocol(n) === k.protocol)
  }
}

export function toCheck(k: Condition | Part, tree: Directive[]): string[] {
  if (k.type !== 'fileHas' && k.type !== 'fileLacks' && k.type !== 'missingDir') return []
  const used = walk(tree).filter((n) => n.d.name === k.directive && n.d.args.length > 0)
  return [...new Set(used.map((n) => n.d.args.join(' ')))]
}
