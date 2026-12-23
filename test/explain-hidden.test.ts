import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { HiddenExplanation } from '../src/explain-hidden'

const main = 'nginx.conf'
const OK = 'location /ok { root /a; }'

const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (...lines: string[]) => `events {}\nhttp {\n${lines.join('\n')}\n}\n`
const inServer = (...lines: string[]) => inHttp('server {', ...lines, '}')

const fault = (
  name: HiddenExplanation['name'],
  line: number,
  locations: [args: string, line: number][],
  fixed: string | null,
  file = main,
): HiddenExplanation => ({ kind: 'hidden', file, line, name, locations: locations.map(([args, at]) => ({ args, line: at })), fixed })

type Case = [text: string, found: HiddenExplanation[]]

const ends = [
  'return 301 https://$host$request_uri;',
  'return 301 "https://a.example/";',
  'return https://a.example/;',
  'return 404;',
  'return 444;',
  "return 200 'あ';",
  'rewrite ^ /y permanent;',
  'rewrite ^ /y redirect;',
  'rewrite ^/(.*)$ https://a.example/$1;',
  'rewrite ^(.*)$ https://a.example$1 last;',
].map((line): Case => [
  inServer(line, OK),
  [fault(line.startsWith('return') ? 'return' : 'rewrite', 4, [['/ok', 5]], `location / { ${line} }`)],
])

const placed: Case[] = [
  [
    inServer('location /.well-known/acme-challenge/ { root /a; }', 'location = /b { return 204; }', 'return 301 /x;'),
    [
      fault(
        'return',
        6,
        [
          ['/.well-known/acme-challenge/', 4],
          ['= /b', 5],
        ],
        'location / { return 301 /x; }',
      ),
    ],
  ],
  [inServer('return 301 /x;', 'location / { root /a; }'), [fault('return', 4, [['/', 5]], null)]],
  [inServer('return 301 /x;', 'location "/a b" { root /a; }'), [fault('return', 4, [['/a b', 5]], 'location / { return 301 /x; }')]],
  [inServer('return 301', '/x;', OK), [fault('return', 4, [['/ok', 6]], null)]],
  [inServer(`return 301 /x; ${OK}`), [fault('return', 4, [['/ok', 4]], `location / { return 301 /x; } ${OK}`)]],
  [
    inServer('return 301 /x;', 'location /a { location /a/b { return 204; } }'),
    [fault('return', 4, [['/a', 5]], 'location / { return 301 /x; }')],
  ],
  [inServer('if ($arg_a) { return 403; }', 'return 301 /x;', OK), [fault('return', 5, [['/ok', 6]], 'location / { return 301 /x; }')]],
  [inServer('rewrite ^/a$ /b permanent;', 'return 301 /x;', OK), [fault('return', 5, [['/ok', 6]], 'location / { return 301 /x; }')]],
  [
    inServer('return 503;', 'error_page 503 @m;', 'location @m { root /a; }', OK),
    [fault('return', 4, [['/ok', 7]], 'location / { return 503; }')],
  ],
]

const quiet = [
  inServer('if ($arg_a) { return 301 /x; }', OK),
  inServer('location / { return 301 /x; }', OK),
  inServer('return 301 /x;'),
  inServer('rewrite ^/a$ /y permanent;', OK),
  inServer('rewrite ^ /y last;', OK),
  inServer('rewrite ^ /y;', OK),
  inServer('return 301 /x;', 'location /a { return 204; }', 'location /b { deny all; access_log off; log_not_found off; }'),
  inServer('return 503;', 'error_page 503 @m;', 'location @m { root /a; }'),
  inServer('break;', 'return 301 /x;', OK),
  inServer('if ($uri ~ ^/ok) { break; }', 'return 301 /x;', OK),
  inServer('rewrite ^/ok /ok/ last;', 'return 301 /x;', OK),
]

describe.each(['1.18', '1.30'])('locations that the server never reaches, on nginx %s', (nginx) => {
  it.each([...ends, ...placed])('are reported: %s', (text, found) => {
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.hidden).toEqual(found)
      expect(checkView(answer)).toMatchObject({ state: 'accepted', hidden: found })
    }
  })

  it.each(quiet)('are left alone: %s', (text) => {
    const answer = answerOf(text, nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('hidden')
  })

  it('are left to the advice on an endless redirect', () => {
    const tls = ['listen 443 ssl;', 'ssl_certificate a.pem;', 'ssl_certificate_key a.key;']
    const answer = answerOf(inServer(...tls, 'return 301 https://$host$request_uri;', OK), nginx)
    expect(answer.https).toMatchObject([{ cause: 'loop' }])
    expect(answer).not.toHaveProperty('hidden')
  })

  it('are reported once in a file that two servers include, and only from that file', () => {
    const files = {
      [main]: inHttp('server { listen 81; include a.conf; }', 'server {', 'listen 82;', 'include a.conf;', 'location /b { root /a; }', '}'),
      'a.conf': `return 301 /x;\n${OK}\n`,
    }
    expect(answerOf(files, nginx).hidden).toEqual([fault('return', 1, [['/ok', 2]], 'location / { return 301 /x; }', 'a.conf')])
    expect(answerOf({ ...files, 'a.conf': 'return 301 /x;\n' }, nginx)).not.toHaveProperty('hidden')
  })

  it('are left alone when an include before the return was not given, for it may hold a break', () => {
    expect(answerOf(inServer('include a.conf;', 'return 301 /x;', OK), nginx)).not.toHaveProperty('hidden')
    expect(answerOf(inServer('include mime.types;', 'return 301 /x;', OK), nginx).hidden).toHaveLength(1)
  })

  it('get no location of their own for the return when an include after it was not given', () => {
    expect(answerOf(inServer('return 301 /x;', OK, 'include a.conf;'), nginx).hidden).toEqual([fault('return', 4, [['/ok', 5]], null)])
  })

  it('are reported next to an unrelated error', () => {
    const answer = answerOf(inServer('gzip maybe;', 'return 301 /x;', OK), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.hidden).toEqual([fault('return', 5, [['/ok', 6]], 'location / { return 301 /x; }')])
  })
})
