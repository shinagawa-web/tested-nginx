import type { CheckAnswer, Directive, Files } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { isRestriction } from './explain-php'
import { KNOWN_INCLUDES, STARTS_AFTER_HOST, UNREAD, withUnread } from './explain-resolver'
import { named } from './explain-ssl'
import { definedIn, useOf } from './explain-variable'
import { directivesIn } from './look-past'

export type TargetExplanation = {
  kind: 'target'
  file: string
  line: number
  variable: string
}

type Pass = { directive: Directive; own: Directive[]; around: Directive[][] }
type Variable = { variable: string; name: string }

const SCHEME = /^(?:https?|\$\w+|\$\{\w+\}):\/\//i
const VARIABLE = /\$(?:\{(\w+)\}|(\w+))/g
const FROM_REQUEST = /^(?:(?:arg|http|cookie)_\w+|args|query_string)$/
const CHECKS_REQUEST = new Set(['valid_referers', 'secure_link'])

const hostOf = (url: string): string => {
  const rest = url.replace(SCHEME, '')
  if (rest === url && !url.startsWith('$')) return ''
  const end = [...rest.matchAll(VARIABLE)].find(({ index }) => STARTS_AFTER_HOST.test(rest.slice(index)))?.index
  return rest.slice(0, end).split(/[/?]/)[0]
}

const variablesIn = (text: string): Variable[] =>
  [...text.matchAll(VARIABLE)].map(([variable, braced, plain]) => ({ variable, name: (braced ?? plain).toLowerCase() }))

const takesEveryName = (server: Directive[]): boolean =>
  named(server, 'server_name').every(({ args }) => args.every((name) => name === '' || name === '_'))

const passesIn = (block: Directive[], outer: Directive[][]): Pass[] =>
  named(block, 'location').flatMap((location) => {
    const own = location.block ?? []
    const around = [own, ...outer]
    const places = [own, ...named(own, 'if').map((d) => d.block ?? [])]
    const passes = places.flatMap((place) => named(place, 'proxy_pass'))
    return [...passes.map((directive) => ({ directive, own, around })), ...passesIn(own, around)]
  })

export const isRestricted = (block: Directive[]): boolean => block.some((d) => d.name === 'internal' || isRestriction(d))

const mayCheck = (block: Directive[], name: string): boolean =>
  named(block, UNREAD).length > 0 || named(block, 'if').some(({ args }) => useOf(name).test(args.join(' ')))

const openIn = (http: Directive[]): { directive: Directive; variable: string }[] => {
  const defined = new Set(definedIn(directivesIn(http)).map((name) => name.toLowerCase()))
  return named(http, 'server').flatMap(({ block }) => {
    const server = block ?? []
    const isChosen = ({ name }: Variable) => !defined.has(name) && (FROM_REQUEST.test(name) || (name === 'host' && takesEveryName(server)))
    return passesIn(server, [server]).flatMap(({ directive, own, around }) => {
      const found = variablesIn(hostOf(directive.args[0] ?? '')).find(isChosen)
      if (!found || [...around, http].some(isRestricted) || own.some((d) => CHECKS_REQUEST.has(d.name))) return []
      return around.some((inside) => mayCheck(inside, found.name)) ? [] : [{ directive, variable: found.variable }]
    })
  })
}

export const explainTarget = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  treeIn: (files: Files) => Directive[] | null,
): TargetExplanation[] => {
  const order = Object.keys(files)
  const seen = new Set<string>()
  return named(treeIn(withUnread(files, notes, KNOWN_INCLUDES)), 'http')
    .flatMap(({ block }) => openIn(block ?? []))
    .flatMap(({ directive: { at }, variable }) => {
      const { file, line } = at
      const key = JSON.stringify([file, line])
      if (file === null || line === null || seen.has(key) || (error && samePlace(error, at))) return []
      seen.add(key)
      return [{ kind: 'target' as const, file, line, variable }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
}
