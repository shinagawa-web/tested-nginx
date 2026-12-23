import type { Files, Message, NginxDirective } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { lineAt, namesOf } from './explain'
import { headsAt, readOf, valueOf } from './explain-advice'
import { type Fix, lineOf, withFixed } from './explain-parameter'
import { isSame } from './explain-silent'
import { headOf, statementsOf } from './look-past'

export type ValueExplanation = {
  kind: 'value'
  cause: 'size' | 'size-no-g' | 'time' | 'equals' | 'one-address' | 'one-path' | 'comma' | 'line-break' | 'not-value' | 'no-off'
  directive: string
  line: number
  file: string
  fixed: string[]
  last?: number
  value?: string
  inLocation?: boolean
}

type Cause = Pick<ValueExplanation, 'cause' | 'fixed'> & Partial<ValueExplanation>
type Given = {
  text: string
  words: { start: number; end: number }[]
  written: string[]
  within: string[]
  isBlock: boolean
  isNamed: (word: string) => boolean
  isDirective: (name: string) => boolean
  attempt: (fix: Fix) => string[] | null
}

const INVALID = /^invalid |^"[^"]+" directive invalid value$/
const NAMED = /"([^"]+)" directive/
const NUMBER = /(?:^|[=:])[+-]?\d+$/
const WITH_UNIT = /^((?:["']|[^"'$]*[=:])?[+-]?)(\d+)\s*([a-z]+)(["']?)$/i
const ASSIGNED = /^\$?(\w+)\s*=\s*(\S[\s\S]*)$/
const WITH_COMMAS = /^[\w./:*$-]*(?:,[\w./:*$-]*)+$/
const NOT_AN_ADDRESS_OR_PATH = /^255\.|^(?:last|break)$/
const CONTINUES = /[:/|(,]$/
const CONTINUED = /^[|:/]/
const SWITCHES = new Map(
  Object.entries({ on: 'true yes 1 enable enabled', off: 'false no 0 none disable disabled' }).flatMap(([by, values]) =>
    values.split(' ').map((value) => [value, by] as const),
  ),
)
const UNITS = new Map(
  Object.entries({
    k: 'k kb kib',
    m: 'm mb mib min mins minute minutes',
    g: 'g gb gib',
    ms: 'ms msec msecs millisecond milliseconds',
    s: 's sec secs second seconds',
    h: 'h hr hrs hour hours',
    d: 'd day days',
    w: 'w week weeks',
    M: 'month months',
    y: 'y yr yrs year years',
  }).flatMap(([unit, names]) => names.split(' ').map((name) => [name, unit] as const)),
)

const OF_SIZE = /^[kmg](?:i?b)?$/i
const NOT_OF_TIME = /^M$|^[kmgKMG][iI]?[bB]$/
const unitOf = (name: string): string => UNITS.get(name.toLowerCase()) ?? name
const joinUnits = (written: string[]): string[] =>
  written.reduce<string[]>((words, word) => {
    const before = words.at(-1) ?? ''
    return NUMBER.test(before) && UNITS.has(word.toLowerCase()) ? [...words.slice(0, -1), before + word] : [...words, word]
  }, [])

const ofUnit = ({ written, isNamed, attempt }: Given): Cause | null => {
  const words = joinUnits(written)
  const isJoined = (word: string) => !written.includes(word)
  const unitIn = (word: string) => WITH_UNIT.exec(word)?.[3]
  const withUnits = words.slice(1).filter((word) => unitIn(word) !== undefined)
  const isOdd = (word: string) => isJoined(word) || unitOf(unitIn(word) ?? '') !== unitIn(word)
  const wrong = withUnits.find(isNamed) ?? withUnits.find(isOdd) ?? withUnits[0]
  if (wrong === undefined) return null
  const convert = (word: string, by?: string) =>
    word.replace(WITH_UNIT, (own, before: string, number: string, unit: string, after: string) =>
      by === undefined && /^[KMG]$/.test(unit) && !isJoined(own) ? own : before + number + (by ?? unitOf(unit)) + after,
    )
  const withWrong = (by?: string) =>
    attempt((own) => [lineOf(joinUnits(own).map((word) => convert(word, word === wrong ? by : undefined)))])
  const unit = unitIn(wrong) ?? ''
  if (withWrong('s')) return { cause: 'time', fixed: (!NOT_OF_TIME.test(unit) && withWrong()) || [] }
  if (!withWrong('m')) return null
  const inMega = (line: string) => line.replace(/(\d+)g\b/gi, (_, number) => `${Number(number) * 1024}m`)
  const inSize = () => withWrong() ?? attempt((own) => [inMega(lineOf(joinUnits(own).map((word) => convert(word))))])
  return { cause: withWrong('g') ? 'size' : 'size-no-g', fixed: (OF_SIZE.test(unit) && inSize()) || [] }
}

const withoutEquals: Fix = ([name, ...args]) => {
  if (name === 'set') return [lineOf([name, args.join(' ').replace(ASSIGNED, '$$$1 $2')])]
  return [lineOf([name, ...args.filter((word, i) => word !== '=' || i > 1)])]
}

const ofEquals = ({ written, isBlock, attempt }: Given): Cause | null => {
  if (isBlock || !(written[0] === 'set' ? ASSIGNED.test(written.slice(1).join(' ')) : written.slice(1, 3).includes('='))) return null
  const fixed = attempt(withoutEquals)
  return fixed && { cause: 'equals', fixed }
}

const splitAtCommas = (words: string[]): string[] =>
  words.flatMap((word) => (WITH_COMMAS.test(word) ? word.split(',').filter((part) => part !== '') : [word]))

const ofOneEach = ({ written, isDirective, attempt }: Given): Cause | null => {
  const [name, ...args] = written
  if (!['allow', 'deny', 'include'].includes(name)) return null
  const each = splitAtCommas(args)
  if (each.length < 2 || each.some((word) => isDirective(word) || NOT_AN_ADDRESS_OR_PATH.test(word))) return null
  const fixed = attempt(([, ...own]) => splitAtCommas(own).map((word) => lineOf([name, word])))
  return fixed && { cause: name === 'include' ? 'one-path' : 'one-address', fixed }
}

const ofCommas = ({ written, isBlock, attempt }: Given): Cause | null => {
  if (!written.some((word) => WITH_COMMAS.test(word))) return null
  const line = (words: string[]) => (isBlock ? `${words.join(' ')} {` : lineOf(words))
  const atEnds = (words: string[]) => words.map((word) => (WITH_COMMAS.test(word) ? word.replace(/,$/, '') : word)).filter(Boolean)
  const fixed = attempt((own) => [line(atEnds(own))]) ?? attempt((own) => [line(splitAtCommas(own))])
  return fixed && { cause: 'comma', fixed }
}

const ofLineBreak = ({ text, words, written, isDirective, attempt }: Given): Cause | null => {
  const isBroken = (i: number) => {
    const [before, next] = [written[i - 1], written[i]]
    return (
      i > 1 &&
      /^[ \t\r]*\n\s*$/.test(text.slice(words[i - 1].end, words[i].start)) &&
      (CONTINUES.test(before) || CONTINUED.test(next)) &&
      !/^["']/.test(before) &&
      !/^["']/.test(next) &&
      !isDirective(next)
    )
  }
  const broken = words.flatMap((_, i) => (isBroken(i) ? [i] : []))
  if (broken.length === 0) return null
  const end = text[headOf(text, words[0].start).end]
  const joined = written.map((word, i) => (i === 0 || broken.includes(i) ? word : ` ${word}`)).join('')
  if (!attempt((own) => [own === written ? `${joined} ${end}` : lineOf(own)])) return null
  const [from, to] = [words[broken[0] - 1].start, words[broken[broken.length - 1]].start]
  return { cause: 'line-break', line: lineAt(text, from), last: lineAt(text, to), fixed: [] }
}

const ofSwitch = ({ written, isBlock, attempt }: Given): Cause | null => {
  const value = valueOf(written[1] ?? '')
  const by = SWITCHES.get(value.toLowerCase())
  if (by === undefined || isBlock || written.length !== 2 || written[0] === 'listen') return null
  const fixed = attempt((own) => [lineOf(own[1] === written[1] ? [own[0], by] : own)])
  return fixed && { cause: 'not-value', value, fixed }
}

const ofNoOff = ({ written, within }: Given): Cause | null =>
  written.length === 2 && written[0] === 'limit_req' && valueOf(written[1]) === 'off'
    ? { cause: 'no-off', inLocation: within.at(-1) === 'location', fixed: [] }
    : null

export const explainValue = (
  files: Files,
  error: Message,
  check: (files: Files) => Message | null,
  directives: () => NginxDirective[],
): ValueExplanation | null => {
  const { isDirective } = namesOf(directives)
  const { file, line, message } = error
  if (file === null || line === null || !Object.hasOwn(files, file) || !INVALID.test(message)) return null
  const [text, read] = readOf(files[file])
  const onLine = statementsOf(text).filter((s) => s.line === line)
  const isIn = (said: string, word: string) => {
    const value = read(valueOf(word))
    return said.endsWith(` ${value}`) || [...said.matchAll(/"([^"]+)"/g)].some(([, one]) => one === value || value.endsWith(`=${one}`))
  }
  const isAbout = (name: string, args: string[], said: string) => {
    const named = NAMED.exec(said)?.[1]
    return named === undefined ? args.some((word) => isIn(said, word)) : named === read(name)
  }
  for (const name of new Set(onLine.map((s) => s.name))) {
    const heads = headsAt(files, error, name, () => true).filter(({ written }) => isAbout(name, written.slice(1), message))
    if (heads.length === 0) continue
    const [{ written, words }] = heads
    const isBlock = text[headOf(text, words[0].start).end] === '{'
    const attempt = (fix: Fix): string[] | null => {
      const fixed = fix(written)
      const left = check(withFixed(files, file, heads, fix))
      const args = fixed.flatMap((one) => one.slice(0, -1).split(/\s+/).slice(1))
      const isStill = left && samePlace(left, error) && (onLine.length === 1 || isSame(left, error) || isAbout(name, args, left.message))
      return isStill ? null : fixed.map(read)
    }
    const within = onLine.find((s) => s.start === words[0].start)?.within ?? []
    const given = { text, words, written, within, isBlock, isNamed: (word: string) => isIn(message, word), isDirective, attempt }
    const cause =
      ofLineBreak(given) ?? ofUnit(given) ?? ofEquals(given) ?? ofOneEach(given) ?? ofCommas(given) ?? ofSwitch(given) ?? ofNoOff(given)
    if (cause) return { kind: 'value', directive: read(name), line, file, ...cause }
  }
  return null
}
