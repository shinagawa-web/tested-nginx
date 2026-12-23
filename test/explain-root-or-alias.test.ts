import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'

const main = 'nginx.conf'
const inServer = (body: string) => `events {}\nhttp {\nserver {\n${body}\n}\n}\n`
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const twice = (later: string, earlier: string) => `"${later}" directive is duplicate, "${earlier}" directive was specified earlier`
const both = (line: number, earlier: number, file = main, other: string | null = null) => ({
  kind: 'root-and-alias',
  line,
  file,
  earlier: { line: earlier, file: other },
})

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string | Files; message: string; explanation: ReturnType<typeof both> }>([
    {
      what: 'alias after root',
      given: inServer('location /a {\nroot /x;\nindex b;\nalias /y;\n}'),
      message: twice('alias', 'root'),
      explanation: both(7, 5),
    },
    {
      what: 'root after alias',
      given: inServer('location /a {\nalias /y;\nroot /x;\n}'),
      message: twice('root', 'alias'),
      explanation: both(6, 5),
    },
    {
      what: 'both on one line',
      given: inServer('location /a { alias /y; root /x; }'),
      message: twice('root', 'alias'),
      explanation: both(4, 4),
    },
    {
      what: 'one in an included file',
      given: { [main]: inServer('location /a {\nroot /x;\ninclude a.conf;\n}'), 'a.conf': '\nalias /y;' },
      message: twice('alias', 'root'),
      explanation: both(2, 5, 'a.conf', main),
    },
  ])('explains root and alias in one location: $what', ({ given, message, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ message, file: explanation.file, line: explanation.line })
    expect(answer.explanation).toEqual(explanation)
  })

  it.each([
    { what: 'one line for each', body: 'location @a {\nalias /y;\n}', name: '@a' },
    { what: 'after another location on the line', body: 'location /a { alias /x; } location @b { alias /y; }', name: '@b' },
  ])('explains alias in a named location: $what', ({ body, name }) => {
    const { error, explanation } = answerOf(inServer(body), nginx)
    expect(error?.message).toBe('the "alias" directive cannot be used inside the named location')
    expect(explanation).toEqual({ kind: 'named-alias', location: name })
  })

  it.each([
    { what: 'root in a named location', body: 'location @a {\nroot /y;\n}' },
    { what: 'root around a location with alias', body: 'root /x;\nlocation /a {\nalias /y;\n}' },
    { what: 'each in a location of its own', body: 'location /a {\nalias /y;\n}\nlocation /b {\nroot /x;\n}' },
  ])('says nothing about $what', ({ body }) => {
    const { error, explanation } = answerOf(inServer(body), nginx)
    expect([error, explanation]).toEqual([null, undefined])
  })

  it('keeps the explanation of two alias', () => {
    expect(answerOf(inServer('location /a {\nalias /x;\nalias /y;\n}'), nginx).explanation).toMatchObject({
      kind: 'duplicate',
      directive: 'alias',
      line: 6,
    })
  })
})
