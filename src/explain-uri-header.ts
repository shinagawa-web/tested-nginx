import type { Directive } from '@shinagawa-web/twinx-engine'
import { prefixOf } from './explain-advice'
import { OTHER_SITE, redirects } from './explain-hidden'
import { UNREAD } from './explain-resolver'
import { named } from './explain-ssl'

export type HeaderInPlace = { directive: Directive; around: Directive[]; server: Directive[]; isSent: boolean }

const SENT_CODE = /^(?:20[0146]|30[1-478])$/
const PASS = /^(?:proxy|fastcgi|uwsgi|scgi|grpc|memcached)_pass$/

export const changesPath = ({ name, args }: Directive): boolean => name === UNREAD || (name === 'rewrite' && !redirects(args))

const isSent = ({ args }: Directive, place: Directive[], server: Directive[]): boolean => {
  if (place.some(changesPath) || named(server, UNREAD).length > 0) return false
  if (place !== server && named(server, 'return').length > 0) return false
  const isAlways = args[2] === 'always'
  const [answer] = named(place, 'return')
  if (answer) {
    const [first = ''] = answer.args
    return SENT_CODE.test(first) || OTHER_SITE.test(first) || (isAlways && first !== '444')
  }
  const [tried] = named(place, 'try_files')
  if (tried) return isAlways && (tried.args.at(-1) ?? '').startsWith('=')
  return isAlways || place.some(({ name }) => PASS.test(name))
}

const isPlace = (block: Directive[], server: Directive[]): boolean =>
  block !== server || named(server, 'return').length > 0 || !named(server, 'location').some(({ args }) => prefixOf(args) === '/')

const inPlaces = (
  block: Directive[],
  server: Directive[],
  around: Directive[],
  outer: Directive[],
  isInherited: boolean,
): HeaderInPlace[] => {
  const own = named(block, 'add_header')
  const inEffect = own.length > 0 ? own : outer
  const sentFrom = (headers: Directive[], place: Directive[], blocks: Directive[]): HeaderInPlace[] =>
    headers.map((directive) => ({ directive, around: blocks, server, isSent: isSent(directive, place, server) }))
  return [
    ...(isPlace(block, server) ? sentFrom(inEffect, block, around) : []),
    ...named(block, 'if').flatMap((d) => sentFrom(named(d.block, 'add_header'), [...(d.block ?? []), ...block], [...around, d])),
    ...named(block, 'location').flatMap((d) => inPlaces(d.block ?? [], server, [...around, d], isInherited ? inEffect : [], isInherited)),
  ]
}

export const headersIn = (http: Directive[], isInherited: boolean): HeaderInPlace[] =>
  named(http, 'server').flatMap(({ block }) =>
    inPlaces(block ?? [], block ?? [], [], isInherited ? named(http, 'add_header') : [], isInherited),
  )
