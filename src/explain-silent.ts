import type { Files, Message, NginxDirective } from '@shinagawa-web/twinx-engine'
import { type Gap, gapsOf, linesIn, namesOf, readBytes, splitAt } from './explain'
import { changed, CONTEXTS, headOf, latin1, statementsOf } from './look-past'

export type SilentSemicolon = {
  kind: 'silent-semicolon'
  file: string
  line: number
  text: string
  fixed: string
  directive: string
  next: { name: string; line: number }
}

type NextGap = Gap & { next: number }
type Swallowing = { name: string; gaps: NextGap[] }

export const MAX_CHECKS = 20
export const PROBE = 'daemon'

export const isSame = (a: Message | null, b: Message | null): boolean =>
  a?.message === b?.message && a?.file === b?.file && a?.line === b?.line

export const swallowingIn = (text: string, isDirective: (name: string) => boolean): Swallowing[] =>
  statementsOf(text).flatMap(({ name, start, inside, within }) => {
    if (inside !== null || !within.every((block) => CONTEXTS.has(block))) return []
    const gaps = gapsOf(text, start, isDirective).filter((gap): gap is NextGap => gap.next !== null)
    return gaps.length > 0 && isDirective(name) ? [{ name, gaps }] : []
  })

export const valueBelow = (text: string, next: number): number | null => {
  const [own, value] = headOf(text, next).words
  return value && linesIn(text, own.end, value.start) > 0 ? value.start : null
}

export const explainSilent = (
  files: Files,
  error: Message | null,
  check: (files: Files) => Message | null,
  directives: () => NginxDirective[],
): SilentSemicolon[] => {
  const { isDirective } = namesOf(directives)
  const found: SilentSemicolon[] = []
  let checks = 0
  for (const [file, given] of Object.entries(files)) {
    const text = typeof given === 'string' ? given : latin1(given)
    const recheck = (next: string) => {
      checks++
      return check({ ...files, [file]: changed(given, () => next) })
    }
    const isRead = (fixed: string, at: number) => {
      const probed = recheck(`${fixed.slice(0, at)}; ${PROBE}${fixed.slice(at)}`)
      return probed !== null && probed.message.includes(`"${PROBE}" directive`) && !isSame(probed, error)
    }
    for (const { name, gaps } of swallowingIn(text, isDirective)) {
      const kept: NextGap[] = []
      let fixed = text
      for (const gap of gaps.reverse()) {
        if (checks + 2 > MAX_CHECKS) break
        const { at, next } = gap
        const below = valueBelow(text, next)
        if (below !== null && below !== kept[0]?.next) continue
        const tried = `${fixed.slice(0, at)};${fixed.slice(at)}`
        if (!isSame(recheck(tried), error) || !isRead(tried, at)) continue
        fixed = tried
        kept.unshift(gap)
      }
      for (const { at, next } of kept) {
        const one: SilentSemicolon = { kind: 'silent-semicolon', file, directive: name, ...splitAt(text, at, next) }
        found.push(typeof given === 'string' ? one : readBytes(one))
      }
    }
  }
  return found
}
