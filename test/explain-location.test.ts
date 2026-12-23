import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { Explanation } from '../src/explain'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (...lines: string[]) => inHttp(`server {\n${lines.join('\n')}\n}`)
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })

type Duplicate = Extract<Explanation, { kind: 'duplicate-location' }>
const again = (line: number, written: string, earlier: Duplicate['earlier'], more: Partial<Duplicate> = {}): Duplicate => ({
  kind: 'duplicate-location',
  path: '/a',
  written,
  line,
  file: main,
  earlier,
  exact: false,
  modifier: false,
  same: true,
  ...more,
})
const on = (line: number, written: string, file: string | null = null) => ({ line, written, file })

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string | Files; explanation: Duplicate }>([
    ...[
      { a: 'location /a', b: 'location /a' },
      { a: 'location ^~ /a', b: 'location /a', more: { modifier: true } },
      { a: 'location /a', b: 'location ^~/a', more: { modifier: true } },
      { a: 'location ^~/a', b: 'location ^~ /a' },
      { a: 'location = /a', b: 'location = /a', more: { exact: true } },
      { a: 'location = /a', b: 'location =/a', more: { exact: true } },
      { a: 'location "/a"', b: 'location /a' },
      { a: 'location /a', b: 'location "/a"' },
    ].map(({ a, b, more }) => ({
      what: `${a} and ${b}`,
      given: inServer(`${a} { return 200; }`, `${b} { return 200; }`),
      explanation: again(5, b, on(4, a), more),
    })),
    {
      what: 'other contents',
      given: inServer('location /a { return 200; }', 'location /a { return 204; }'),
      explanation: again(5, 'location /a', on(4, 'location /a'), { same: false }),
    },
    {
      what: 'the same contents on other lines, with a block and a comment',
      given: inServer(
        'location /a { limit_except GET { deny all; } }',
        'location /a {',
        '# x',
        'limit_except GET {',
        'deny all;',
        '}',
        '}',
      ),
      explanation: again(5, 'location /a', on(4, 'location /a')),
    },
    {
      what: 'other contents in a block inside',
      given: inServer('location /a { limit_except GET { deny all; } }', 'location /a { limit_except GET { allow all; } }'),
      explanation: again(5, 'location /a', on(4, 'location /a'), { same: false }),
    },
    {
      what: 'two in a location, beside the same path around it',
      given: inServer('location /a {', 'location /a { }', 'location /a { }', '}'),
      explanation: again(6, 'location /a', on(5, 'location /a')),
    },
    {
      what: 'the same path in another server and in another location',
      given: inHttp('server { location /a { } }\nserver {\nlocation / { location /a { } }\nlocation /a { }\nlocation /a { }\n}'),
      explanation: again(7, 'location /a', on(6, 'location /a')),
    },
    {
      what: 'an exact one beside two others',
      given: inServer('location = /a { }', 'location /a { }', 'location /a { }'),
      explanation: again(6, 'location /a', on(5, 'location /a')),
    },
    {
      what: 'one between two exact ones',
      given: inServer('location = /a { }', 'location /a { }', 'location = /a { }'),
      explanation: again(6, 'location = /a', on(4, 'location = /a'), { exact: true }),
    },
    {
      what: 'three of them',
      given: inServer('location /a { }', 'location /a { }', 'location /a { }'),
      explanation: again(5, 'location /a', on(4, 'location /a')),
    },
    {
      what: 'the later one in an included file',
      given: { [main]: inServer('location /a { }', 'include a.conf;'), 'a.conf': '\nlocation /a { }\n' },
      explanation: again(2, 'location /a', on(4, 'location /a', main), { file: 'a.conf' }),
    },
    {
      what: 'the earlier one in an included file',
      given: { [main]: inServer('include a.conf;', 'location /a { }'), 'a.conf': '\nlocation /a { }\n' },
      explanation: again(5, 'location /a', on(2, 'location /a', 'a.conf')),
    },
    {
      what: 'everything on one line',
      given: 'events {} http { server { location ^~ /a { return 200; } location /a { return 204; } } }',
      explanation: again(1, 'location /a', on(1, 'location ^~ /a'), { modifier: true, same: false }),
    },
    {
      what: 'the same words on one line',
      given: 'events {} http { server { location /a { } location /a { } } }',
      explanation: again(1, 'location /a', on(1, 'location /a')),
    },
    {
      what: 'bytes',
      given: { [main]: [...new TextEncoder().encode(inServer('location /あ { } # い', 'location /あ { }'))] },
      explanation: again(5, 'location /あ', on(4, 'location /あ'), { path: '/あ' }),
    },
  ])('explains $what', ({ given, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ message: `duplicate location "${explanation.path}"`, file: explanation.file, line: explanation.line })
    expect(answer.explanation).toEqual(explanation)
  })

  it('reads a location over several lines', () => {
    const { error, explanation } = answerOf(inServer('location /a { }', 'location', '/a', '{', '}'), nginx)
    expect(error?.line).toBe(7)
    expect(explanation).toEqual(again(5, 'location /a', on(4, 'location /a')))
  })

  it.each<{ what: string; given: string | Files }>([
    {
      what: 'one location, in a file included twice',
      given: { [main]: inServer('include a.conf;', 'include a.conf;'), 'a.conf': 'location /a { }' },
    },
    { what: 'three on one line', given: inServer('location /a { } location /a { } location /a { }') },
  ])('explains nothing: $what', ({ given }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error?.message).toBe('duplicate location "/a"')
    expect(answer).not.toHaveProperty('explanation')
  })

  it.each([
    ['location = /a', 'location /a'],
    ['location ~ /a', 'location ~ /a'],
    ['location /a', 'location /A'],
    ['location /a', 'location /a/'],
    ['location @a', 'location @a'],
  ])('takes %s and %s', (a, b) => {
    expect(answerOf(inServer(`${a} { }`, `${b} { }`), nginx).error).toBeNull()
  })
})
