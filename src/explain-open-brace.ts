import type { Files, Message, NginxDirective } from '@shinagawa-web/twinx-engine'
import { around, lineAt, namesOf } from './explain'
import { readOf } from './explain-advice'
import { changed, CONTEXTS, headOf, scan } from './look-past'

export type OpenBraceExplanation = {
  kind: 'open-brace'
  written: string
  line: number
  file: string
  fix: { how: 'change'; fixed: string } | { how: 'empty' } | null
}

type Edit = { from: number; to: number; by: string }

const NO_BLOCK = /^directive "([^"]+)" has no opening "\{"$/
const MAX_DEPTH = 4

const isOneOf = ({ message }: Message): boolean => NO_BLOCK.test(message) || message === 'unexpected "}"'

const statementIn = (text: string, { line, message }: Message & { line: number }, directives: NginxDirective[]) => {
  const name = NO_BLOCK.exec(message)?.[1]
  if (name !== undefined) return around(text, line).find((s) => s.name === name && text[headOf(text, s.start).end] === ';')
  const { unfinished } = scan(text)
  if (message !== 'unexpected "}"' || !unfinished) return undefined
  const { name: own, start, within } = unfinished
  const { end } = headOf(text, start)
  const isBlock = directives.some((d) => d.name === own && d.block) && within.every((b) => CONTEXTS.has(b)) && within.at(-1) !== 'upstream'
  return isBlock && text[end] === '}' && lineAt(text, end) === line ? unfinished : undefined
}

export const explainOpenBrace = (
  files: Files,
  error: Message,
  check: (files: Files) => Message | null,
  directives: () => NginxDirective[],
  depth = MAX_DEPTH,
): OpenBraceExplanation | null => {
  const { file, line } = error
  if (depth === 0 || !isOneOf(error) || file === null || line === null || !Object.hasOwn(files, file)) return null
  const [text, read] = readOf(files[file])
  const { known, isDirective } = namesOf(directives)
  const statement = statementIn(text, { ...error, line }, known())
  if (!statement) return null
  const { words, end } = headOf(text, statement.start)
  const last = words[words.length - 1].end
  if (statement.name === 'if' && !text.slice(statement.start, last).includes(')')) return null
  const edited =
    ({ from, to, by }: Edit) =>
    (given: string) =>
      given.slice(0, from) + by + given.slice(to)
  const isTaken = (edit: Edit): boolean => {
    const next = { ...files, [file]: changed(files[file], edited(edit)) }
    const left = check(next)
    if (!left) return true
    if (left.file === file && isOneOf(left)) return Boolean(explainOpenBrace(next, left, check, directives, depth - 1)?.fix)
    if (left.file === file && left.line !== null && left.line <= lineAt(text, edit.from)) return false
    return scan(edited(edit)(text)).open?.length === 0
  }
  const found = (at: number, fix: OpenBraceExplanation['fix']): OpenBraceExplanation => ({
    kind: 'open-brace',
    written: read(
      words
        .filter((w) => w.end <= at)
        .map((w) => text.slice(w.start, w.end))
        .join(' '),
    ),
    line: lineAt(text, at),
    file,
    fix,
  })
  const changeTo = (edit: Edit): OpenBraceExplanation['fix'] => ({
    how: 'change',
    fixed: read(edited(edit)(text).split('\n')[lineAt(text, edit.from) - 1].trim()),
  })

  const hasSemicolon = text[end] === ';'
  const to = hasSemicolon ? end + 1 : last
  const splits = words.flatMap((w, i) => {
    const before = words[i - 1]?.end
    const isSplit = i > 0 && (text.slice(before, w.start).includes('\n') || isDirective(text.slice(w.start, w.end)))
    return isSplit ? [{ from: before, to: before, by: ' {' }] : []
  })
  const opened = [...splits, { from: last, to, by: ' {' }].find(isTaken)
  if (opened) return found(opened.from, changeTo(opened))
  const at = splits[0]?.from ?? last
  const empty = { from: last, to, by: ' { }' }
  if (splits.length > 0 || !isTaken(empty)) return found(at, null)
  const rest = text.slice(end + 1).split('\n', 1)[0]
  return found(last, hasSemicolon && !rest.includes(';') ? { how: 'empty' } : changeTo(empty))
}
