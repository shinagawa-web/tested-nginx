import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { OpenBraceExplanation } from '../src/explain-open-brace'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const open = (written: string, line: number, fixed: string | null, file = main): OpenBraceExplanation => ({
  kind: 'open-brace',
  written,
  line,
  file,
  fix: fixed === null ? null : { how: 'change', fixed },
})
const empty = (written: string, line: number): OpenBraceExplanation => ({ ...open(written, line, null), fix: { how: 'empty' } })
const noOpening = (name: string) => `directive "${name}" has no opening "{"`
const UNEXPECTED = 'unexpected "}"'

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ given: string; message?: string; explanation: OpenBraceExplanation }>([
    { given: inServer('location /;'), explanation: empty('location /', 4) },
    { given: inServer('location /;\nroot /x;\n}'), explanation: open('location /', 4, 'location / {') },
    { given: inServer('location /a;\nlocation /b {\n}'), explanation: empty('location /a', 4) },
    { given: inServer('location /a;\nlocation /b;'), explanation: empty('location /a', 4) },
    { given: inServer('location /a;\nroot /x;\n}\nlocation /b;\nroot /y;\n}'), explanation: open('location /a', 4, 'location /a {') },
    { given: inServer('location /a; root /x;'), explanation: open('location /a', 4, 'location /a { } root /x;') },
    { given: inServer('location / root /x; }'), explanation: open('location /', 4, 'location / { root /x; }') },
    { given: inServer('location /\nroot /x;\n}'), explanation: open('location /', 4, 'location / {') },
    { given: inServer('location / # main\nroot /x;\n}'), explanation: open('location /', 4, 'location / { # main') },
    {
      given: 'events {}\nhttp {\nserver { location /\nroot /x; } }\n}\n',
      explanation: open('location /', 3, 'server { location / {'),
    },
    { given: inServer('location / }'), message: UNEXPECTED, explanation: open('location /', 4, 'location / { }') },
    { given: inServer('location /\n}'), message: UNEXPECTED, explanation: open('location /', 4, 'location / {') },
    { given: inHttp('server;'), message: noOpening('server'), explanation: empty('server', 3) },
    { given: inHttp('server;\nlisten 80;\n}'), message: noOpening('server'), explanation: open('server', 3, 'server {') },
    { given: inHttp('server\nlisten 80;\n}'), message: noOpening('server'), explanation: open('server', 3, 'server {') },
    { given: inHttp('upstream a\nserver 1.1.1.1;\n}'), message: noOpening('upstream'), explanation: open('upstream a', 3, 'upstream a {') },
    { given: inHttp('upstream a;'), message: noOpening('upstream'), explanation: open('upstream a', 3, null) },
    { given: inHttp('map $uri $a\ndefault 1;\n}'), message: noOpening('map'), explanation: open('map $uri $a', 3, 'map $uri $a {') },
    { given: inServer('location /\nroot /x;\n}\nindex "a;'), explanation: open('location /', 4, null) },
  ])('explains a "{" that is missing: $given', ({ given, message = noOpening('location'), explanation }) => {
    const { error, explanation: own } = answerOf(given, nginx)
    expect(error?.message).toBe(message)
    expect(own).toEqual(explanation)
  })

  it('explains one in an included file', () => {
    const { explanation } = answerOf({ [main]: inServer('include a.conf;'), 'a.conf': '\nlocation /\nroot /x;\n}\n' }, nginx)
    expect(explanation).toEqual(open('location /', 2, 'location / {', 'a.conf'))
  })

  it('explains one in bytes', () => {
    const { explanation } = answerOf({ [main]: [...new TextEncoder().encode(inServer('location /あ;\nroot /x;\n}'))] }, nginx)
    expect(explanation).toEqual(open('location /あ', 4, 'location /あ {'))
  })

  it('says nothing about a "{" on the next line', () => {
    const { error, explanation } = answerOf(inServer('location /\n{\nroot /x;\n}'), nginx)
    expect([error, explanation]).toEqual([null, undefined])
  })

  it('keeps the explanation of a "}" too many', () => {
    const { explanation } = answerOf(inServer('location / {\n}\n}\n}'), nginx)
    expect(explanation).toMatchObject({ kind: 'extra-brace' })
  })
})
