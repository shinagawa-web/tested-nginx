import type { Files, Message } from '@shinagawa-web/twinx-engine'
import { unjudgedOf } from './check-view'
import type { Explanation } from './explain'
import { readOf } from './explain-advice'
import { changed, scan, type Statement } from './look-past'

export type Cut = { files: Files; text: string; rest: string }
type WrongPlace = Extract<Explanation, { kind: 'wrong-place' }>

const endOf = (statements: Statement[]): number => Math.max(0, ...statements.map((s) => s.end))

const surplusOf = (text: string): number => {
  const code = text.replace(/#.*|"[^"\n]*"|'[^'\n]*'/g, '')
  return code.split('{').length - code.split('}').length
}

const isMisplacedByBrace = ({ directive, places }: WrongPlace, text: string, line: number | null): boolean => {
  const { found, open } = scan(text)
  const named = found.filter((s) => s.name === directive && s.line === line)
  if (open) return open.length > 0 && named.length > 1
  const surplus = surplusOf(text)
  if (surplus >= 0) return surplus > 0
  return named.some(({ start, within }) => {
    const parent = found.findLast((s) => s.inside !== null && s.start < start && s.within.length === within.length - 1)
    const before = found.filter((s) => s.inside !== null && s.start > (parent?.start ?? -1) && s.end <= start)
    return before.some((s) => places.some((path) => path.at(-1) === s.name))
  })
}

export const MARK = 'read_up_to_here'
const HANDLED = /^directive "([\s\S]*)" (?:is not terminated by ";"|has no opening "\{")$/
const SYNTAX = /^unexpected |^too long parameter/
const WHILE_READING = [
  HANDLED,
  /^unknown directive "/,
  /directive is not allowed here$/,
  /^invalid (?:number of arguments|value|parameter|URL prefix|condition|port)\b/,
  /^"[^"]+" directive invalid (?:value|number)$/,
  /" (?:directive )?is (?:duplicate|invalid)$|cannot have URI part/,
  /^duplicate (?:location|upstream) "/,
  /^pcre2?_compile\(\) failed/,
]

export const isRaisedWhileReading = (error: Message): boolean =>
  WHILE_READING.some((pattern) => pattern.test(error.message)) && !unjudgedOf(error)

export const beforeSyntaxError = (files: Files, { file, line, message }: Message): { files: Files; marked: Files } | null => {
  const handled = HANDLED.exec(message)?.[1]
  if ((handled === undefined && !SYNTAX.test(message)) || file === null || line === null || !Object.hasOwn(files, file)) return null
  const [text] = readOf(files[file])
  const found = scan(text).found.filter((s) => s.line <= line)
  const end = handled === undefined ? endOf(found) : (found.findLast((s) => s.name === handled)?.start ?? 0)
  const { open } = scan(text.slice(0, end))
  if (!open) return null
  const endedBy = (mark: string): Files => ({
    ...files,
    [file]: changed(files[file], (given) => `${given.slice(0, end)}\n${mark}${'}'.repeat(open.length)}\n`),
  })
  return { files: endedBy(''), marked: endedBy(`${MARK};`) }
}

export const cutsOf = (files: Files, { file, line }: Message): Cut[] => {
  if (file === null || line === null || !Object.hasOwn(files, file)) return []
  const [text, read] = readOf(files[file])
  const { found } = scan(text)
  const ends = [endOf(found.filter((s) => s.line <= line)), endOf(found.filter((s) => s.line === line))]
  const others = Object.keys(files).filter((other) => other !== file)
  return [...new Set(ends)].flatMap((end) => {
    const { open } = scan(text.slice(0, end))
    if (end === 0 || !open) return []
    const left = read(text.slice(end))
    const included = /\binclude\s/.test(left) ? others.map((other) => readOf(files[other])).map(([own, readOwn]) => readOwn(own)) : []
    return [
      {
        files: { ...files, [file]: changed(files[file], (given) => `${given.slice(0, end)}\n${'}'.repeat(open.length)}\n`) },
        text,
        rest: [left, ...included].join('\n'),
      },
    ]
  })
}

const isNamedIn = (rest: string, name: string, directive: string): boolean =>
  rest
    .replace(new RegExp(`\\b${directive}\\s[^;{}\\n]*;`, 'g'), '')
    .toLowerCase()
    .split(/[^\w.-]+/)
    .includes(name.toLowerCase())

export const dependsOnRest = (explanation: Explanation, { text, rest }: Cut, line: number | null): boolean => {
  switch (explanation.kind) {
    case 'wrong-place':
      return isMisplacedByBrace(explanation, text, line)
    case 'nested-location': {
      const { open } = scan(text)
      return open ? open.length > 0 : surplusOf(text) > 0
    }
    case 'ssl-on':
      return explanation.add !== undefined && /\blisten\s/.test(rest)
    case 'undefined-name':
      return isNamedIn(rest, explanation.name, explanation.directive)
    case 'address':
      return (
        explanation.directive.endsWith('_pass') &&
        (/\bupstream\s/.test(rest) || (explanation.cause === 'no-upstream' && isNamedIn(rest, explanation.value, explanation.directive)))
      )
    case 'no-certificate':
      return /\bssl_certificate/.test(rest)
    case 'invalid-parameter':
      return explanation.cause === 'spdy' && explanation.addHttp2 && /\bhttp2\b/.test(rest)
    case 'proxy-pass-uri':
      return !explanation.rewritten && /\brewrite\s[^;]*\sbreak\s*;/.test(rest)
    default:
      return false
  }
}
