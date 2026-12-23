import type { Directive, Files, Message, NginxDirective } from '@shinagawa-web/twinx-engine'
import { around, type Explanation, explain, lineAt } from './explain'
import { hasTopBlock, quoted, textOf } from './explain-by-text'
import { changed, headOf, scan } from './look-past'

type Failed = Message & { file: string; line: number }

export const LEFT_OUT =
  /^(?:[[(]?\s*(?:\.[ \t]*\.[ \t]*\.|…)[^;{}"']*|\[[^;{}"'\]]*(?:\.{3}|…)[^;{}"'\]]*\]|\([^;{}"')]*(?:\.{3}|…)[^;{}"')]*\))\s*;?$/
const UNEXPECTED = 'unexpected "}"'
const NOT_ENDED = /^(?:unexpected "}"|unexpected end of file, expecting ";" or "}"|directive "[\s\S]*" is not terminated by ";")$/

const beforeOnLine = (text: string, at: number): string => text.slice(text.lastIndexOf('\n', at - 1) + 1, at).trim()

const startsLine = (text: string, at: number): boolean => beforeOnLine(text, at) === ''

const omitted = (text: string, { file, line, message }: Failed): Extract<Explanation, { kind: 'omitted' }> | null => {
  for (const { name, start } of around(text, line)) {
    const { words, end } = headOf(text, start)
    const isUnknown = message === `unknown directive "${name}"`
    const isCount = message === `invalid number of arguments in "${name}" directive`
    if (!isUnknown && !isCount && (!NOT_ENDED.test(message) || text[end] === ';')) continue
    for (const { start: at } of isUnknown ? words.slice(0, 1) : words) {
      const [own] = text.slice(at).split('\n', 1)
      const written = own
        .replace(/(?<=[\s;}])#.*$/, '')
        .replace(/\}.*$/, '')
        .trim()
      if (/^$|\{$/.test(beforeOnLine(text, at)) && LEFT_OUT.test(written))
        return { kind: 'omitted', text: written, line: lineAt(text, at), file }
    }
  }
  return null
}

const isStill = (after: Message, { file, line, message }: Failed): boolean =>
  after.message === message && after.file === file && after.line !== null && after.line <= line

const slashesIn = (text: string): { at: number; from: number }[] => {
  const { found, unfinished } = scan(text)
  return (unfinished ? [...found, unfinished] : found).flatMap(({ start, line }) =>
    headOf(text, start)
      .words.filter(
        (w, i, words) =>
          text.startsWith('//', w.start) && (i === 0 || (startsLine(text, w.start) && !text.slice(0, words[i - 1].end).endsWith(':'))),
      )
      .map((w) => ({ at: w.start, from: line })),
  )
}

const withHashes = (text: string): string => {
  const slashes = slashesIn(text)
  if (slashes.length === 0) return text
  return withHashes(slashes.reduceRight((next, { at }) => `${next.slice(0, at)}#${next.slice(at + 2)}`, text))
}

const slashComment = (text: string, { file, line }: Failed): Explanation | null => {
  const slashes = slashesIn(text)
  const last = slashes.findLast(({ from }) => from <= line)
  const first = slashes.find(({ from }) => from === last?.from)
  if (!first) return null
  const at = lineAt(text, first.at)
  return { kind: 'slash-comment', line: at, file, fixed: withHashes(text).split('\n')[at - 1].trim() }
}

const extraBrace = (text: string, { file, line, message }: Failed): Explanation | null => {
  if (message !== UNEXPECTED) return null
  const { found } = scan(text)
  const { words, end } = headOf(
    text,
    found.reduce((to, s) => Math.max(to, s.end), 0),
  )
  if (words.length > 0 || text[end] !== '}' || lineAt(text, end) !== line) return null
  const block = found.findLast((s) => s.inside !== null && s.within.length === 0)
  let extra = 0
  let next = { words, end }
  for (; next.words.length === 0 && text[next.end] === '}'; extra++) next = headOf(text, next.end + 1)
  return {
    kind: 'extra-brace',
    line,
    file,
    last: block ? { ...quoted(text, block), closed: lineAt(text, block.end - 1) } : null,
    extra: next.words.length === 0 && next.end >= text.length ? extra : null,
  }
}

export const explainBrace = (
  files: Files,
  error: Message,
  check: (files: Files) => Message | null,
  directives: () => NginxDirective[],
  tree: () => Directive[] | null,
): Explanation | null => {
  const { file, line } = error
  if (file === null || line === null || !Object.hasOwn(files, file)) return null
  const failed = { ...error, file, line }
  const text = textOf(files[file])
  const slash = slashComment(text, failed)
  const hashed = slash && { ...files, [file]: changed(files[file], withHashes) }
  const after = hashed && check(hashed)
  if (slash && !(after && isStill(after, failed))) return slash
  const real = hashed && after && explain(hashed, after, check, directives, tree)
  const found = real?.kind === 'missing-semicolon' ? real : explain(files, error, check, directives, tree)
  const semicolon = found?.kind === 'missing-semicolon' ? found : null
  const left = omitted(text, failed)
  if (left && (!semicolon || semicolon.line >= left.line)) return left
  if (semicolon && LEFT_OUT.test(semicolon.text)) return null
  return found ?? (hasTopBlock(files) ? extraBrace(text, failed) : null)
}
