import type { CheckAnswer, Directive, Files } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import type { At } from './explain'
import { prefixOf } from './explain-advice'
import { isDefault, isUdp } from './explain-listen'
import { UNREAD, withUnread } from './explain-resolver'
import { named } from './explain-ssl'
import { HOLDS_NO_HEADER } from './explain-websocket'

export type SelfExplanation = {
  kind: 'self'
  file: string
  line: number
  target: string
  port: number
  listen: (At & { address: string }) | null
  fixed: null
}

type Socket = { host: string; from: number; to: number; listen: Directive | null }
type Server = { own: Directive[]; sockets: Socket[]; names: string[]; isSure: boolean; setting: (name: string) => string | undefined }
type Entry = { server: Server; socket: Socket }
type Http = { servers: Server[]; upstreams: Directive[]; block: Directive[] }
type Pass = { directive: Directive; location: Directive; around: Directive[][] }
type Target = { host: string; port: number; isSecond?: boolean }
type Url = { host: string; port: number; isTls: boolean; hasPort: boolean; path: string | null }

const URL = /^(https?):\/\/(\[[^\]]+\]|[^/:?#[\]$]+)(?::(\d+))?(\/[^?$]*)?$/i
const ADDRESS = /^(?:(.*):)?(\d+)(?:-(\d+))?$/
const EVERY_ADDRESS = new Map([
  ['127.0.0.1', '*'],
  ['[::1]', '[::]'],
])
const NO_ADDRESS = new Set(['*', '[::]'])
const NO_NAME = /^_?$|,|:\d+$/
const SAME_HOST = /^\$(?:http_)?host(?::(?:\d+|\$\w+))?$/
const ENDS_BEFORE = new Set(['if', 'return', UNREAD])
const MAY_ANSWER_OTHERWISE = new Set(['if', 'rewrite', 'return', 'try_files', 'internal', UNREAD])

const hostOf = (host: string): string => {
  const name = host.toLowerCase()
  return name === '' || name === '0.0.0.0' ? '*' : name === 'localhost' ? '127.0.0.1' : name
}

const rangeOf = (address: string): Target & { to: number } => {
  const [whole, host = '', from, to = from] = ADDRESS.exec(address) ?? []
  return whole === undefined ? { host: hostOf(address), port: 80, to: 80 } : { host: hostOf(host), port: Number(from), to: Number(to) }
}

const socketsIn = (own: Directive[]): Socket[] => {
  const listens = named(own, 'listen')
  if (listens.length === 0) return [{ host: '*', from: 80, to: 80, listen: null }]
  return listens
    .filter((listen) => !isUdp(listen) && !/^unix:/i.test(listen.args[0] ?? ''))
    .map((listen) => {
      const { host, port, to } = rangeOf(listen.args[0] ?? '')
      return { host, from: port, to, listen }
    })
}

const httpOf = (block: Directive[]): Http => {
  const servers = block.flatMap((d, i): Server[] => {
    if (d.name !== 'server') return []
    const own = d.block ?? []
    const names = named(own, 'server_name').flatMap(({ args }) => args.map((name) => name.toLowerCase()))
    const isSure = named(block.slice(0, i), UNREAD).length === 0
    const setting = (name: string) => (named(own, name)[0] ?? named(block, name)[0])?.args[0]?.toLowerCase()
    return [{ own, sockets: socketsIn(own), names, isSure, setting }]
  })
  return { servers, upstreams: named(block, 'upstream'), block }
}

const passesIn = (block: Directive[], outer: Directive[][]): Pass[] =>
  named(block, 'location').flatMap((location) => {
    const own = location.block ?? []
    const around = [own, ...outer]
    return [...named(own, 'proxy_pass').map((directive) => ({ directive, location, around })), ...passesIn(own, around)]
  })

const locationsIn = (block: Directive[]): Directive[] =>
  named(block, 'location').flatMap((location) => [location, ...locationsIn(location.block ?? [])])

const urlOf = (url: string): Url | null => {
  const [whole, scheme = '', host = '', port, path = null] = URL.exec(url) ?? []
  if (whole === undefined) return null
  const isTls = scheme.toLowerCase() === 'https'
  return { isTls, host: host.toLowerCase(), port: Number(port ?? (isTls ? 443 : 80)), hasPort: port !== undefined, path }
}

const bothOf = (host: string, port: number): Target[] => [
  { host: hostOf(host), port },
  ...(host.toLowerCase() === 'localhost' ? [{ host: '[::1]', port, isSecond: true }] : []),
]

const targetsOf = ({ host, port, hasPort }: Url, upstreams: Directive[]): Target[] => {
  const upstream = upstreams.find(({ args }) => args[0]?.toLowerCase() === host)
  if (!upstream) return bothOf(host, port)
  const block = upstream.block ?? []
  const isUnsure = hasPort || block.some(({ name, args }) => name === UNREAD || (name === 'server' && args.includes('down')))
  return isUnsure
    ? []
    : named(block, 'server').flatMap(({ args: [address = ''] }) => {
        const { port } = rangeOf(address)
        return bothOf(/^localhost(?::\d+)?$/i.test(address) ? 'localhost' : rangeOf(address).host, port)
      })
}

const entriesAt = (servers: Server[], host: string, port: number): Entry[] => {
  const on = (address: string | undefined): Entry[] =>
    servers.flatMap((server) => {
      const socket = server.sockets.find((s) => s.host === address && s.from <= port && port <= s.to)
      return socket ? [{ server, socket }] : []
    })
  const exact = on(host)
  return exact.length > 0 ? exact : on(EVERY_ADDRESS.get(host))
}

const mayMatch = (name: string, host: string): boolean => {
  if (name.startsWith('~')) return true
  if (name.endsWith('.*')) return host.startsWith(name.slice(0, -1))
  return name === host || (/^\*?\./.test(name) && `.${host}`.endsWith(name.replace(/^\*/, '')))
}

const sentHost = (around: Directive[][], host: string): string => {
  const headers = around.map((block) => named(block, 'proxy_set_header')).find((found) => found.length > 0) ?? []
  const value = headers.find(({ args }) => args[0]?.toLowerCase() === 'host')?.args[1]?.replace(/[{}]/g, '') ?? '$proxy_host'
  return /^\$proxy_host(?!\w)/.test(value) ? host : value.toLowerCase()
}

const isAnsweredBy = (server: Server, entries: Entry[], sent: string): boolean => {
  const index = entries.findIndex((entry) => entry.server === server)
  if (index < 0 || sent === '') return false
  const others = entries.filter((_, i) => i !== index).map((entry) => entry.server)
  const marked = entries.findIndex(({ socket }) => socket.listen?.args.slice(1).some(isDefault))
  const isFirst = marked < 0 ? index === 0 && server.isSure : marked === index
  if (SAME_HOST.test(sent)) {
    const earlier = entries.slice(0, index).flatMap((entry) => entry.server.names)
    return isFirst || server.names.some((name) => !NO_NAME.test(name) && !earlier.includes(name))
  }
  if (!isFirst) return false
  const host = sent.replace(/:\d+$/, '')
  return others.length === 0 || (!host.includes('$') && !others.some(({ names }) => names.some((name) => mayMatch(name, host))))
}

const takesRequest = (entries: Entry[], isTls: boolean): boolean => {
  const has = (word: string) => entries.some(({ socket }) => socket.listen?.args.includes(word))
  const isOn = (name: string) => entries.some(({ server }) => (server.setting(name) ?? 'off') !== 'off')
  if (has('proxy_protocol') || (isTls && (isOn('ssl_verify_client') || isOn('ssl_reject_handshake')))) return false
  return isTls === (has('ssl') || isOn('ssl'))
}

const isSameLocation = (path: string | null, location: Directive, server: Server): boolean => {
  if (path === null) return true
  const prefix = prefixOf(location.args)
  if (!prefix || !path.startsWith(prefix)) return false
  if (path === prefix) return true
  return !locationsIn(server.own).some(({ args }) => {
    if (args[0]?.startsWith('@')) return false
    const other = prefixOf(args) ?? (args[0] === '=' ? args[1] : /^=./.test(args[0] ?? '') ? args[0].slice(1) : null)
    return other === null || (other.length > prefix.length && (other.startsWith(path) || path.startsWith(other)))
  })
}

const socketOf = ({ servers, upstreams, block }: Http, server: Server, { directive, location, around }: Pass): (Target & Socket) | null => {
  const url = urlOf(directive.args[0] ?? '')
  if (!url || around[0].some(({ name }) => MAY_ANSWER_OTHERWISE.has(name)) || !isSameLocation(url.path, location, server)) return null
  if ([...around, block].some((inside) => named(inside, 'deny').length > 0)) return null
  const sent = sentHost([...around, block], url.host)
  const found = targetsOf(url, upstreams).flatMap((target) => {
    const entries = NO_ADDRESS.has(target.host) ? [] : entriesAt(servers, target.host, target.port)
    if (target.isSecond && entries.length === 0) return []
    const socket = entries.find((entry) => entry.server === server)?.socket
    return socket && takesRequest(entries, url.isTls) && isAnsweredBy(server, entries, sent) ? [{ ...socket, ...target }] : [null]
  })
  return found.every((one) => one !== null) ? (found[0] ?? null) : null
}

const listenOf = ({ listen }: Socket, file: string): SelfExplanation['listen'] =>
  listen && listen.at.line !== null
    ? { address: listen.args[0], line: listen.at.line, file: listen.at.file === file ? null : listen.at.file }
    : null

export const explainSelf = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  treeIn: (files: Files) => Directive[] | null,
): SelfExplanation[] => {
  const order = Object.keys(files)
  const seen = new Set<string>()
  return named(treeIn(withUnread(files, notes, HOLDS_NO_HEADER)), 'http')
    .map(({ block }) => httpOf(block ?? []))
    .flatMap((http) =>
      http.servers
        .filter(({ own }) => !own.some(({ name }) => ENDS_BEFORE.has(name)))
        .flatMap((server) =>
          passesIn(server.own, [server.own]).flatMap((pass): SelfExplanation[] => {
            const { at, args } = pass.directive
            const { file, line } = at
            const key = JSON.stringify([at, args])
            if (file === null || line === null || seen.has(key) || (error && samePlace(error, at))) return []
            const socket = socketOf(http, server, pass)
            if (!socket) return []
            seen.add(key)
            const target = args[0].replace(/^\w+:\/\/([^/]+).*$/, '$1')
            return [{ kind: 'self', file, line, target, port: socket.port, listen: listenOf(socket, file), fixed: null }]
          }),
        ),
    )
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
}
