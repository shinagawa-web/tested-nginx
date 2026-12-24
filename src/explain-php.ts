import type { CheckAnswer, Directive, Files } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { headsAt, holds, isRegex, prefixOf, regexOf, takes } from './explain-advice'
import { NAMES_A_FILE } from './explain-alias'
import { KNOWN_INCLUDES, UNREAD, withUnread } from './explain-resolver'
import { named } from './explain-ssl'

export type PhpExplanation = {
  kind: 'php'
  file: string
  line: number
  location: string
  request: string
  php: string
  phpFile: string
  phpLine: number
}

type Open = { location: Directive; path: string; request: string; php: Directive }

const ANSWERS_ITSELF = /^(?:alias|root|return|stub_status|\w+_pass)$/
const PHP_SNIPPET = /(?:^|\/)snippets\/fastcgi-php\.conf$/
const HOLDS_NONE = new RegExp(`${KNOWN_INCLUDES.source}|${PHP_SNIPPET.source}`)
const NOT_OPEN = new Set(['deny', 'allow', 'auth_basic', 'auth_request', 'internal', 'return', UNREAD])

export const isRestriction = ({ name, args }: Directive): boolean =>
  name === 'deny' || ((name === 'auth_basic' || name === 'auth_request') && args[0] !== 'off')

const isAnyEnough = ({ name, args }: Directive): boolean => name === 'satisfy' && args[0]?.toLowerCase() === 'any'

const isLimited = (block: Directive[]): boolean => block.some((d) => d.name === 'allow' || isRestriction(d) || isAnyEnough(d))

const stopsByPath = ({ name, args, block }: Directive): boolean =>
  name === 'if' && /uri|request_filename/i.test(args.join(' ')) && named(block, 'return').length > 0

const isEnded = (server: Directive[]): boolean =>
  server.some(({ name }) => name === 'return' || name === UNREAD) || server.some(stopsByPath)

const mayTakeInside = ({ block }: Directive, request: string): boolean =>
  named(block, 'location').some((d) => takes(d, request) || (isRegex(d) && !regexOf(d.args)))

const openIn = (server: Directive[]): Open[] => {
  const locations = named(server, 'location')
  const regexes = locations.filter(isRegex)
  if (isLimited(server) || isEnded(server) || regexes.some((d) => !regexOf(d.args))) return []
  return locations.flatMap((location) => {
    const [path = ''] = location.args
    const own = location.block ?? []
    if (!path.startsWith('/') || NAMES_A_FILE.test(path) || !own.some(isRestriction)) return []
    if (own.some((d) => d.name === UNREAD || ANSWERS_ITSELF.test(d.name) || isAnyEnough(d))) return []
    const request = `${path.replace(/\/?$/, '/')}x.php`
    const isNearer = (d: Directive) => !isRegex(d) && (prefixOf(d.args)?.length ?? Infinity) > path.length && takes(d, request)
    const php = regexes.find((d) => takes(d, request))
    if (!php || named(php.block, 'fastcgi_pass').length === 0 || holds(php, NOT_OPEN) || php.block?.some(stopsByPath)) return []
    return locations.some(isNearer) || [location, php].some((d) => mayTakeInside(d, request)) ? [] : [{ location, path, request, php }]
  })
}

export const explainPhp = (
  files: Files,
  { error, notes }: Pick<CheckAnswer, 'error' | 'notes'>,
  treeIn: (files: Files) => Directive[] | null,
): PhpExplanation[] => {
  const order = Object.keys(files)
  const seen = new Set<string>()
  return named(treeIn(withUnread(files, notes, HOLDS_NONE)), 'http')
    .flatMap(({ block }) => (isLimited(block ?? []) ? [] : named(block, 'server')))
    .flatMap(({ block }) => openIn(block ?? []))
    .flatMap(({ location, path, request, php }) => {
      const { file, line } = location.at
      const { file: phpFile, line: phpLine } = php.at
      const key = JSON.stringify([file, line])
      const [head] = headsAt(files, php.at, 'location', (args) => JSON.stringify(args) === JSON.stringify(php.args))
      if (file === null || line === null || phpFile === null || phpLine === null || !head) return []
      if (seen.has(key) || (error && samePlace(error, location.at))) return []
      seen.add(key)
      return [{ kind: 'php' as const, file, line, location: path, request, php: head.read(head.written.join(' ')), phpFile, phpLine }]
    })
    .sort((x, y) => order.indexOf(x.file) - order.indexOf(y.file) || x.line - y.line)
}
