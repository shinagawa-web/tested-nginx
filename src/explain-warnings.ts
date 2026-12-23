import type { Directive, Message, Place } from '@shinagawa-web/twinx-engine'
import { isListenHttp2 } from './check-view'
import type { At } from './explain'
import { listenKey } from './match'

export type WarningExplanation = {
  kind: 'listen-http2'
  count: number
  servers: number
  add: 'all' | 'some' | 'none'
  others: At[]
}

type Server = { at: Place; listens: Directive[]; http2: string | null }

const http2In = (block: Directive[]): string | null => block.find((d) => d.name === 'http2')?.args[0]?.toLowerCase() ?? null

const serversOf = (tree: Directive[]): Server[] =>
  tree.flatMap(({ name, block: http }) =>
    name !== 'http' || !http
      ? []
      : http.flatMap(({ name, block, at }) => {
          if (name !== 'server' || !block) return []
          const listens = block.filter((d) => d.name === 'listen')
          return [{ at, listens, http2: http2In(block) ?? http2In(http) }]
        }),
  )

const isTcp = ({ args }: Directive) => !args.includes('quic')
const hasHttp2 = ({ args }: Directive) => args.slice(1).includes('http2')
const addressOf = ({ args }: Directive) => listenKey((args[0] ?? '').toLowerCase())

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
    others: sharing.map(({ at }) => ({ line: at.line ?? 0, file: isOneFile ? null : at.file })),
  }
}
