import type { Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import type { Explanation } from './explain'
import { headsAt } from './explain-advice'
import { atOf } from './explain-by-text'
import { isSame } from './explain-silent'
import { changed, headOf } from './look-past'
import { isSocket, listenKey } from './match'

type What = 'default' | 'listen' | 'options'
type Listen = { server: Directive; listen: Directive }

const ERRORS: [What, RegExp][] = [
  ['default', /^a duplicate default server for (.+)$/],
  ['listen', /^a duplicate listen (.+)$/],
  ['options', /^duplicate listen options for (.+)$/],
]

export const isDefault = (word: string): boolean => word === 'default_server' || word === 'default'
const isOf = { default: isDefault, listen: () => true, options: isSocket }

const listensIn = ({ name, block }: Directive): Listen[] =>
  name !== 'http' && name !== 'stream'
    ? []
    : (block ?? [])
        .filter((d) => d.name === 'server')
        .flatMap((server) => (server.block ?? []).filter((d) => d.name === 'listen').map((listen) => ({ server, listen })))

export const keyOf = (address = ''): string => listenKey(/^unix:/i.test(address) ? address : address.toLowerCase())
export const isUdp = ({ args }: Directive): boolean => args.includes('quic') || args.includes('udp')

const pairOf = (listens: Listen[], what: What, address: string, error: Message): [Directive, Directive] | null => {
  const same = listens.filter(
    ({ listen: { args } }) => keyOf(args[0]) === keyOf(address) && (what === 'listen' || args.slice(1).some(isOf[what])),
  )
  for (const [i, { server, listen }] of same.entries()) {
    if (!samePlace(listen.at, error)) continue
    const earlier = same.slice(0, i).find((l) => isUdp(l.listen) === isUdp(listen) && (what !== 'listen' || l.server === server))
    if (earlier) return [earlier.listen, listen]
  }
  return null
}

export const blank = (text: string, start: number, end: number): string =>
  text.slice(0, start) + text.slice(start, end).replace(/[^\n]/g, ' ') + text.slice(end)

export const explainListen = (
  files: Files,
  error: Message,
  check: (files: Files) => Message | null,
  tree: () => Directive[] | null,
): Explanation | null => {
  const { file, line, message } = error
  const [what, re] = ERRORS.find(([, re]) => re.test(message)) ?? []
  const address = re?.exec(message)?.[1]
  if (!what || !address || file === null || line === null) return null
  const pair = (tree() ?? []).map((d) => pairOf(listensIn(d), what, address, error)).find((found) => found !== null)
  if (!pair) return null
  const [earlier, later] = pair
  const isLater = (args: string[]) => JSON.stringify(args) === JSON.stringify(later.args)
  const heads = headsAt(files, later.at, 'listen', isLater)
  if (heads.length === 1 && samePlace(earlier.at, later.at) && isLater(earlier.args)) return null
  const isFixed = heads.some(({ words }) => {
    const next = changed(files[file], (text) =>
      what === 'listen'
        ? blank(text, words[0].start, headOf(text, words[0].start).end + 1)
        : words.reduce((left, { start, end }, i) => (i > 1 && isOf[what](later.args[i - 1]) ? blank(left, start, end) : left), text),
    )
    return !isSame(check({ ...files, [file]: next }), error)
  })
  if (!isFixed) return null
  const options = what === 'listen' ? [] : [...new Set(later.args.slice(1).filter(isOf[what]))]
  const merge = {
    default: false,
    listen: earlier.args.length + later.args.length > 2,
    options: options.some((o) => !earlier.args.includes(o)),
  }[what]
  return { kind: 'duplicate-listen', what, address, line, file, earlier: atOf(earlier, file), options, merge }
}
