import type { CheckAnswer, Directive, Files } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { KNOWN_INCLUDES, UNREAD, withUnread } from './explain-resolver'
import { named } from './explain-ssl'
import { useOf } from './explain-variable'
import { directivesIn } from './look-past'

export type OriginExplanation = {
  kind: 'origin'
  file: string
  line: number
  variable: string
}

const ORIGIN = /^\$(?:http_origin|\{http_origin\})$/i
const USES_ORIGIN = useOf('http_origin')
const ON_METHOD = /^\(\s*\$request_method(?!\w)(?![\s\S]*\$[\w{])/i
const READS = new Set(['if', 'map', 'set'])

const mayCheck = ({ name, args }: Directive): boolean => name === 'valid_referers' || (READS.has(name) && USES_ORIGIN.test(args.join(' ')))

const isEntered = ({ name, args }: Directive): boolean => name === 'location' || (name === 'if' && ON_METHOD.test(args.join(' ')))

const placesIn = (block: Directive[]): Directive[][] =>
  named(block, UNREAD).length > 0 ? [] : [block, ...block.filter(isEntered).flatMap((d) => placesIn(d.block ?? []))]

const headersOf = (block: Directive[], header: string): Directive[] =>
  named(block, 'add_header').filter(({ args }) => args[0]?.toLowerCase() === header)

const openIn = (http: Directive[]): Directive[] => {
  if (named(http, 'map').some(mayCheck)) return []
  const blocks = [http, ...named(http, 'server').map(({ block }) => block ?? [])]
  return blocks
    .filter((block) => !directivesIn(block).some(mayCheck))
    .flatMap(placesIn)
    .filter((place) => headersOf(place, 'access-control-allow-credentials').some(({ args }) => args[1] === 'true'))
    .flatMap((place) => headersOf(place, 'access-control-allow-origin').filter(({ args }) => ORIGIN.test(args[1] ?? '')))
}

export const explainOrigin = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  treeIn: (files: Files) => Directive[] | null,
): OriginExplanation[] => {
  const order = Object.keys(files)
  const seen = new Set<string>()
  return named(treeIn(withUnread(files, notes, KNOWN_INCLUDES)), 'http')
    .flatMap(({ block }) => openIn(block ?? []))
    .flatMap(({ at, args: [, variable] }) => {
      const { file, line } = at
      const key = JSON.stringify([file, line])
      if (file === null || line === null || seen.has(key) || (error && samePlace(error, at))) return []
      seen.add(key)
      return [{ kind: 'origin' as const, file, line, variable }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
}
