import type { Files, Message, NginxDirective } from '@shinagawa-web/twinx-engine'
import { type Explanation, lineAt, type MissingSemicolon, namesOf, readBytes, splitAt } from './explain'
import { readOf } from './explain-advice'
import { LEFT_OUT } from './explain-brace'
import { isSame, MAX_CHECKS, PROBE, swallowingIn, valueBelow } from './explain-silent'
import { changed, headOf, type Statement, statementsOf } from './look-past'

type Swallowed = { file: string; text: string; directive: string; at: number; next: number; line: number }

const swallowedIn = (files: Files, isDirective: (name: string) => boolean): Swallowed[] =>
  Object.entries(files).flatMap(([file, given]) => {
    const [text] = readOf(given)
    return swallowingIn(text, isDirective).flatMap(({ name, gaps }) =>
      gaps
        .filter(({ next }) => valueBelow(text, next) === null)
        .map(({ at, next }) => ({ file, text, directive: name, at, next, line: lineAt(text, at) })),
    )
  })

const nearestFirst = (all: Swallowed[], { file, line }: Message): Swallowed[] => {
  const isBefore = (s: Swallowed) => s.file === file && line !== null && s.line < line
  const isAfter = (s: Swallowed) => s.file === file && !isBefore(s)
  return [...all.filter(isBefore).reverse(), ...all.filter(isAfter), ...all.filter((s) => s.file !== file)]
}

const namesValueOf = (message: string, { text, next }: Swallowed): boolean => {
  const { words, end } = headOf(text, next)
  const parts = new Set(text.slice(words[0].end, end).split(/[^\w./-]+/))
  return [...message.matchAll(/"([^"]+)"/g)].some(([, name]) => parts.has(name))
}

export const explainSwallowed = (
  files: Files,
  main: string,
  error: Message,
  check: (files: Files) => Message | null,
  directives: () => NginxDirective[],
): Explanation | null => {
  let checks = 0
  const withText = (given: Files, file: string, at: number, added: string): Files => ({
    ...given,
    [file]: changed(given[file], (text) => text.slice(0, at) + added + text.slice(at)),
  })
  const recheck = (given: Files) => {
    checks++
    return check(given)
  }
  const isReached = (given: Files, file: string, at: number, before: Message): boolean => {
    const probed = recheck(withText(given, file, at, ` ${PROBE}; `))
    return probed !== null && probed.message.includes(`"${PROBE}" directive`) && !isSame(probed, before)
  }

  const statementAt = ({ file, line }: Message): Statement | undefined =>
    file !== null && Object.hasOwn(files, file) ? statementsOf(readOf(files[file])[0]).find((s) => s.line === line) : undefined

  const isAround = (place: Message, { file, at }: Swallowed): boolean => {
    const block = statementAt(place)
    return place.file === file && block !== undefined && block.start < at && at < block.end
  }

  const isMadeBySplit = (left: Message, swallowed: Swallowed, fixed: Files): boolean => {
    const { file, line, message } = left
    const { text, at, next } = swallowed
    if (file === swallowed.file && line === lineAt(text, next)) return true
    if (file !== null && file !== swallowed.file && splitAt(text, at, next).next.name === 'include') return true
    if (file === null) return !isAround(error, swallowed) && namesValueOf(message, swallowed)
    const statement = statementAt(left)
    if (!statement) return namesValueOf(message, swallowed)
    if (statement.inside !== null) return isAround(left, swallowed)
    const end = statement.end + (file === swallowed.file && at < statement.end ? 1 : 0)
    return isReached(files, file, statement.start, error) && !isReached(fixed, file, end, left)
  }

  const isCause = (swallowed: Swallowed): boolean => {
    if (checks + 3 > MAX_CHECKS) return false
    const fixed = withText(files, swallowed.file, swallowed.at, ';')
    const left = recheck(fixed)
    return !left || (!isSame(left, error) && !isMadeBySplit(left, swallowed, fixed))
  }

  const causes = nearestFirst(swallowedIn(files, namesOf(directives).isDirective), error).filter(isCause)
  const inFile = causes.filter((s) => s.file === causes[0].file).toSorted((a, b) => a.at - b.at)
  if (inFile.length === 0) return null
  const [{ file, text, directive, at, next }] = inFile
  const found: MissingSemicolon = { kind: 'missing-semicolon', directive, ...splitAt(text, at, next) }
  if (LEFT_OUT.test(found.text)) return { kind: 'omitted', text: found.text, line: found.line, file }
  const read = typeof files[file] === 'string' ? found : readBytes(found)
  return file === (error.file ?? main) ? read : { ...read, file }
}
