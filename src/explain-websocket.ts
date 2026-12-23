import type { CheckAnswer, Directive, Files } from '@shinagawa-web/twinx-engine'
import { UNREAD, withUnread, withWord } from './explain-resolver'
import { CONTEXTS } from './look-past'

export type WebsocketExplanation = {
  kind: 'websocket'
  cause: 'version' | 'connection' | 'both'
  file: string
  line: number
  add: string[]
  fixed: string | null
}

type Fault = { at: Directive; add: string[] }

const HTTP11 = 'proxy_http_version 1.1;'
const CONNECTION = 'proxy_set_header Connection "upgrade";'
const FIRST_MINOR_WITH_HTTP11 = 29
export const HOLDS_NO_HEADER =
  /(?:^|\/)(?:mime\.types|(?:fastcgi|uwsgi|scgi)_params|fastcgi\.conf|koi-utf|koi-win|win-utf|options-ssl-nginx\.conf)$/
const NO_UPGRADE = /^(?:close|keep-alive)?$/i

const passesIn = (block: Directive[], outer: Directive[][] = []): Directive[][][] => {
  const around = [block, ...outer]
  return block.flatMap((d) => {
    if (d.block) return CONTEXTS.has(d.name) ? passesIn(d.block, around) : []
    return d.name === 'proxy_pass' ? [around] : []
  })
}

const inEffect = (around: Directive[][], name: string): Directive[] | null => {
  const block = around.find((inside) => inside.some((d) => d.name === name || d.name === UNREAD)) ?? []
  return block.some((d) => d.name === UNREAD) ? null : block.filter((d) => d.name === name)
}

const faultsOf = (around: Directive[][], isHttp10: boolean): Fault[] => {
  const headers = inEffect(around, 'proxy_set_header')
  const versions = inEffect(around, 'proxy_http_version')
  if (!headers || !versions) return []
  const named = (name: string) => headers.filter(({ args }) => args[0]?.toLowerCase() === name)
  const upgrade = named('upgrade').find(({ args }) => args[1])
  const connections = named('connection')
  const [version] = versions
  if (!upgrade || version?.args[0] === '2') return []
  if (connections.length > 0 && connections.every(({ args }) => NO_UPGRADE.test(args[1] ?? ''))) return []
  const add = [...(!version && isHttp10 ? [HTTP11] : []), ...(connections.length === 0 ? [CONNECTION] : [])]
  return [...(add.length > 0 ? [{ at: upgrade, add }] : []), ...(version?.args[0] === '1.0' ? [{ at: version, add: [] }] : [])]
}

const causeOf = (add: string[]): WebsocketExplanation['cause'] =>
  add.length > 1 ? 'both' : add[0] === CONNECTION ? 'connection' : 'version'

export const explainWebsocket = (
  files: Files,
  { notes }: Pick<CheckAnswer, 'notes'>,
  nginx: string,
  treeIn: (files: Files) => Directive[] | null,
): WebsocketExplanation[] => {
  const isHttp10 = Number(nginx.split('.')[1]) < FIRST_MINOR_WITH_HTTP11
  const faults = (treeIn(withUnread(files, notes, HOLDS_NO_HEADER)) ?? [])
    .filter(({ name }) => name === 'http')
    .flatMap(({ block }) => passesIn(block ?? []))
    .flatMap((around) => faultsOf(around, isHttp10))
  const groups = new Map<string, Fault>()
  for (const { at, add } of faults) {
    const key = JSON.stringify([at.name, at.at])
    const known = groups.get(key)?.add ?? []
    groups.set(key, { at, add: [HTTP11, CONNECTION].filter((line) => known.includes(line) || add.includes(line)) })
  }
  const order = Object.keys(files)
  return [...groups.values()]
    .flatMap(({ at, add }): WebsocketExplanation[] => {
      const { file, line } = at.at
      if (file === null || line === null) return []
      const fixed = add.length > 0 ? null : (withWord(files, at, (word) => word.replace('1.0', '1.1'))?.fixed ?? null)
      return [{ kind: 'websocket', cause: causeOf(add), file, line, add, fixed }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
}
