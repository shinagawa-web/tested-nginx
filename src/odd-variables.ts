import type { Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { named } from './explain-ssl'
import { MAPS, SETS } from './explain-variable'
import { changed, statementsOf } from './look-past'

const NAMED = 'tested_nginx_'
const UNKNOWN = new RegExp(`^unknown "(?:${NAMED}(\\w+)|(\\{\\d\\w*\\}))" variable$`)
const IF_NUMBER = /^(if\s*\(\s*\$)(?=[1-9](?!\w))/
const IF_BRACES = /^if\s*\(\s*\$\{\d/
const READ_NUMBER = /\$(?:(?=0)|\{(?=\d\w*\}))/g
const ANY_NUMBER = /\$\{?(?=\d)/g
const SET_NUMBER = /^(\w+\s+\$)(?=\d)/
const MAP_NUMBER = /(\$)(?=\d\w*\s*\{$)/

const readNamed = (text: string): string => text.replace(READ_NUMBER, `$&${NAMED}`)

const headNamed = (name: string, head: string): string => {
  if (name === 'log_format') return head.replace(ANY_NUMBER, `$&${NAMED}`)
  const kept = (name === 'if' && IF_BRACES.exec(head)?.[0]) || ''
  const own = SETS.has(name) ? SET_NUMBER : MAPS.has(name) ? MAP_NUMBER : IF_NUMBER
  return kept + readNamed(head.slice(kept.length).replace(own, `$1${NAMED}`))
}

const numbersNamed = (text: string): string => {
  let named = ''
  let from = 0
  for (const { name, start, end, inside } of statementsOf(text)) {
    const to = inside ?? end
    named += readNamed(text.slice(from, start)) + headNamed(name, text.slice(start, to))
    from = to
  }
  return named + readNamed(text.slice(from))
}

export const withNumbersNamed = (files: Files): Files | null => {
  let found = false
  const next = Object.entries(files).map(([file, given]): [string, Files[string]] => [
    file,
    changed(given, (text) => {
      const renamed = numbersNamed(text)
      found ||= renamed !== text
      return renamed
    }),
  ])
  return found ? Object.fromEntries(next) : null
}

export const numberOf = (error: Message | null): string | null => {
  const [, number, inBraces] = UNKNOWN.exec(error?.message ?? '') ?? []
  return number ?? inBraces ?? null
}

export const certificateVariables = (http: Directive[]): string[] => {
  const used = named(http, 'server').flatMap(({ block }) =>
    ['ssl_certificate', 'ssl_certificate_key'].flatMap((name) => {
      const own = named(block, name)
      return own.length > 0 ? own : named(http, name)
    }),
  )
  const names = used.flatMap(({ args }) => [...(args[0] ?? '').matchAll(/\$(?:([a-z_0]\w*)|\{(\w+)\})/gi)].map((m) => m[1] ?? m[2]))
  return [...new Set(names)]
}
