import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { Explanation } from '../src/explain'
import { explainBrace } from '../src/explain-brace'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inServer = (body: string) => `events {}\nhttp {\nserver {\n${body}\n}\n}\n`
const withFile = (text: string): Files => ({ [main]: 'events {}\nhttp {\ninclude a.conf;\n}\n', 'a.conf': text })

const omitted = (text: string, line: number, file = main): Explanation => ({ kind: 'omitted', text, line, file })
const slash = (line: number, fixed: string): Explanation => ({ kind: 'slash-comment', line, file: main, fixed })
const missing = (line: number, text: string, directive: string, next: [name: string, line: number] | null): Explanation => ({
  kind: 'missing-semicolon',
  line,
  text,
  fixed: `${text};`,
  directive,
  next: next && { name: next[0], line: next[1] },
})
const extra = (
  line: number,
  last: [text: string, line: number, closed: number] | null,
  count: number | null,
  file = main,
): Explanation => ({
  kind: 'extra-brace',
  line,
  file,
  last: last && { text: last[0], line: last[1], closed: last[2] },
  extra: count,
})

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each(['...', '.....', '…', '……', '. . .', '[...]', '[ … ]', '(...)', '...other stuff...', '... other stuff', '… 省略 …'])(
    'takes a line of %s for settings left out',
    (dots) => {
      expect(answerOf(inServer(`root /a;\n  ${dots}`), nginx).explanation).toEqual(omitted(dots, 5))
    },
  )

  it.each<{ what: string; given: string | Files; explanation: Explanation }>([
    { what: 'a comment after the dots', given: inServer('... # more; here'), explanation: omitted('...', 4) },
    { what: 'dots after a directive with no ";"', given: inServer('root /a\n...'), explanation: omitted('...', 5) },
    { what: 'dots before a directive with no ";"', given: inServer('...\nroot /a'), explanation: omitted('...', 4) },
    { what: 'dots in a directive before a block', given: inServer('root /a\n...\nlocation / {\n}'), explanation: omitted('...', 5) },
    { what: 'dots at the end of the file', given: 'events {}\nhttp {\n}\n...', explanation: omitted('...', 4) },
    { what: 'dots in an included file', given: withFile('server {\n...\n}\n'), explanation: omitted('...', 2, 'a.conf') },
    {
      what: 'dots in a file given as bytes',
      given: { [main]: Array.from(new TextEncoder().encode(inServer('…'))) },
      explanation: omitted('…', 4),
    },
    {
      what: 'a real missing ";" before the dots',
      given: inServer('root /a\nindex b\n...'),
      explanation: missing(4, 'root /a', 'root', ['index', 5]),
    },
    { what: 'dots in a comment', given: inServer('# ...\nroot /a\n# ...'), explanation: missing(5, 'root /a', 'root', null) },
    { what: 'dots in quotes', given: inServer('return 200 "\n...\n"'), explanation: missing(6, '"', 'return', null) },
    { what: 'dots in a value', given: inServer('root /a...'), explanation: missing(4, 'root /a...', 'root', null) },
    { what: '"//" after a directive', given: inServer('allow all; // text'), explanation: slash(4, 'allow all; # text') },
    { what: '"//" with no space', given: inServer('root /a;//this is line 17'), explanation: slash(4, 'root /a;#this is line 17') },
    { what: '"//" on its own line', given: inServer('root /a;\n  // text'), explanation: slash(5, '# text') },
    { what: '"//" after "{"', given: inServer('location / { // text\n}'), explanation: slash(4, 'location / { # text') },
    { what: '"//" after "}"', given: inServer('location / {\n} // text'), explanation: slash(5, '} # text') },
    { what: 'two "//"', given: inServer('// a\n// b'), explanation: slash(4, '# a') },
    { what: 'a "//" before a block', given: inServer('//location / {\n//}\nroot /a;'), explanation: slash(5, '#}') },
    { what: 'a "//" with a quote in it', given: inServer('// a "b\nroot /a;'), explanation: slash(4, '# a "b') },
    { what: 'a "//" between two lines of a directive', given: inServer('listen 80\n// x\nserver_name a;'), explanation: slash(5, '# x') },
    {
      what: 'a missing ";" before the "//"',
      given: inServer('root /a\nindex b; // x'),
      explanation: missing(4, 'root /a', 'root', ['index', 5]),
    },
    { what: 'a missing ";" after the "//"', given: inServer('gzip on; // x\nroot /a'), explanation: missing(5, 'root /a', 'root', null) },
    { what: 'a missing ";" right before the "//"', given: inServer('root /a\n// x'), explanation: missing(4, 'root /a', 'root', null) },
    {
      what: 'a missing ";" after http://',
      given: inServer('location / {\nproxy_pass http://127.0.0.1\n}'),
      explanation: missing(5, 'proxy_pass http://127.0.0.1', 'proxy_pass', null),
    },
    { what: 'one "}" too many', given: `${inServer('root /a;')}}\n`, explanation: extra(7, ['http {', 2, 6], 1) },
    { what: 'two "}" too many', given: `${inServer('root /a;')}} # }\n}\n`, explanation: extra(7, ['http {', 2, 6], 2) },
    { what: 'a "}" too many in the middle', given: 'events {}\n}\nhttp {}\n', explanation: extra(2, ['events {', 1, 1], null) },
    {
      what: 'a "}" too many with a server after it',
      given: withFile('server {\nlocation / {\n}\n}\n}\nserver {\n}\n'),
      explanation: extra(5, ['server {', 1, 4], null, 'a.conf'),
    },
    { what: 'a "}" too many on the same line', given: 'events {}\nhttp { } }\n', explanation: extra(2, ['http {', 2, 2], 1) },
    {
      what: 'a "}" too many in an included file',
      given: withFile('server {\n}\n}\n'),
      explanation: extra(3, ['server {', 1, 2], 1, 'a.conf'),
    },
    { what: 'a "}" in a file with no block', given: withFile('gzip on;\n}\n'), explanation: extra(2, null, 1, 'a.conf') },
    {
      what: 'braces in quotes and in comments',
      given: `${inServer('# {\nreturn 200 "{ {";')}}\n`,
      explanation: extra(8, ['http {', 2, 7], 1),
    },
    { what: 'braces in a regex', given: `${inServer('location ~ "a{2}" {\n}')}}\n`, explanation: extra(8, ['http {', 2, 7], 1) },
    {
      what: 'a Lua block before it',
      given: `${inServer('location / {\ncontent_by_lua_block { x = "{" }\n}')}}\n`,
      explanation: extra(9, ['http {', 2, 8], 1),
    },
  ])('explains $what', ({ given, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).not.toBeNull()
    expect(answer.explanation).toEqual(explanation)
  })

  it.each<{ what: string; given: string }>([
    { what: 'dots as a value', given: inServer('location / {\nproxy_pass ...;\n}') },
    { what: 'dots inside a block on one line', given: inServer('location / { ... }') },
    { what: 'an address over two lines', given: inServer('location / {\nproxy_pass http:\n//x;\n}') },
    { what: 'a "}" too many in a part of a configuration', given: 'server {\n}\n}\n' },
  ])('says nothing about $what', ({ given }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).not.toBeNull()
    expect(answer).not.toHaveProperty('explanation')
  })

  it('does not take "//" in an address for a comment', () => {
    const { explanation } = answerOf(inServer('location / {\nproxy_pass http: //x;\n}'), nginx)
    expect(explanation?.kind).toBe('value-count')
  })
})

it('takes dots for settings left out when the error is that nginx has no such directive', () => {
  const explained = (body: string, name: string) =>
    explainBrace(
      { [main]: inServer(body) },
      { file: main, line: 4, message: `unknown directive "${name}"` },
      () => null,
      () => [],
      () => null,
    )
  expect(explained('...\nroot /a;', '...')).toEqual(omitted('...', 4))
  expect(explained('foo\n...\nbar;', 'foo')).toBeNull()
})
