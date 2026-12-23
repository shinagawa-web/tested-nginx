import type { Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { headsAt, readOf, valueOf } from './explain-advice'
import { type Fix, lineOf, withFixed } from './explain-parameter'
import { isSame } from './explain-silent'
import { statementsOf } from './look-past'

export type ValueExplanation = {
  kind: 'value'
  cause: 'size' | 'size-no-g' | 'time'
  directive: string
  line: number
  file: string
  fixed: string[]
}

type Cause = Pick<ValueExplanation, 'cause' | 'fixed'> & Partial<ValueExplanation>
type Given = { written: string[]; isNamed: (word: string) => boolean; attempt: (fix: Fix) => string[] | null }

const INVALID = /^invalid |^"[^"]+" directive invalid value$/
const NAMED = /"([^"]+)" directive/
const NUMBER = /(?:^|[=:])[+-]?\d+$/
const WITH_UNIT = /^((?:["']|[^"'$]*[=:])?[+-]?)(\d+)\s*([a-z]+)(["']?)$/i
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

export const explainValue = (files: Files, error: Message, check: (files: Files) => Message | null): ValueExplanation | null => {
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
    const [{ written }] = heads
    const attempt = (fix: Fix): string[] | null => {
      const fixed = fix(written)
      const left = check(withFixed(files, file, heads, fix))
      const args = fixed.flatMap((one) => one.slice(0, -1).split(/\s+/).slice(1))
      const isStill = left && samePlace(left, error) && (onLine.length === 1 || isSame(left, error) || isAbout(name, args, left.message))
      return isStill ? null : fixed.map(read)
    }
    const given = { written, isNamed: (word: string) => isIn(message, word), attempt }
    const cause = ofUnit(given)
    if (cause) return { kind: 'value', directive: read(name), line, file, ...cause }
  }
  return null
}
