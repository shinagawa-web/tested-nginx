import type { Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import type { Explanation } from './explain'
import { headsAt, readOf, valueOf } from './explain-advice'
import { atOf } from './explain-by-text'
import { changed, headOf, statementsOf } from './look-past'

const NAMES_HASH = /^could not build server_names_hash, you should increase server_names_hash_bucket_size: (\d+)$/
const BUCKET_SIZE = 'server_names_hash_bucket_size'
const MAX_CHECKS = 8

const bytesIn = (name: string): number => new TextEncoder().encode(name).length
const isRegex = (name: string): boolean => name.startsWith('~')

const longestOf = (http: Directive[]): { name: string; directive: Directive } | null =>
  http
    .filter((d) => d.name === 'server')
    .flatMap(({ block }) => (block ?? []).filter((d) => d.name === 'server_name'))
    .flatMap((directive) => directive.args.filter((name) => !isRegex(name)).map((name) => ({ name, directive })))
    .reduce<{ name: string; directive: Directive } | null>((a, b) => (a && bytesIn(a.name) >= bytesIn(b.name) ? a : b), null)

const withOnly = (files: Files, name: string): Files =>
  Object.fromEntries(
    Object.entries(files).map(([file, given]) => {
      const [, read] = readOf(given)
      const shorten = (text: string) =>
        statementsOf(text)
          .filter((s) => s.name === 'server_name')
          .flatMap((s) => headOf(text, s.start).words.slice(1))
          .reduceRight((left, { start, end }) => {
            const value = read(valueOf(text.slice(start, end)))
            return value === name || isRegex(value) ? left : `${left.slice(0, start)}x${left.slice(end)}`
          }, text)
      return [file, changed(given, shorten)]
    }),
  )

const placeOf = (files: Files, http: Directive, existing: Directive | undefined) => {
  if (existing) {
    const [head] = headsAt(files, existing.at, BUCKET_SIZE, (args) => args[0] === existing.args[0])
    return head && { file: head.file, ...head.words[1], from: head.read(`${head.written.join(' ')};`) }
  }
  const { file } = http.at
  if (file === null || !Object.hasOwn(files, file)) return null
  const [text] = readOf(files[file])
  const inside = statementsOf(text).find((s) => s.name === 'http' && samePlace({ file, line: s.line }, http.at))?.inside
  return inside ? { file, start: inside, end: inside, from: null } : null
}

export const explainNamesHash = (
  files: Files,
  main: string,
  { message }: Message,
  check: (files: Files) => Message | null,
  tree: () => Directive[] | null,
): Explanation | null => {
  const size = Number(NAMES_HASH.exec(message)?.[1])
  if (!size) return null
  const http = tree()?.find((d) => d.name === 'http')
  const longest = longestOf(http?.block ?? [])
  if (!http || !longest) return null
  const fails = (next: Files) => NAMES_HASH.test(check(next)?.message ?? '')
  const { name, directive } = longest
  if (!fails(withOnly(files, name))) return null
  const existing = http.block?.find((d) => d.name === BUCKET_SIZE)
  const place = placeOf(files, http, existing)
  if (!place) return null
  const { file, start, end, from } = place
  const enough = Array.from({ length: MAX_CHECKS }, (_, i) => size * 2 ** (i + 1)).find((bytes) => {
    const text = existing ? `${bytes}` : `\n${BUCKET_SIZE} ${bytes};`
    return !fails({ ...files, [file]: changed(files[file], (given) => given.slice(0, start) + text + given.slice(end)) })
  })
  if (!enough) return null
  return {
    kind: 'names-hash',
    name,
    at: atOf(directive, main),
    size,
    fix: { directive: `${BUCKET_SIZE} ${enough};`, existing: existing && from !== null ? { ...atOf(existing, main), from } : null },
  }
}
