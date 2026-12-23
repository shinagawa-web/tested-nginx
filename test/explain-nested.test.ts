import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { NestedExplanation } from '../src/explain-nested'

const main = 'nginx.conf'
const inServer = (body: string) => `events {}\nhttp {\nserver {\n${body}\n}\n}\n`
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const nested = (
  cause: NestedExplanation['cause'],
  written: string,
  outer: string,
  path: string,
  line = 5,
  file = main,
): NestedExplanation => ({
  kind: 'nested-location',
  cause,
  line,
  file,
  written,
  outer,
  path,
})

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string | Files; message: string; explanation: NestedExplanation }>([
    {
      what: 'another path',
      given: inServer('location /a {\nlocation /b {}\n}'),
      message: 'location "/b" is outside location "/a"',
      explanation: nested('prefix', 'location /b', 'location /a', '/a'),
    },
    {
      what: 'modifiers and quotes',
      given: inServer('location ^~ "/a" {\nlocation  = /b {}\n}'),
      message: 'location "/b" is outside location "/a"',
      explanation: nested('prefix', 'location = /b', 'location ^~ "/a"', '/a'),
    },
    {
      what: 'three levels',
      given: inServer('location / {\nlocation /a {\nlocation /b {}\n}\n}'),
      message: 'location "/b" is outside location "/a"',
      explanation: nested('prefix', 'location /b', 'location /a', '/a', 6),
    },
    {
      what: 'one line',
      given: inServer('location /a { location /a/c {} location /b {} }'),
      message: 'location "/b" is outside location "/a"',
      explanation: nested('prefix', 'location /b', 'location /a', '/a', 4),
    },
    {
      what: 'a regex around it',
      given: inServer('location ~ ^/(a|b) {\nlocation / {}\n}'),
      message: 'location "/" is outside location "^/(a|b)"',
      explanation: nested('regex', 'location /', 'location ~ ^/(a|b)', '^/(a|b)'),
    },
    {
      what: 'an exact location around it',
      given: inServer('location = /a {\nlocation /a/b {}\n}'),
      message: 'location "/a/b" cannot be inside the exact location "/a"',
      explanation: nested('closed', 'location /a/b', 'location = /a', '/a'),
    },
    {
      what: 'a named location around it',
      given: inServer('location @a {\nlocation ~ b {}\n}'),
      message: 'location "b" cannot be inside the named location "@a"',
      explanation: nested('closed', 'location ~ b', 'location @a', '@a'),
    },
    {
      what: 'an included file',
      given: { [main]: inServer('location /a {\ninclude a.conf;\n}'), 'a.conf': '\nlocation /b {}' },
      message: 'location "/b" is outside location "/a"',
      explanation: nested('prefix', 'location /b', 'location /a', '/a', 2, 'a.conf'),
    },
    {
      what: 'bytes',
      given: { [main]: [...new TextEncoder().encode(inServer('location /あ {\nlocation /い {}\n}'))] },
      message: 'location "/い" is outside location "/あ"',
      explanation: nested('prefix', 'location /い', 'location /あ', '/あ'),
    },
    {
      what: 'text after it that cannot be read',
      given: inServer('location /a {\nlocation /b {}\n}\nindex "c;'),
      message: 'location "/b" is outside location "/a"',
      explanation: nested('prefix', 'location /b', 'location /a', '/a'),
    },
  ])('explains a location that cannot be there: $what', ({ given, message, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ message, file: explanation.file, line: explanation.line })
    expect(answer.explanation).toEqual(explanation)
  })

  it.each([
    { outer: 'location /a {', message: 'location "/b" is outside location "/a"' },
    { outer: 'location ~ a {', message: 'location "/b" is outside location "a"' },
    { outer: 'location = /a {', message: 'location "/b" cannot be inside the exact location "/a"' },
    { outer: 'location @a {', message: 'location "/b" cannot be inside the named location "@a"' },
  ])('says that a block is not closed when its "}" is missing: $outer', ({ outer, message }) => {
    const { error, explanation } = answerOf(inServer(`${outer}\nroot /x;\nlocation /b {\n}\nlocation /c {\n}`), nginx)
    expect(error).toEqual({ message, file: main, line: 6 })
    expect(explanation).toEqual({
      kind: 'unclosed-block',
      directive: 'location',
      line: 6,
      blocks: [{ text: outer, line: 4 }],
      closedAfter: false,
    })
  })

  it('does not say to move a location out while a "}" is missing', () => {
    const { error, explanation } = answerOf(inServer('location /a { location /b {}'), nginx)
    expect([error?.message, explanation]).toEqual(['location "/b" is outside location "/a"', undefined])
  })

  it('says nothing about a location with a variable, which no path is in', () => {
    const { error, explanation } = answerOf(inServer('location /a {\nlocation $b {}\n}'), nginx)
    expect([error?.message, explanation]).toEqual(['location "$b" is outside location "/a"', undefined])
  })

  it.each([
    { what: 'a longer path', body: 'location /a {\nlocation /a/b {}\n}' },
    { what: 'a regex in a path', body: 'location /a {\nlocation ~ b {}\n}' },
    { what: 'a regex in a regex', body: 'location ~ a {\nlocation ~ b {}\n}' },
  ])('says nothing about $what', ({ body }) => {
    const { error, explanation } = answerOf(inServer(body), nginx)
    expect([error, explanation]).toEqual([null, undefined])
  })
})
