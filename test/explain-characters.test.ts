import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { CharactersExplanation } from '../src/explain-characters'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inServer = (body: string) => `events {}\nhttp {\nserver {\n${body}\n}\n}\n`
const bytes = (text: string) => new TextEncoder().encode(text)
const N = '\u00a0'

type Said = Omit<CharactersExplanation, 'kind' | 'file'> & { file?: string }
const space = (line: number, found: string, lines: number[], fixed: string | null, normal = [' ']): Said => ({
  what: 'space',
  found: [found],
  normal,
  lines,
  line,
  fixed,
})
const quotes = (fixed: string): Said => ({ what: 'quote', found: ['\u201c', '\u201d'], normal: ['"'], lines: [4], line: 4, fixed })
const semicolon = (line: number, lines: number[], fixed: string | null): Said => ({
  what: 'semicolon',
  found: ['\uff1b'],
  normal: [';'],
  lines,
  line,
  fixed,
})
const brace = (line: number, found: string[], normal: string[], lines: number[], fixed: string | null): Said => ({
  what: 'brace',
  found,
  normal,
  lines,
  line,
  fixed,
})

const cases: { what: string; text: string; said: Said }[] = [
  { what: 'U+00A0 before a directive', text: inServer(`${N}${N}root /a;`), said: space(4, N, [4], 'root /a;') },
  { what: 'U+00A0 after the name', text: inServer(`root${N}/a;`), said: space(4, N, [4], 'root /a;') },
  { what: 'U+00A0 after ";"', text: inServer(`root /a;${N}`), said: space(5, N, [4], 'root /a;') },
  { what: 'U+00A0 after a quoted value', text: inServer(`root "/a"${N};`), said: space(4, N, [4], 'root "/a" ;') },
  { what: 'U+3000', text: inServer('\u3000root /a;'), said: space(4, '\u3000', [4], 'root /a;') },
  { what: 'U+200B', text: inServer('\u200broot /a;'), said: space(4, '\u200b', [4], 'root /a;', ['']) },
  { what: 'a byte order mark', text: '\ufeffevents {}\nhttp {}\n', said: space(1, '\ufeff', [1], 'events {}', ['']) },
  { what: 'two lines', text: inServer(`${N}root /a;\n${N}index b;`), said: space(4, N, [4, 5], null) },
  {
    what: 'seven lines',
    text: inServer(Array.from({ length: 7 }, (_, i) => `${N}add_header A ${i};`).join('\n')),
    said: space(4, N, [4, 5, 6, 7, 8, 9, 10], null),
  },
  { what: 'another error after it', text: inServer(`${N}root /a;\nlisten 80 b;`), said: space(4, N, [4], 'root /a;') },
  { what: 'quotes around two words', text: inServer('add_header A \u201cb c\u201d;'), said: quotes('add_header A "b c";') },
  { what: 'quotes around three words', text: inServer('add_header A \u201cb c d\u201d;'), said: quotes('add_header A "b c d";') },
  { what: 'quotes in an if', text: inServer('if ($uri = \u201cx y\u201d) { }'), said: quotes('if ($uri = "x y") { }') },
  {
    what: 'an apostrophe in the quotes',
    text: inServer('add_header A \u201cit\u2019s b\u201d;'),
    said: quotes('add_header A "it\u2019s b";'),
  },
  { what: 'U+FF1B before "}"', text: inServer('root /a\uff1b'), said: semicolon(5, [4], 'root /a;') },
  { what: 'U+FF1B before a directive', text: inServer('root /a\uff1b\nindex b;'), said: semicolon(4, [4], 'root /a;') },
  { what: 'U+FF1B on two lines', text: inServer('root /a\uff1b\nindex b\uff1b'), said: semicolon(6, [4, 5], null) },
  { what: 'U+FF1B and U+00A0 together', text: inServer(`root /a\uff1b${N}`), said: semicolon(5, [4], 'root /a;') },
  {
    what: 'full-width braces',
    text: inServer('location / \uff5b\nroot /a;\n\uff5d'),
    said: brace(5, ['\uff5b', '\uff5d'], ['{', '}'], [4, 6], null),
  },
  {
    what: 'one full-width brace',
    text: inServer('location / \uff5b\nroot /a;\n}'),
    said: brace(5, ['\uff5b'], ['{'], [4], 'location / {'),
  },
]

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each(cases)('explains $what, in a string and in bytes', ({ text, said }) => {
    for (const given of [text, bytes(text)])
      expect(answerOf({ [main]: given }, nginx).explanation).toEqual({ kind: 'characters', file: main, ...said })
  })

  it('explains a character in an included file', () => {
    const files = { [main]: 'events {}\nhttp {\ninclude a.conf;\n}\n', 'a.conf': `server {\n${N}root /a;\n}\n` }
    expect(answerOf(files, nginx).explanation).toEqual({ kind: 'characters', file: 'a.conf', ...space(2, N, [2], 'root /a;') })
  })

  it('takes a name with such a character in it for an unknown directive', () => {
    const { error, notes } = answerOf(inServer(`root${N}/a;`), nginx)
    expect(error).toEqual({ message: `unknown directive "root${N}/a"`, file: main, line: 4 })
    expect(notes).toEqual([])
  })

  it.each([
    { what: 'in a comment', body: `# ${N} \u201cb c\u201d \uff1b\nroot /a`, kind: 'missing-semicolon' },
    { what: 'in straight quotes', body: `add_header A "it\u2019s ${N} \uff1b";\nroot /a`, kind: 'missing-semicolon' },
    { what: 'in a value nginx takes', body: `root \u201c/a\u201d;\nlocation /a${N}{ }\nindex b`, kind: 'missing-semicolon' },
    { what: 'on the line of another error', body: 'root \u201c/a\u201d b;', kind: 'value-count' },
    { what: 'where a change makes an earlier error', body: `return 200 a${N}b${N}c;\nroot /a b;`, kind: 'value-count' },
    { what: 'as a quote with no end', body: 'add_header A \u201cb c d;', kind: 'value-count' },
  ])('leaves an error alone that has nothing to do with characters $what', ({ body, kind }) => {
    expect(answerOf(inServer(body), nginx).explanation?.kind).toBe(kind)
  })

  it.each([`root /a${N};`, `location /a${N}{ }`, 'root \u201c/a\u201d;'])('says nothing about %j, which nginx takes', (body) => {
    const { error, explanation } = answerOf(inServer(body), nginx)
    expect(error).toBeNull()
    expect(explanation).toBeUndefined()
  })
})
