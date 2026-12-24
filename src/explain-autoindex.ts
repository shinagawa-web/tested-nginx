import type { CheckAnswer, Directive, Files } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { isRegex, prefixOf } from './explain-advice'
import { KNOWN_INCLUDES, UNREAD, withUnread } from './explain-resolver'
import { named } from './explain-ssl'
import { isRestricted } from './explain-target'

export type AutoindexExplanation = {
  kind: 'autoindex'
  file: string
  line: number
}

const ANSWERS_ITSELF = /^(?:return|stub_status|empty_gif|\w+_pass)$/
const ENDS_IN_EXTENSION = /\\\.[\w()|?:]+\$$/

const takesOnlyFiles = (location: Directive): boolean => {
  const last = location.args.at(-1) ?? ''
  return isRegex(location) ? ENDS_IN_EXTENSION.test(last) : (location.args[0] ?? '').startsWith('=') && !last.endsWith('/')
}

const skipsDirectories = ({ args }: Directive): boolean => !args.slice(0, -1).some((path) => path.endsWith('/'))

const locationsIn = (block: Directive[], outer: Directive[][]): Directive[][][] =>
  named(block, 'location').flatMap((location) => {
    const own = location.block ?? []
    const around = [own, ...outer]
    return [...(takesOnlyFiles(location) ? [] : [around]), ...locationsIn(own, around)]
  })

const placesIn = (server: Directive[], http: Directive[]): Directive[][][] => {
  if (named(server, 'return').length > 0) return []
  const around = [server, http]
  const isCovered = named(server, 'location').some(({ args }) => prefixOf(args) === '/')
  return [...(isCovered ? [] : [around]), ...locationsIn(server, around)]
}

const listedIn = (around: Directive[][]): Directive[] => {
  const [own] = around
  const http = around.length - 1
  const setting = around.findIndex((block) => named(block, 'autoindex').length > 0)
  if (setting < 0 || around.some(isRestricted)) return []
  if (own.some(({ name }) => ANSWERS_ITSELF.test(name)) || named(own, 'try_files').some(skipsDirectories)) return []
  const held = around.slice(0, setting === http ? undefined : http)
  if (held.some((block) => named(block, UNREAD).length > 0)) return []
  return named(around[setting], 'autoindex').filter(({ args }) => args[0]?.toLowerCase() === 'on')
}

const openIn = (http: Directive[]): Directive[] =>
  named(http, 'server')
    .flatMap(({ block }) => placesIn(block ?? [], http))
    .flatMap(listedIn)

export const explainAutoindex = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  treeIn: (files: Files) => Directive[] | null,
): AutoindexExplanation[] => {
  const order = Object.keys(files)
  const seen = new Set<string>()
  return named(treeIn(withUnread(files, notes, KNOWN_INCLUDES)), 'http')
    .flatMap(({ block }) => openIn(block ?? []))
    .flatMap(({ at }) => {
      const { file, line } = at
      const key = JSON.stringify([file, line])
      if (file === null || line === null || seen.has(key) || (error && samePlace(error, at))) return []
      seen.add(key)
      return [{ kind: 'autoindex' as const, file, line }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
}
