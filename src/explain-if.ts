import type { Directive, Files, Message } from '@shinagawa-web/twinx-engine'
import { samePlace } from './check-view'
import { around, lineAt } from './explain'
import { textOf } from './explain-by-text'
import { directivesIn, headOf, type Statement, statementsOf } from './look-past'

type Cause =
  | 'no-space'
  | 'double-equals'
  | 'and-or'
  | 'not'
  | 'no-dollar'
  | 'quoted-variable'
  | 'extra-paren'
  | 'no-paren'
  | 'operator-space'
  | 'else'
  | 'no-block'
  | 'spaces'
  | 'comparison'

export type IfErrorExplanation = {
  kind: 'if'
  cause: Cause
  line: number
  file: string
  value: string
  fixed: string | null
  how?: 'map' | 'zero' | 'opposite' | 'after'
}

type Slip = { cause: Cause; value: string; next?: string | null; either?: string; how?: IfErrorExplanation['how']; needsFix?: boolean }
type Given = { text: string; message: string; statement: Statement }

const MAX_SLIPS = 4
const NAME_ERROR = /^unknown directive "(?:(?:else)?if\(|else(?:if)?")/
const CONDITION_ERROR = /^(?:unexpected "[\s\S]*" in condition|invalid condition "[\s\S]*")$/
const NO_BLOCK = 'directive "if" has no opening "{"'
const GLUED = /^\$(\w+(?:[!=]?=|!?~|[<>&|])[\s\S]*)$/
const PREFIXED = /^(?:arg|cookie|http|sent_http|sent_trailer|upstream_(?:cookie|http|trailer))_/i
const JOINED = /\s(?:&&|\|\||(?:and|or)(?=\s+[$!(-]))\s/i
const EITHER = /\s(?:\|\||or)\s/i
const EQUALS = /^\(*\s*(\$\w+)\s*={1,3}\s*(["']?)([\w./:@%,+-]+)\2\s*\)*$/
const FILE_TEST = /(?:^|[\s(])!?-[fdex]\s/
const COMPARED = /^(\$\w+)(\s*)(={1,3}|!=|!~\*?|~\*?|[<>]=?)(\s*)([^\s=~<>][\s\S]*)$/
const QUOTED = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g
const EVERY_URI = /^(?:\^|\^?\/?(?:\.\*|\(\.\*\))\$?|\^?\/)$/

const tokensOf = (text: string): string[] => headOf(`${text} `, 0).words.map((w) => text.slice(w.start, w.end))

const parensOf = (text: string): { depth: number; close: number } => {
  let depth = 0
  let close = -1
  for (const { 0: part, index } of text.matchAll(
    /\\[\s\S]|(?<=^|[\s(])(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')|\[\^?\]?[^\]\s]*\]|[()]/g,
  )) {
    if (part === '(') depth++
    else if (part === ')' && --depth === 0 && close < 0) close = index
  }
  return { depth, close }
}

const coreOf = (condition: string): string | null => {
  let core = condition.replace(/^[(\s]+/, '').trimEnd()
  while (parensOf(core).depth < 0 && core.endsWith(')')) core = core.slice(0, -1).trimEnd()
  return parensOf(core).depth === 0 ? core : null
}

const inQuotes = (value: string): string | null => {
  const quote = ['"', "'"].find((q) => !value.includes(q))
  return quote ? quote + value + quote : null
}

const oneRegex = (condition: string): string | null => {
  const parts = condition.split(EITHER).map((part) => EQUALS.exec(part))
  const [first] = parts
  if (!first || !parts.every((part) => part?.[1].toLowerCase() === first[1].toLowerCase())) return null
  const values = parts.map((part) => part?.[3].replace(/[\\.+]/g, '\\$&'))
  return `${first[1]} ~ ^(${values.join('|')})$`
}

const comparedSlip = (core: string): Slip | null => {
  const [, variable, before, sign, after, value] = COMPARED.exec(core) ?? []
  if (!variable) return null
  if (/[<>]/.test(sign)) return { cause: 'comparison', value: sign }
  if (/^={2,3}$/.test(sign)) return { cause: 'double-equals', value: sign, next: `${variable} = ${value}` }
  if (before === '' || after === '') return { cause: 'operator-space', value: sign, next: `${variable} ${sign} ${value}` }
  const words = tokensOf(value)
  if (words.length < 2 || words.join('').length !== value.replace(/\s/g, '').length) return null
  if (/^["']/.test(value) || words.slice(1).some((word) => /^(?:["'$(&|]|[!=~<>]+$)/.test(word))) return null
  const quoted = inQuotes(value)
  return { cause: 'spaces', value, next: quoted && `${variable} ${sign} ${quoted}` }
}

const negatedSlip = (core: string): Slip | null => {
  const [, variable, rest] = /^!\s*(\$\w+)\s*([\s\S]*)$/.exec(core) ?? []
  if (!variable) return null
  if (rest === '') return { cause: 'not', value: variable, next: `${variable} = ""`, how: 'zero' }
  const [, sign, value] = /^(={1,3}|~\*?)\s*([^\s=~][\s\S]*)$/.exec(rest) ?? []
  return { cause: 'not', value: variable, next: sign ? `${variable} ${sign.startsWith('=') ? '!=' : `!${sign}`} ${value}` : null }
}

const conditionSlip = (condition: string): Slip | null => {
  const [joined] = JOINED.exec(condition.replace(QUOTED, '""')) ?? []
  if (joined) {
    const next = oneRegex(condition)
    return { cause: 'and-or', value: joined.trim(), next, ...(!next && !FILE_TEST.test(condition) && { how: 'map' as const }) }
  }
  const core = coreOf(condition)
  const opened = /^[(\s]*/.exec(condition)?.[0].replace(/\s/g, '').length ?? 0
  if (opened === 0 || !condition.endsWith(')')) return { cause: 'no-paren', value: condition, next: core }
  if (opened > 1) return { cause: 'extra-paren', value: condition, next: core }
  if (!core) return null
  const [, , quoted, rest] = /^(["'])(\$\w+)\1(?=\s|$)([\s\S]*)$/.exec(core) ?? []
  if (quoted) return { cause: 'quoted-variable', value: quoted, next: quoted + rest }
  if (/^[a-z_]\w*(?=[\s=!~<>]|$)/i.test(core)) return { cause: 'no-dollar', value: tokensOf(core)[0], next: `$${core}`, needsFix: true }
  return negatedSlip(core) ?? comparedSlip(core)
}

const elseSlip = ({ text, statement }: Given): Slip => {
  const { name, start } = statement
  const [, second = ''] = tokensOf(text.slice(start, statement.inside === null ? statement.end - 1 : statement.inside - 1))
  const value = name.startsWith('elseif') ? 'elseif' : /^if(?:\(|$)/.test(second) ? 'else if' : 'else'
  const all = statementsOf(text)
  const before = all.filter((s) => s.end <= start).reduce<Statement | null>((last, s) => (last && last.end > s.end ? last : s), null)
  if (before?.name !== 'if' || before.inside === null) return { cause: 'else', value }
  const inside = all.filter((s) => s.start > before.start && s.end < before.end)
  const ends = inside.map((s) => {
    const [, from, , flag] = tokensOf(text.slice(s.start, s.end - 1))
    return s.name === 'return' || (s.name === 'rewrite' && EVERY_URI.test(from) && /^(?:redirect|permanent)$/.test(flag))
  })
  return { cause: 'else', value, how: value === 'else' && ends.length > 0 && ends.every(Boolean) ? 'after' : 'opposite' }
}

const slipOf = (given: Given): Slip | null => {
  const { text, message, statement } = given
  const { name, start } = statement
  if (NAME_ERROR.test(message)) {
    if (!message.startsWith(`unknown directive "${name}"`)) return null
    if (name.startsWith('else')) return elseSlip(given)
    return { cause: 'no-space', value: 'if(', next: `${text.slice(0, start)}if ${text.slice(start + 2)}` }
  }
  const { words, end } = headOf(text, start)
  const last = words.at(-1)
  if (name !== 'if' || !last || words.length < 2 || /^\{\d/.test(text.slice(last.end))) return null
  const from = words[1].start
  const condition = text.slice(from, last.end)
  if (message === NO_BLOCK) {
    const { close } = parensOf(condition)
    const body = condition.slice(close + 1).trim()
    if (close < 0 || !condition.startsWith('(') || !/^[a-z]\w*(?:\s|$)/.test(body) || text[end] !== ';') return null
    const opened = `${text.slice(0, from + close + 1)} { ${body};`
    const rest = text.slice(end + 1)
    const next = `${opened} }${rest}`
    return { cause: 'no-block', value: body, next, ...(/^[ \t]*\}/.test(rest) && { either: opened + rest }) }
  }
  const quoted = /"([\s\S]*)"/.exec(message)?.[1] ?? ''
  const isAsked = CONDITION_ERROR.test(message) || message.startsWith('unknown "')
  if (!isAsked || !condition.toLowerCase().includes(quoted.toLowerCase())) return null
  const slip = conditionSlip(condition)
  return slip && { ...slip, next: slip.next ? `${text.slice(0, from)}(${slip.next})${text.slice(last.end)}` : null }
}

export const gluedIn = (args: string[]): string | null => {
  const first = (args[0] === '(' ? args[1] : args[0]?.slice(1)) ?? ''
  const name = GLUED.exec(first.replace(/\)$/, ''))?.[1]
  return name === undefined || PREFIXED.test(name) ? null : name.toLowerCase()
}

const isGluedMessage = ({ file, message }: Message): boolean => file === null && /^unknown "\w+[^\w"][\s\S]*" variable$/.test(message)

const placeOf = (error: Message, tree: Directive[] | null): Message => {
  if (!isGluedMessage(error)) return error
  const found = directivesIn(tree ?? []).find((d) => d.name === 'if' && error.message === `unknown "${gluedIn(d.args)}" variable`)
  return found ? { ...error, ...found.at } : error
}

export const explainIf = (
  files: Files,
  error: Message,
  check: (files: Files) => Message | null,
  treeOf: (files: Files) => Directive[] | null,
  slips = MAX_SLIPS,
): IfErrorExplanation | null => {
  const isIfError = ({ message }: Message) => NAME_ERROR.test(message) || CONDITION_ERROR.test(message) || message === NO_BLOCK
  if (slips === 0 || (!isIfError(error) && !isGluedMessage(error))) return null
  const { file, line, message } = placeOf(error, treeOf(files))
  if (file === null || line === null || !Object.hasOwn(files, file)) return null
  const given = files[file]
  const text = textOf(given)

  for (const statement of around(text, line)) {
    const slip = slipOf({ text, message, statement })
    if (!slip) continue
    const { cause, value, how, needsFix } = slip
    const end = headOf(text, statement.start).words.at(-1)?.end
    const isOneLine = !text.slice(statement.start, end).includes('\n')
    const own = lineAt(text, statement.start)
    const withText = (next: string): Files => ({
      ...files,
      [file]: typeof given === 'string' ? next : Array.from(new TextEncoder().encode(next)),
    })
    const lineFrom = (next: string | null | undefined): string | null => {
      if (!next) return null
      const fixed = withText(next)
      const left = check(fixed)
      const written = isOneLine ? next.split('\n')[own - 1].trim() : null
      if (!left) return written
      const other = explainIf(fixed, left, check, treeOf, slips - 1)
      if (other?.file === file && other.line === own) return other.fixed
      const isStill = isIfError(left) && samePlace(left, { file, line })
      return isStill || (needsFix && left.message === `unknown "${value.toLowerCase()}" variable`) ? null : written
    }
    const { next, either } = slip
    const fixed = lineFrom(either ? [next, either].find((one) => one && check(withText(one)) === null) : next)
    if (needsFix && fixed === null) continue
    return { kind: 'if', cause, line: own, file, value, fixed, ...(how && { how }) }
  }
  return null
}
