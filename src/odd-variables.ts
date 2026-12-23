import type { Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { named } from './explain-ssl'
import { replaced, useOf } from './explain-variable'
import { changed, statementsOf } from './look-past'

const NAMED = 'tested_nginx_'
const UNKNOWN = new RegExp(`^unknown "${NAMED}(\\d)" variable$`)
const IF_NUMBER = /^(if\s*\(\s*\$)(?=[1-9](?!\w))/

const numbersNamed = (text: string): string => {
  const ifs = statementsOf(text).filter((s) => s.name === 'if')
  const renamed = ifs.reduceRight((kept, { start }) => kept.slice(0, start) + kept.slice(start).replace(IF_NUMBER, `$1${NAMED}`), text)
  return replaced(renamed, useOf('0', 'g'), `${NAMED}0`)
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

export const numberOf = (error: Message | null): string | null => UNKNOWN.exec(error?.message ?? '')?.[1] ?? null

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
