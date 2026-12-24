import type { CheckAnswer, Directive, Files } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { KNOWN_INCLUDES, UNREAD, withUnread } from './explain-resolver'
import { named } from './explain-ssl'

export type RealIpExplanation = {
  kind: 'realIp'
  file: string
  line: number
  value: string
}

const EVERY_ADDRESS = /\/0+$/
const NOT_AN_ADDRESS = new Set(['all', 'unix:'])

const isAccess = ({ name }: Directive): boolean => name === 'allow' || name === 'deny'

const namesAddress = (d: Directive): boolean => isAccess(d) && !NOT_AN_ADDRESS.has(d.args[0] ?? '')

const placesIn = (block: Directive[], outer: Directive[][]): Directive[][][] => {
  const around = [block, ...outer]
  return [around, ...named(block, 'location').flatMap((d) => placesIn(d.block ?? [], around))]
}

const trustedIn = (around: Directive[][]): Directive[] => {
  const http = around.length - 1
  const trusting = around.findIndex((block) => named(block, 'set_real_ip_from').length > 0)
  const limiting = around.findIndex((block) => block.some(isAccess))
  if (trusting < 0 || limiting < 0 || !around[limiting].some(namesAddress)) return []
  const isHeldInHttp = trusting === http || limiting === http
  const held = around.slice(Math.min(trusting, limiting), isHeldInHttp ? undefined : http)
  const [header] = around.flatMap((block) => named(block, 'real_ip_header'))
  if (header?.args[0] === 'proxy_protocol' || held.some((block) => named(block, UNREAD).length > 0)) return []
  if (around.some((block) => named(block, 'internal').length > 0)) return []
  return named(around[trusting], 'set_real_ip_from').filter(({ args }) => EVERY_ADDRESS.test(args[0] ?? ''))
}

const openIn = (http: Directive[]): Directive[] =>
  named(http, 'server')
    .flatMap(({ block }) => placesIn(block ?? [], [http]))
    .flatMap(trustedIn)

export const explainRealIp = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  treeIn: (files: Files) => Directive[] | null,
): RealIpExplanation[] => {
  const order = Object.keys(files)
  const seen = new Set<string>()
  return named(treeIn(withUnread(files, notes, KNOWN_INCLUDES)), 'http')
    .flatMap(({ block }) => openIn(block ?? []))
    .flatMap(({ at, args: [value] }) => {
      const { file, line } = at
      const key = JSON.stringify([file, line])
      if (file === null || line === null || seen.has(key) || (error && samePlace(error, at))) return []
      seen.add(key)
      return [{ kind: 'realIp' as const, file, line, value }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
}
