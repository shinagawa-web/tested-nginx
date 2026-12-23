import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { ServerNameExplanation } from '../src/explain-server-name'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (...lines: string[]) => `events {}\nhttp {\n${lines.join('\n')}\n}\n`
const inServer = (...lines: string[]) => inHttp('server {', ...lines, '}')

const wrong = (
  cause: ServerNameExplanation['cause'],
  name: string,
  bare: string,
  fixed: string | null,
  more: Partial<ServerNameExplanation> = {},
): ServerNameExplanation => ({ kind: 'server-name', cause, file: main, line: 4, name, bare, fixed, ...more })

const cases: [text: string, found: ServerNameExplanation[]][] = [
  [inServer('server_name a.test:88;'), [wrong('port', 'a.test:88', 'a.test', 'server_name a.test;')]],
  [inServer('server_name b.test, c.test;'), [wrong('comma', 'b.test,', 'b.test', 'server_name b.test c.test;')]],
  [inServer('server_name a.test,b.test;'), [wrong('comma', 'a.test,b.test', 'a.test b.test', 'server_name a.test b.test;')]],
  [inServer('server_name a.test ,b.test;'), [wrong('comma', ',b.test', 'b.test', 'server_name a.test b.test;')]],
  [inServer('server_name a.test, , b.test;'), [wrong('comma', 'a.test,', 'a.test', 'server_name a.test b.test;')]],
  [
    inServer('server_name x.test a.test:88 *.b.test:89; # あ'),
    [wrong('port', 'a.test:88', 'a.test', 'server_name x.test a.test *.b.test; # あ')],
  ],
  [inServer('server_name a.test:88, b.test:89;'), [wrong('comma', 'a.test:88,', 'a.test', 'server_name a.test b.test;')]],
  [inServer('server_name "a.test:88" \'b.test\';'), [wrong('port', 'a.test:88', 'a.test', "server_name a.test 'b.test';")]],
  [
    inServer('server_name "a.test, b.test";', 'server_name "c.test,";'),
    [wrong('comma', 'c.test,', 'c.test', 'server_name c.test;', { line: 5 })],
  ],
  [inServer('server_name [::1]:88 127.0.0.1:88;'), [wrong('port', '[::1]:88', '[::1]', 'server_name [::1] 127.0.0.1;')]],
  [inServer('server_name あ.test:88;'), [wrong('port', 'あ.test:88', 'あ.test', 'server_name あ.test;')]],
  [inServer('server_name A.test a.test:88 b.test:88 b.test:89;'), [wrong('port', 'a.test:88', 'a.test', 'server_name A.test b.test;')]],
  [inServer('server_name a.test;', 'server_name a.test:88;'), [wrong('port', 'a.test:88', 'a.test', null, { line: 5 })]],
  [inServer('server_name a.test,', 'b.test;'), [wrong('comma', 'a.test,', 'a.test', null)]],
  [
    inServer('server_name a.test:88;', 'server_name b.test, c.test;'),
    [
      wrong('port', 'a.test:88', 'a.test', 'server_name a.test;'),
      wrong('comma', 'b.test,', 'b.test', 'server_name b.test c.test;', { line: 5 }),
    ],
  ],
]

const quiet = [
  ...[
    'a.test b.test',
    '_',
    '""',
    '[::1]',
    '::1',
    '~a:88',
    '"~^a{1,2}$"',
    '$hostname',
    '$hostname:88',
    ':88',
    'a.test:',
    'a.test , b.test',
  ].map((names) => inServer(`server_name ${names};`)),
  inServer('listen 88;', 'location / { root /a; }'),
]

describe.each(['1.18', '1.30'])('a server_name with a port or a comma, on nginx %s', (nginx) => {
  it.each(cases)('is reported: %s', (text, found) => {
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.serverNames).toEqual(found)
      expect(checkView(answer)).toMatchObject({ state: 'accepted', serverNames: found })
    }
  })

  it.each(quiet)('is not seen in: %s', (text) => {
    const answer = answerOf(text, nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('serverNames')
  })

  it('is left to the explanation of a name with a slash in the same line', () => {
    const answer = answerOf(inServer('server_name a.test:88/x b.test:88;'), nginx)
    expect(answer.lineExplanations).toMatchObject([{ kind: 'server-name-slash' }])
    expect(answer).not.toHaveProperty('serverNames')
  })

  it.each(['listen 127.0.0.1:88;', 'listen 127.0.0.1:88;\ngzip maybe;'])('is left to the advice on a missing ; before %s', (next) => {
    expect(answerOf(inServer('server_name a.test', next), nginx)).not.toHaveProperty('serverNames')
  })

  it('is reported once in a file that two servers include', () => {
    const files = {
      [main]: inHttp('server { listen 81; include a.conf; }', 'server { listen 82; include a.conf; }'),
      'a.conf': '\nserver_name a.test:88;\n',
    }
    expect(answerOf(files, nginx).serverNames).toEqual([
      wrong('port', 'a.test:88', 'a.test', 'server_name a.test;', { file: 'a.conf', line: 2 }),
    ])
  })

  it('is reported next to an unrelated error', () => {
    const answer = answerOf(inServer('gzip maybe;', 'server_name a.test:88;'), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.serverNames).toEqual([wrong('port', 'a.test:88', 'a.test', 'server_name a.test;', { line: 5 })])
  })
})
