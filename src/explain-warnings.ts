import type { Directive, Message, Place } from '@shinagawa-web/twinx-engine'
import { conflictOf, isListenHttp2 } from './check-view'
import type { At } from './explain'
import { listenKey } from './match'

export type WarningExplanation = {
  kind: 'listen-http2'
  count: number
  servers: number
  add: 'all' | 'some' | 'none'
  others: At[]
}

export type ConflictExplanation = {
  kind: 'server-name'
  names: string[]
  servers: At[]
  message: string
}

type Server = { at: Place; listens: Directive[]; http2: string | null; names: string[] }

const http2In = (block: Directive[]): string | null => block.find((d) => d.name === 'http2')?.args[0]?.toLowerCase() ?? null

const serversOf = (tree: Directive[]): Server[] =>
  tree.flatMap(({ name, block: http }) =>
    name !== 'http' || !http
      ? []
      : http.flatMap(({ name, block, at }) => {
          if (name !== 'server' || !block) return []
          const listens = block.filter((d) => d.name === 'listen')
          const names = block.filter((d) => d.name === 'server_name').flatMap((d) => d.args.map((name) => name.toLowerCase()))
          return [{ at, listens, http2: http2In(block) ?? http2In(http), names }]
        }),
  )

const isTcp = ({ args }: Directive) => !args.includes('quic')
const hasHttp2 = ({ args }: Directive) => args.slice(1).includes('http2')
const addressOf = ({ args }: Directive) => listenKey((args[0] ?? '').toLowerCase())
const placeOf = ({ line, file }: Place, isOneFile: boolean): At => ({ line: line ?? 0, file: isOneFile ? null : file })

export const explainWarnings = (tree: Directive[], warnings: Message[]): WarningExplanation | null => {
  const http2 = warnings.filter(isListenHttp2)
  const isWarned = (d: Directive) => isTcp(d) && hasHttp2(d) && http2.some(({ file, line }) => d.at.file === file && d.at.line === line)
  const all = serversOf(tree)
  const warned = all.filter((s) => s.listens.some(isWarned))
  if (warned.length === 0 || warned.some((s) => s.http2 === 'off')) return null
  const without = warned.filter((s) => s.http2 === null).length
  const addresses = new Set(warned.flatMap((s) => s.listens.filter(isWarned).map(addressOf)))
  const sharing = all.filter(({ listens, http2 }) => {
    if (http2 !== null || listens.some(hasHttp2)) return false
    const own = listens.length === 0 ? ['*:80'] : listens.filter(isTcp).map(addressOf)
    return own.some((address) => addresses.has(address))
  })
  const { file } = http2[0]
  const isOneFile = [...http2, ...sharing.map((s) => s.at)].every((at) => at.file === file)
  return {
    kind: 'listen-http2',
    count: http2.length,
    servers: warned.length,
    add: without === 0 ? 'none' : without === warned.length ? 'all' : 'some',
    others: sharing.map(({ at }) => placeOf(at, isOneFile)),
  }
}

type Conflict = { name: string; address: string; shared: string; first: Server; later: Server }

const conflictsOf = (servers: Server[]): Conflict[] => {
  const taken = new Map<string, { name: string; server: Server }>()
  const conflicts: Conflict[] = []
  const take = (server: Server, socket: string, name: string) => {
    for (const key of name.startsWith('.') ? [name.slice(1), `*${name}`] : [name]) {
      const earlier = taken.get(`${socket} ${key}`)
      if (earlier && earlier.server !== server) {
        const shared = earlier.name === name ? name : key
        const address = socket.slice(socket.indexOf(' ') + 1)
        conflicts.push({ name, address, shared, first: earlier.server, later: server })
        return
      }
      if (!earlier) taken.set(`${socket} ${key}`, { name, server })
    }
  }
  for (const server of servers) {
    const { listens } = server
    const sockets = new Set(listens.length === 0 ? ['tcp *:80'] : listens.map((d) => `${isTcp(d) ? 'tcp' : 'quic'} ${addressOf(d)}`))
    const names = server.names.length === 0 ? [''] : server.names.filter((name) => !name.startsWith('~'))
    for (const socket of sockets) for (const name of names) take(server, socket, name)
  }
  return conflicts
}

const isExplained = (name: string, servers: Server[]): boolean =>
  servers.every(({ at }, i) => servers.findIndex((s) => s.at.file === at.file && s.at.line === at.line) === i) &&
  ((name !== '' && name !== '_') || servers.every((s) => s.names.every((own) => own === '_')))

export const explainConflicts = (tree: Directive[], warnings: Message[]): ConflictExplanation[] => {
  const all = serversOf(tree)
  const conflicts = conflictsOf(all)
  const main = tree.find((d) => d.name === 'http')?.at.file
  const groups = new Map<string, { names: Set<string>; servers: Server[]; message: string }>()
  for (const warning of warnings) {
    const { message } = warning
    const warned = conflictOf(warning)
    if (!warned) continue
    const address = listenKey(warned.address.toLowerCase())
    const found = conflicts.filter((c) => c.name === warned.name && c.address === address)
    if (found.length !== warnings.filter((w) => w.message === message).length) continue
    for (const { shared, first } of found) {
      const later = found.filter((c) => c.shared === shared && c.first === first).map((c) => c.later)
      const servers = [...new Set([first, ...later])]
      if (!isExplained(shared, servers)) continue
      const kind = shared === '' || shared === '_' ? shared : 'named'
      const key = `${kind} ${servers.map((s) => all.indexOf(s)).join(' ')}`
      const names = groups.get(key)?.names ?? new Set()
      groups.set(key, { names: names.add(shared), servers, message })
    }
  }
  return [...groups.values()].map(({ names, servers, message }) => {
    const isOneFile = servers.every((s) => s.at.file === main)
    return { kind: 'server-name', names: [...names], servers: servers.map((s) => placeOf(s.at, isOneFile)), message }
  })
}
