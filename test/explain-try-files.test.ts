import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { TryFilesExplanation } from '../src/explain-try-files'

const main = 'nginx.conf'
const PHP = 'location ~ \\.php$ { fastcgi_pass 127.0.0.1:9000; }'

const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (...lines: string[]) => `events {}\nhttp {\n${lines.join('\n')}\n}\n`
const inServer = (...lines: string[]) => inHttp('server {', ...lines, '}')
const inLocation = (line: string, ...others: string[]) => inServer('location / {', line, '}', ...others)

const fault = (
  cause: TryFilesExplanation['cause'],
  line: number,
  value: string,
  fixed: string | null,
  file = main,
): TryFilesExplanation => ({ kind: 'try-files', cause, file, line, value, fixed })

type Case = [text: string, found: TryFilesExplanation[]]

const cycles: Case[] = (
  [
    ['try_files $uri $uri/;', '$uri/'],
    ['try_files $uri $uri/ $uri;', '$uri'],
    ['try_files $uri $uri/ $uri/index.html;', '$uri/index.html'],
    ['try_files $uri $uri/?$args;', '$uri/?$args'],
    ['try_files $uri ${uri}/;', '${uri}/'],
    ['try_files $uri $document_uri/;', '$document_uri/'],
    ['try_files $uri $request_uri;', '$request_uri'],
    ['try_files $uri "$uri/";', '$uri/'],
  ] as const
).map(([line, value]) => [inLocation(line), [fault('cycle', 5, value, line.replace(';', ' =404;'))]])

const slashless: Case[] = (
  [
    ['try_files $uri $uri/ index.php;', 'index.php', 'try_files $uri $uri/ /index.php;'],
    ['try_files $uri $uri/ index.html;', 'index.html', 'try_files $uri $uri/ /index.html;'],
    ['try_files $uri index.php?$args;', 'index.php?$args', 'try_files $uri /index.php?$args;'],
    ['try_files $uri app/index;', 'app/index', 'try_files $uri /app/index;'],
    ['try_files $uri 404.html;', '404.html', 'try_files $uri /404.html;'],
    ['try_files $uri "index.html";', 'index.html', 'try_files $uri "/index.html";'],
    ["try_files $uri 'index.html';", 'index.html', "try_files $uri '/index.html';"],
  ] as const
).map(([line, value, fixed]) => [inLocation(line), [fault('no-slash', 5, value, fixed)]])

const nameless: Case[] = [
  [inLocation('try_files $uri @nope;'), [fault('no-name', 5, '@nope', null)]],
  [
    inLocation('try_files $uri @bakend;', 'location @backend { return 204; }'),
    [fault('no-name', 5, '@bakend', 'try_files $uri @backend;')],
  ],
  [inLocation('try_files $uri "@App";', 'location @app { return 204; }'), [fault('no-name', 5, '@App', 'try_files $uri "@app";')]],
  [
    inLocation('try_files $uri @app;', 'location @app1 { return 204; }', 'location @app2 { return 204; }'),
    [fault('no-name', 5, '@app', null)],
  ],
  [
    inHttp('server {', 'location / {', 'try_files $uri @x;', '}', '}', 'server { listen 81; location @x { return 204; } }'),
    [fault('no-name', 5, '@x', null)],
  ],
]

const placed: Case[] = [
  [inServer('try_files $uri $uri/;', PHP), [fault('cycle', 4, '$uri/', 'try_files $uri $uri/ =404;')]],
  [inServer('try_files $uri @nope;'), [fault('no-name', 4, '@nope', null)]],
  [
    inServer('location /a {', 'location /a/b {', 'try_files $uri index.html;', '}', '}'),
    [fault('no-slash', 6, 'index.html', 'try_files $uri /index.html;')],
  ],
  [
    inServer('location /a { try_files $uri $uri/; } location /b { try_files $uri index.html; }'),
    [
      fault('cycle', 4, '$uri/', 'location /a { try_files $uri $uri/ =404; } location /b { try_files $uri index.html; }'),
      fault('no-slash', 4, 'index.html', 'location /a { try_files $uri $uri/; } location /b { try_files $uri /index.html; }'),
    ],
  ],
  [
    inServer('location ~ \\.html$ {', 'try_files $uri $uri/index.html;', '}'),
    [fault('cycle', 5, '$uri/index.html', 'try_files $uri $uri/index.html =404;')],
  ],
  [inLocation('try_files $uri\n$uri/;'), [fault('cycle', 5, '$uri/', null)]],
]

const quiet = [
  ...[
    '$uri $uri/ =404',
    '$uri = 404',
    '$uri /index.html',
    '$uri /index.html$is_args$args',
    '$uri /index.php',
    '$uri @x',
    '$uri $fallback',
    '$uri $uri.html /',
    '$uri 404',
    '$uri http://a.example/',
    '$uri $uri/index.php',
  ].map((values) => inLocation(`try_files ${values};`, 'set $fallback /a;', 'location @x { return 204; }', PHP)),
  inServer('location /a {', 'rewrite ^/a(.*)$ $1 break;', 'try_files $uri $uri/;', '}'),
  inServer('location @x {', 'try_files $uri $uri/;', '}'),
  inServer('try_files $uri $uri/;', 'location / { return 204; }'),
]

describe.each(['1.18', '1.30'])('the last value of try_files, on nginx %s', (nginx) => {
  it.each([...cycles, ...slashless, ...nameless, ...placed])('is reported: %s', (text, found) => {
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.tryFiles).toEqual(found)
      expect(checkView(answer)).toMatchObject({ state: 'accepted', tryFiles: found })
    }
  })

  it.each(quiet)('is left alone: %s', (text) => {
    const answer = answerOf(text, nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('tryFiles')
  })

  it('reads a name that is not ASCII from bytes', () => {
    const files = { [main]: new TextEncoder().encode(inLocation('try_files /あ/$uri index.html;')) }
    expect(answerOf(files, nginx).tryFiles).toEqual([fault('no-slash', 5, 'index.html', 'try_files /あ/$uri /index.html;')])
  })

  it('does not say that a name is missing when an include in the server was not given', () => {
    expect(answerOf(inLocation('try_files $uri @x;', 'include a.conf;'), nginx)).not.toHaveProperty('tryFiles')
    expect(answerOf(inLocation('try_files $uri @x;', 'include a/*.conf;'), nginx)).not.toHaveProperty('tryFiles')
    expect(answerOf(inLocation('try_files $uri $uri/index.php;', 'include a.conf;'), nginx)).not.toHaveProperty('tryFiles')
  })

  it('reports the rest next to an include that was not given', () => {
    const found = [fault('cycle', 5, '$uri/', 'try_files $uri $uri/ =404;')]
    expect(answerOf(inLocation('try_files $uri $uri/;', 'include a.conf;'), nginx).tryFiles).toEqual(found)
    const other = inHttp('include b.conf;', 'server {', 'include mime.types;', 'location / { try_files $uri @x; }', '}')
    expect(answerOf(other, nginx).tryFiles).toEqual([fault('no-name', 6, '@x', null)])
  })

  it('is reported once in a file that two servers include', () => {
    const files = {
      [main]: inHttp('server { listen 81; include a.conf; }', 'server { listen 82; include a.conf; }'),
      'a.conf': 'location / { try_files $uri $uri/; }\nlocation /a { try_files $uri @x; }\n',
    }
    expect(answerOf(files, nginx).tryFiles).toEqual([
      fault('cycle', 1, '$uri/', 'location / { try_files $uri $uri/ =404; }', 'a.conf'),
      fault('no-name', 2, '@x', null, 'a.conf'),
    ])
  })

  it('takes a name that one of the servers has as given', () => {
    const files = {
      [main]: inHttp('server { listen 81; include a.conf; }', 'server { listen 82; include a.conf; location @x { return 204; } }'),
      'a.conf': 'location / { try_files $uri @x; }\n',
    }
    expect(answerOf(files, nginx)).not.toHaveProperty('tryFiles')
  })

  it('is reported next to an unrelated error', () => {
    const answer = answerOf(inServer('gzip maybe;', 'location / {', 'try_files $uri $uri/;', '}'), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.tryFiles).toEqual([fault('cycle', 6, '$uri/', 'try_files $uri $uri/ =404;')])
  })

  it('suggests no other name for a very short one', () => {
    const { tryFiles } = answerOf(inServer('location / {\ntry_files $uri @a;\n}\nlocation @b { }'), nginx)
    expect(tryFiles).toMatchObject([{ cause: 'no-name', value: '@a', fixed: null }])
  })
})
