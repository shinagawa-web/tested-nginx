import type { Directive } from './config'
import type { Condition, Only, Part, Setting } from './data'

type Node = { d: Directive; parents: Directive[] }

const walk = (list: Directive[], parents: Directive[] = []): Node[] =>
  list.flatMap((d) => [{ d, parents }, ...walk(d.block ?? [], [...parents, d])])
const inside = (n: Node, block: string) => n.parents.some((p) => p.name === block)
const words = (s: string) => s.trim().split(/\s+/)

const MAIL_PORTS: Record<string, string> = { 25: 'smtp', 110: 'pop3', 143: 'imap', 465: 'smtp', 587: 'smtp', 993: 'imap', 995: 'pop3' }
const PROTOCOLS = ['ssl', 'http2', 'proxy_protocol']
const SOCKET_FLAGS = ['reuseport', 'bind', 'deferred']
const SOCKET_VALUES = ['backlog=', 'rcvbuf=', 'sndbuf=', 'accept_filter=', 'setfib=', 'fastopen=', 'so_keepalive=', 'ipv6only=']

export function listenKey(address: string) {
  if (address.startsWith('unix:')) return address
  const s = /^\d+$/.test(address) ? `*:${address}` : /:\d+$/.test(address) ? address : `${address}:80`
  return s.replace(/^0\.0\.0\.0:/, '*:')
}

export const isSocket = (o: string) => SOCKET_FLAGS.includes(o) || SOCKET_VALUES.some((p) => o.startsWith(p))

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

const fromLocation = (levels: Level[]) => {
  const location = levels.findLastIndex((l) => l.name === 'location')
  return location < 0 ? levels : levels.slice(location)
}

function inEffect({ levels }: Place, name: string): Directive[] {
  const names = name === 'alias' ? ['alias', 'root'] : [name]
  const isPass = name.endsWith('_pass')
  const inherited = isPass ? fromLocation(levels) : levels
  if (isPass && inherited.some((l) => ['server', ...MODULES].includes(l.name))) return []
  const level = inherited.findLast((l) => names.some((x) => lines(l, x).length))
  if (!level || (name === 'alias' && level.args[0]?.startsWith('~'))) return []
  return lines(level, name)
}

const excluded = (p: Place, unless: readonly Setting[] = []) => unless.some((u) => inEffect(p, u.directive).some((d) => hasArgs(d, u.args)))

const isMissing = (d: Directive) => d.missing === true && !/(^|\/)mime\.types$/.test(d.args[0] ?? '')
const mayInclude = (block: Directive[]) => block.some(isMissing)

function surelySet({ levels }: Place, { directive, args }: Setting) {
  const at = levels.findLastIndex((l) => lines(l, directive).length)
  return at >= 0 && lines(levels[at], directive).some((d) => hasArgs(d, args)) && !levels.slice(at + 1).some((l) => mayInclude(l.block))
}

function usedUnless(tree: Directive[], name: string, unless: readonly Setting[]) {
  const nodes = walk(tree)
  const pass = `${name.split('_')[0]}_pass`
  const noPass = !nodes.some((n) => n.d.name === pass)
  const root: Level = { name: '', args: [], block: tree }
  const http = nodes.map((n) => n.d).filter((d): d is Directive & Level => d.name === 'http' && isLevel(d))
  const seen = ({ own, levels }: Place) => (['if', 'limit_except'].includes(own.name) ? fromLocation(levels) : [own])
  const live = (p: Place) => noPass || inEffect(p, pass).length > 0 || seen(p).some((l) => mayInclude(l.block))
  const affected = (p: Place) => inEffect(p, name).length > 0 && !unless.some((u) => surelySet(p, u))
  const outside = [
    ...(!http.length || nodes.some((n) => n.d.block && mayInclude(n.d.block)) || mayInclude(tree)
      ? [{ levels: [root], own: root, module: 'http' }]
      : []),
    ...http.filter((h) => mayInclude(h.block)).map((h) => ({ levels: [root, h], own: h, module: 'http' })),
  ]
  return places(tree).some((p) => live(p) && affected(p)) || outside.some(affected)
}

function isHttp(n: Node) {
  if (inside(n, 'stream') || inside(n, 'mail')) return false
  const parent = n.parents.at(-1)
  return inside(n, 'http') || parent?.name !== 'server' || n.d.name !== 'proxy_pass' || (n.d.args[0] ?? '').includes('://')
}

const NOT_HTTP =
  /^(user|pid|lock_file|error_log|events|env|daemon|master_process|worker_\w+|load_module|pcre_jit|thread_pool|timer_resolution|working_directory|debug_points|ssl_engine|stream|mail|upstream)$/

function isStreamOrMailServer(d: Directive) {
  if (d.name !== 'server' || !d.block || d.block.some((x) => x.name === 'location')) return false
  return d.block.some(
    (x) =>
      (x.name === 'proxy_pass' && !x.args[0]?.includes('://')) || (x.name === 'protocol' && ['imap', 'pop3', 'smtp'].includes(x.args[0])),
  )
}

const onlyStreamOrMail = (tree: Directive[]) =>
  tree.some((d) => (d.block && ['stream', 'mail'].includes(d.name)) || isStreamOrMailServer(d)) &&
  tree.every((d) => NOT_HTTP.test(d.name) || isStreamOrMailServer(d))

const CHANGES_URI = /^(include|rewrite|try_files)$|lua|perl|^js_/

function leavesNoUri({ parents }: Node) {
  const location = parents.at(-1)
  if (location?.name !== 'location' || !location.block) return false
  const [first = '', second] = location.args
  const path = first === '=' ? second : first.startsWith('=') ? first.slice(1) : undefined
  return path !== undefined && /^[\w/.~-]+$/.test(path) && !walk(location.block).some((n) => CHANGES_URI.test(n.d.name))
}

const LEADS_ON =
  /_pass$|^(include|rewrite|try_files|error_page|recursive_error_pages|auth_request|mirror|ssi|add_before_body|add_after_body)$|lua|perl|^js_/

function staysLocal({ d, parents }: Node, tree: Directive[]) {
  const target = d.args.at(-1) ?? ''
  if (!/^[/@$]/.test(target)) return true
  if (!target.startsWith('@') || target.includes('$')) return false
  const blocks = [tree, ...parents.map((p) => p.block ?? [])]
  const at = blocks.findLastIndex((b) => b.some((x) => x.name === 'location' && x.args[0] === target))
  if (at < 0) return false
  const location = blocks[at].find((x) => x.name === 'location' && x.args[0] === target)
  const around = blocks.slice(0, at + 1).flatMap((b) => b.filter((x) => x.name !== 'error_page' && x.name !== 'include'))
  const answers = location?.block?.some((x) => x.name === 'return' && (x.args.length > 1 || /^[23]\d\d$/.test(x.args[0] ?? '')))
  const unseen = !answers && blocks.slice(0, at + 1).some(mayInclude)
  return !unseen && ![...around, ...walk(location?.block ?? []).map((n) => n.d)].some((x) => LEADS_ON.test(x.name))
}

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

export const mayBeElsewhere = (tree: Directive[], blocks: string[] = ['http', 'server']) =>
  !tree.some((d) => d.name === 'http' && d.block) ||
  walk(tree).some(({ d, parents }) => isMissing(d) && blocks.includes(parents.at(-1)?.name ?? ''))

type Listen = { place: Place; options: string[] }
type Address = { module: string; transport: string; listens: Listen[] }

export function addresses(tree: Directive[]): Address[] {
  const by = new Map<string, Address>()
  for (const place of places(tree))
    for (const { args } of lines(place.own, 'listen')) {
      const [address = '', ...options] = args
      const { module } = place
      const transport = ['quic', 'udp'].find((o) => options.includes(o)) ?? 'tcp'
      const key = `${module} ${transport} ${listenKey(address)}`
      const found = by.get(key) ?? { module, transport, listens: [] }
      found.listens.push({ place, options })
      by.set(key, found)
    }
  return [...by.values()]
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
const isWhole = (nodes: Node[], used: Node[]) => used.every(inModule) && !nodes.some((n) => isMissing(n.d) && inModule(n))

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

const isOn = (p: Place, name: string) => inEffect(p, name).at(-1)?.args[0] === 'on'
const hasStarttls = (p: Place) => ['on', 'only'].includes(inEffect(p, 'starttls').at(-1)?.args[0] ?? '')
const hasOption = ({ listens }: Address, option: string) => listens.some((l) => l.options.includes(option))
export const defaultServer = ({ listens }: Address) =>
  (listens.find((l) => l.options.includes('default_server') || l.options.includes('default')) ?? listens[0]).place
export const isTls = (a: Address) => hasOption(a, 'ssl') || isOn(defaultServer(a), 'ssl')
const isHttp2 = (a: Address) => hasOption(a, 'http2') || a.listens.some((l) => isOn(l.place, 'http2'))
const isPlainHttp = (a: Address) => a.module === 'http' && a.transport === 'tcp' && !isTls(a)

const tlsDefaultServers = (tree: Directive[], sslOn = false) =>
  addresses(tree)
    .filter((a) => a.transport === 'tcp')
    .filter((a) => hasOption(a, 'ssl') || hasStarttls(defaultServer(a)) || (sslOn && isTls(a)))
    .map(defaultServer)

function protocolRedefined({ listens }: Address) {
  const mask = (options: string[]) => PROTOCOLS.reduce((m, o, i) => (options.includes(o) ? m | (1 << i) : m), 0)
  const [first, ...rest] = listens.map(({ options }) => ({ now: mask(options), socket: options.some(isSocket) }))
  let all = first.now
  let socketSet = first.socket
  let last: number | null = null
  let changed = false
  let warned = false
  for (const { now, socket } of rest) {
    const added = (now | all) !== all
    const removed = (now | all) !== now
    if (added) warned ||= (socketSet && !socket) || changed || removed
    else warned ||= (socket && (removed || changed)) || (last !== null && now !== last)
    last = added ? all : now
    changed ||= added || removed
    all |= now
    socketSet ||= socket
  }
  return warned
}

const http2Elsewhere = (tree: Directive[]) =>
  mayBeElsewhere(tree) &&
  [tree, ...tree.filter((d) => d.name === 'http').map((d) => d.block ?? [])].some(
    (block) => block.findLast((d) => d.name === 'http2')?.args[0] === 'on',
  )
const http2Servers = (tree: Directive[]) => places(tree).filter((p) => p.module === 'http' && p.own.name === 'server' && isOn(p, 'http2'))
const usesHttp2 = (tree: Directive[]) =>
  walk(tree).some(({ d }) => d.name === 'listen' && d.args.includes('http2')) || http2Servers(tree).length > 0 || http2Elsewhere(tree)

const protocolsOf = (p: Place) => [...new Set(inEffect(p, 'ssl_protocols').flatMap((d) => d.args))].sort().join(' ')

const ONLY: Record<Only, (tree: Directive[]) => boolean> = {
  http2: (tree) => usesHttp2(tree) || mayBeElsewhere(tree),
  httpPass: (tree) =>
    walk(tree).some((n) => n.d.name.endsWith('_pass') && !inside(n, 'stream') && n.parents.at(-1)?.name !== 'server') ||
    mayBeElsewhere(tree, ['http', ...PLACES]),
  outsideStream: (tree) => walk(tree).some((n) => n.d.name === 'ssl_ocsp' && !inside(n, 'stream')),
  plainHttp2: (tree) =>
    http2Elsewhere(tree) ||
    http2Servers(tree).some((p) => !lines(p.own, 'listen').length) ||
    addresses(tree).some((a) => isPlainHttp(a) && isHttp2(a)),
  plainHttp2ProxyProtocol: (tree) =>
    addresses(tree).some((a) => isPlainHttp(a) && hasOption(a, 'proxy_protocol') && (isHttp2(a) || mayBeElsewhere(tree))),
  smallProxyProtocolBuffer: (tree) =>
    addresses(tree).some((a) => hasOption(a, 'proxy_protocol') && (a.module !== 'http' || isTls(a) || mayBeElsewhere(tree))),
  sslProtocolsDiffer: (tree) =>
    walk(tree).some((n) => n.d.name === 'ssl_protocols' && !inside(n, 'mail')) &&
    (mayBeElsewhere(tree, ['http', 'stream', 'server']) ||
      addresses(tree).some(
        (a) => a.module !== 'mail' && (a.transport === 'quic' || isTls(a)) && new Set(a.listens.map((l) => protocolsOf(l.place))).size > 1,
      )),
  verifiesClients: (tree) => walk(tree).some(({ d }) => d.name === 'ssl_verify_client' && d.args[0] !== 'off'),
}

export const matches = (k: Condition | Part, tree: Directive[]): boolean =>
  matchesType(k, tree) && (!('only' in k) || !k.only || ONLY[k.only](tree))

function matchesType(k: Condition | Part, tree: Directive[]): boolean {
  const nodes = walk(tree)
  const named = (name: string) => nodes.filter((n) => n.d.name === name)
  const has = (name: string) => nodes.some((n) => n.d.name === name)
  const servers = named('server').filter((n) => n.d.block)

  switch (k.type) {
    case 'any':
      return !onlyStreamOrMail(tree)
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
      if ('directives' in k) return k.directives.some(has)
      if (k.unless) return usedUnless(tree, k.directive, k.unless)
      return k.module === 'http' ? named(k.directive).some(isHttp) : has(k.directive)
    case 'errorPageToBackend':
      return named('error_page').some((n) => hasArgs(n.d, k.code) && !staysLocal(n, tree))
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
      return tlsDefaultServers(tree, k.sslOn).some((p) => !inEffect(p, k.directive).length)
    case 'tlsServer':
      return places(tree).some(
        (p) => p.module !== 'stream' && (lines(p.own, 'listen').some((d) => d.args.includes('ssl')) || isOn(p, 'ssl') || hasStarttls(p)),
      )
    case 'unset':
      return places(tree).some((p) => servesRequests(p) && !inEffect(p, k.directive).length && !excluded(p, k.unless))
    case 'includeWildcard':
      return named(k.directive).some((n) => n.d.block?.some((x) => x.name === 'include' && /[*?[]/.test(x.args[0] ?? '')))
    case 'longParamName':
      return named(k.directive).some((n) => new TextEncoder().encode(n.d.args[0] ?? '').length > 127)
    case 'longLocation':
      return named('location').some(({ d }) => {
        const path = (['=', '^~'].includes(d.args[0]) ? d.args[1] : d.args[0]) ?? ''
        return !/^[~=^]/.test(path) && new TextEncoder().encode(path).length > 255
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
      return named('proxy_pass').some((n) => hasProxyPassUri(n.d.args[0] ?? '') && !leavesNoUri(n))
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
      return addresses(tree).some((a) => a.module === 'http' && a.transport === 'tcp' && protocolRedefined(a))
    case 'http2':
      return usesHttp2(tree)
    case 'mailProtocol':
      return tree.findLast((d) => d.name === 'protocol')?.args[0] === k.protocol || servers.some((n) => mailProtocol(n) === k.protocol)
  }
}

export function toCheck(k: Condition | Part, tree: Directive[]): string[] {
  if (k.type !== 'fileHas' && k.type !== 'fileLacks' && k.type !== 'missingDir') return []
  const used = walk(tree).filter((n) => n.d.name === k.directive && n.d.args.length > 0)
  return [...new Set(used.map((n) => n.d.args.join(' ')))]
}
