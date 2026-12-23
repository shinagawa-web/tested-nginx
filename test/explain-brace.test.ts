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
    { what: 'a "//" before a block', given: inServer('//location / {\n//}\nroot /a;'), explanation: slash(4, '#location / {') },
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
    { what: 'a "}" too many in a part of a configuration', given: 'server {\n}\n}\n' },
  ])('says nothing about $what', ({ given }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).not.toBeNull()
    expect(answer).not.toHaveProperty('explanation')
  })

  it('takes no address over two lines for a comment', () => {
    const { explanation } = answerOf(inServer('location / {\nproxy_pass http:\n//x;\n}'), nginx)
    expect(explanation).toMatchObject({ kind: 'value', cause: 'line-break', line: 5, last: 6 })
  })

  it.each<{ what: string; given: string | Files; name: string; at: [line: number, file?: string]; explanation?: Explanation }>([
    { what: 'dots before a directive', given: inServer('listen 80;\n...\nroot /b;'), name: '...', at: [6], explanation: omitted('...', 5) },
    {
      what: '"//" before a directive',
      given: inServer('listen 80; // main port\nroot /b;'),
      name: '//',
      at: [5],
      explanation: slash(4, 'listen 80; # main port'),
    },
    {
      what: 'the first of two "//"',
      given: inServer('listen 80; // a\nroot /b; // b\nindex c;'),
      name: '//',
      at: [5],
      explanation: slash(4, 'listen 80; # a'),
    },
    {
      what: '"//" after a "//" that is a value',
      given: inServer('error_page 404 //; // a\nroot /b;'),
      name: '//',
      at: [5],
      explanation: slash(4, 'error_page 404 //; # a'),
    },
    { what: 'a variable', given: inServer('$name value;'), name: '$name', at: [4] },
    { what: 'an option', given: inServer('-x;'), name: '-x', at: [4] },
    { what: 'an empty name', given: inServer('""\na;'), name: '', at: [5] },
    { what: 'an escaped quote', given: inServer('"...\\"x"\na;'), name: '..."x', at: [5] },
    {
      what: 'a long name',
      given: inServer(`${'.'.repeat(3000)}\na;`),
      name: '.'.repeat(3000),
      at: [5],
      explanation: omitted('.'.repeat(3000), 4),
    },
    { what: 'dots before a block', given: inServer('...\nlocation / {\n}'), name: '...', at: [5], explanation: omitted('...', 4) },
    {
      what: 'dots before another error',
      given: inServer('...\nroot /b;\ngzip maybe;'),
      name: '...',
      at: [5],
      explanation: omitted('...', 4),
    },
    { what: 'dots before a "}" too many', given: `${inServer('...\nroot /b;')}}\n`, name: '...', at: [5], explanation: omitted('...', 4) },
    {
      what: 'dots after an error found at the end of http',
      given: inServer('location / {\n}\nlocation / {\n}\n...\nroot /b;'),
      name: '...',
      at: [9],
      explanation: omitted('...', 8),
    },
    {
      what: 'dots after an unknown variable',
      given: inServer('return 200 $nope;\n...\nroot /b;'),
      name: '...',
      at: [6],
      explanation: omitted('...', 5),
    },
    {
      what: 'dots in an included file',
      given: withFile('server {\n...\nroot /b;\n}\n'),
      name: '...',
      at: [3, 'a.conf'],
      explanation: omitted('...', 2, 'a.conf'),
    },
    {
      what: 'dots in a file given as bytes',
      given: { [main]: Array.from(new TextEncoder().encode(inServer('# あ\n…\nroot /b;'))) },
      name: '…',
      at: [6],
      explanation: omitted('…', 5),
    },
    { what: 'dots in a part of a configuration', given: '...\nlisten 80;', name: '...', at: [2], explanation: omitted('...', 1) },
    {
      what: 'dots in a server with no http',
      given: 'server {\nlisten 80;\n...\nroot /b;\n}',
      name: '...',
      at: [4],
      explanation: omitted('...', 3),
    },
    {
      what: 'text in brackets',
      given: inServer('[some config....]\nroot /b;'),
      name: '[some',
      at: [5],
      explanation: omitted('[some config....]', 4),
    },
    {
      what: 'dots in parentheses',
      given: inServer('(...more fastcgi_param...)\nroot /b;'),
      name: '(...more',
      at: [5],
      explanation: omitted('(...more fastcgi_param...)', 4),
    },
    { what: 'dots with a ";"', given: inServer('...;'), name: '...', at: [4], explanation: omitted('...;', 4) },
    { what: 'dots with a ";" in a block', given: inServer('location / { ...; }'), name: '...', at: [4], explanation: omitted('...;', 4) },
    {
      what: 'dots with no space before "}"',
      given: inServer('location / {...}\nroot /b;'),
      name: '...}',
      at: [5],
      explanation: omitted('...', 4),
    },
    { what: 'a path', given: inServer('../x\nroot /b;'), name: '../x', at: [5] },
    { what: 'two dots in brackets', given: inServer('[a.b..c]\nroot /b;'), name: '[a.b..c]', at: [5] },
    { what: 'dots after brackets', given: inServer('[some] ...\nroot /b;'), name: '[some]', at: [5] },
    { what: 'dots before a quote', given: inServer('... "x"\nroot /b;'), name: '...', at: [5] },
  ])('stops as nginx does at $what', ({ given, name, at: [line, file = main], explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ message: `unknown directive "${name}"`, line, file })
    expect(answer.refused).toBe(true)
    expect(answer.notes).toEqual([])
    expect(answer.explanation).toEqual(explanation)
  })

  it.each([
    ['... (same configuration as above) ...', '... (same configuration as above) ...'],
    ['(...more fastcgi_param...)', '(...more fastcgi_param...)'],
    ['[some config....]', '[some config....]'],
    ['(some config...)', '(some config...)'],
    ['location / { ... }', '...'],
    ['location / { ... }\nroot /b;', '...'],
    ['location / {...}', '...'],
    ['location / { … other settings … }', '… other settings …'],
  ])('takes %s for settings left out', (body, text) => {
    expect(answerOf(inServer(body), nginx).explanation).toEqual(omitted(text, 4))
  })

  it.each<{ what: string; body: string; message: string }>([
    { what: 'a wrong value', body: 'gzip maybe;', message: 'invalid value "maybe" in "gzip" directive, it must be "on" or "off"' },
    { what: 'an unknown log format', body: 'access_log /a nofmt;', message: 'unknown log format "nofmt"' },
  ])('keeps $what that comes before the dots', ({ body, message }) => {
    const answer = answerOf(inServer(`${body}\n...\nroot /b;`), nginx)
    expect(answer.error).toEqual({ message, line: 4, file: main })
    expect(answer.notes).toEqual([])
    expect(answer.explanation?.kind).not.toBe('omitted')
  })

  it('keeps an error at the end of http when the dots come after http', () => {
    const { error } = answerOf(`${inServer('location / {\n}\nlocation / {\n}')}...\nx;\n`, nginx)
    expect(error?.message).toBe('duplicate location "/"')
  })

  it.each([
    ['1', 'brotli maybe;\n...\nroot /b;', 'invalid value "maybe" in "brotli" directive, it must be "on" or "off"'],
    ['2', '...\nroot /b;\nbrotli maybe;', 'unknown directive "..."'],
  ])('takes the first of dots and an error of brotli (%s)', (_, body, message) => {
    const { error } = answerOf(`load_module modules/ngx_http_brotli_filter_module.so;\n${inServer(body)}`, nginx)
    expect(error?.message).toBe(message)
  })

  it('leaves a name that a module may have as a note', () => {
    const note = { message: 'unknown directive "foo_bar", perhaps from a third-party module', line: 4, file: main }
    const alone = answerOf(inServer('foo_bar on;'), nginx)
    expect([alone.error, alone.notes]).toEqual([null, [note]])
    const withDots = answerOf(inServer('foo_bar on;\n...\nroot /b;'), nginx)
    expect([withDots.error?.message, withDots.notes]).toEqual(['unknown directive "..."', [note]])
  })

  it.each([
    ['map', 'events {}\nhttp {\nmap $uri $b {\n... x;\n-x y;\n}\n}\n'],
    ['types', 'events {}\nhttp {\ntypes {\n... html2;\n}\n}\n'],
    ['geo', 'events {}\nhttp {\ngeo $c {\n... 1;\n127.0.0.1 1;\n}\n}\n'],
    ['a path', inServer('root /a/.../b;')],
    ['include', inServer('include ../x;')],
  ])('refuses no names or values in %s', (_, given) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toBeNull()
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
