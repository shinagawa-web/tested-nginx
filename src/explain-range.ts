import type { Files, Message } from '@shinagawa-web/twinx-engine'
import { valueOf } from './explain-advice'
import { headsOn, takenLine } from './explain-choice'
import { lineOf } from './explain-parameter'

export type RangeExplanation = { kind: 'range'; directive: string; line: number; file: string; fixed: string | null } & (
  | { cause: 'port' | 'status' | 'return' | 'rate' | 'memory' | 'no-zone' | 'key' }
  | { cause: 'number'; min: string; max: string }
  | { cause: 'no-size'; value: string }
)

type Cause<T = RangeExplanation> = T extends unknown ? Omit<T, 'kind' | 'directive' | 'line' | 'file' | 'fixed'> : never
type Rule = {
  message: RegExp
  isIt: (name: string, args: string[], said: string[]) => boolean
  cause: (said: string[]) => Cause
  fixes?: (args: string[], said: string[]) => string[][]
}

const DEFINES_ZONE = /^limit_(?:req|conn)_zone$/
const SIZE = /^\d+[km]?$/i

const has = (_: string, args: string[], [value]: string[]): boolean => args.includes(value)
const each = (args: string[], value: string, by: string): string[] => args.map((word) => (valueOf(word) === value ? by : word))

const RULES: Rule[] = [
  { message: /^invalid port in "([^"]*)" of the "listen" directive$/, isIt: has, cause: () => ({ cause: 'port' }) },
  {
    message: /^value must be between (\d+) and (\d+)$/,
    isIt: (_, args, [min, max]) =>
      args.length === 1 && /^\d+$/.test(args[0]) && (Number(args[0]) < Number(min) || Number(args[0]) > Number(max)),
    cause: ([min, max]) => ({ cause: 'number', min, max }),
  },
  {
    message: /^value "([^"]*)" must be between 300 and 599$/,
    isIt: (name, args, said) => name === 'error_page' && has(name, args, said),
    cause: () => ({ cause: 'status' }),
  },
  {
    message: /^invalid return code "([\s\S]*)"$/,
    isIt: (name, args, [value]) => name === 'return' && args[0] === value,
    cause: () => ({ cause: 'return' }),
    fixes: ([word, ...rest], [value]) => {
      if (rest.length > 0) return []
      return value.startsWith('/') ? [['302', word]] : /^["']/.test(word) ? [['200', word]] : []
    },
  },
  { message: /^invalid rate "(rate=\d+(?!r\/[sm]")[^\d."][^"]*)"$/, isIt: has, cause: () => ({ cause: 'rate' }) },
  {
    message: /^(?:zone|session cache|keys zone) "([^"]*:[^":]*)" is too small$/,
    isIt: has,
    cause: () => ({ cause: 'memory' }),
    fixes: (args, [value]) => [each(args, value, value.replace(/[^:]*$/, '1m'))],
  },
  {
    message: /^invalid (?:session cache|zone size|keys zone size) "((?:shared:|(?:keys_)?zone=)[^:"]+)"$/,
    isIt: has,
    cause: ([value]) => ({ cause: 'no-size', value }),
    fixes: (args, [value]) => {
      const i = args.findIndex((word) => valueOf(word) === value)
      const size = args[i + 1] ?? ''
      const joined = SIZE.test(size) ? [args.with(i, `${value}:${size}`).toSpliced(i + 1, 1)] : []
      return [...joined, each(args, value, `${value}:10m`)]
    },
  },
  {
    message: /^"\w+_cache_path" must have "keys_zone" parameter$/,
    isIt: (name) => name.endsWith('_cache_path'),
    cause: () => ({ cause: 'no-zone' }),
  },
  {
    message: /^invalid parameter "([^"]*\$[^"]*)"$/,
    isIt: (name, args, said) => DEFINES_ZONE.test(name) && /^(?:zone|rate)=/.test(args[0]) && has(name, args, said),
    cause: () => ({ cause: 'key' }),
    fixes: (args, [value]) => {
      const isKey = (word: string) => valueOf(word) === value
      return [[...args.filter(isKey), ...args.filter((word) => !isKey(word))]]
    },
  },
]

export const explainRange = (files: Files, error: Message, check: (files: Files) => Message | null): RangeExplanation | null => {
  for (const { message, isIt, cause, fixes } of RULES) {
    const said = message.exec(error.message)?.slice(1)
    const heads = said ? headsOn(files, error, (name, args) => isIt(name, args, said)) : []
    if (!said || heads.length === 0 || error.line === null) continue
    const [{ file, written }] = heads
    const [directive, ...args] = written
    const tried = fixes?.(args, said).map((fix) => takenLine(files, error, heads, check, () => [lineOf([directive, ...fix])])) ?? []
    return { kind: 'range', directive, line: error.line, file, fixed: tried.find((line) => line !== null) ?? null, ...cause(said) }
  }
  return null
}
