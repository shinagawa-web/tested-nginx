import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { SelfExplanation } from '../src/explain-self'

const main = 'nginx.conf'
const HOST = 'proxy_set_header Host $host;'
const TLS = 'ssl_certificate a.pem; ssl_certificate_key a.key;'

const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (...lines: string[]) => `events {}\nhttp {\n${lines.join('\n')}\n}\n`
const inServer = (listen: string, ...lines: string[]) => inHttp('server {', listen, ...lines, '}')

const self = (
  line: number,
  target: string,
  port: number,
  address: string | null,
  more: Partial<SelfExplanation> = {},
): SelfExplanation => ({
  kind: 'self',
  file: main,
  line,
  target,
  port,
  listen: address === null ? null : { address, line: 4, file: null },
  fixed: null,
  ...more,
})
const at5 = (target: string, port: number, address: string | null) => [self(5, target, port, address)]
const listenAt = (address: string, line: number) => ({ listen: { address, line, file: null } })

const loops: [text: string, found: SelfExplanation[]][] = [
  [inServer('listen 81;', 'location / { proxy_pass http://127.0.0.1:81; }'), at5('127.0.0.1:81', 81, '81')],
  [inServer('listen 90;', 'location / { proxy_pass http://127.0.0.1:90/x/; }'), at5('127.0.0.1:90', 90, '90')],
  [inServer('listen 85;', 'location /api { proxy_pass http://127.0.0.1:85; }', 'location / { root /a; }'), at5('127.0.0.1:85', 85, '85')],
  [inHttp('upstream me { server 127.0.0.1:86; }', 'server { listen 86; location / { proxy_pass http://me; } }'), [self(4, 'me', 86, '86')]],
  [
    inHttp(
      'upstream me { server localhost; server 127.0.0.1:82; keepalive 2; }',
      'server { listen 80; listen 82; location / { proxy_pass http://me; } }',
    ),
    [self(4, 'me', 80, '80')],
  ],
  [
    inHttp(
      'server { listen 87; server_name a; }',
      'server {',
      'listen 87;',
      'server_name b;',
      HOST,
      'location / {',
      'proxy_pass http://127.0.0.1:87;',
      '}',
      '}',
    ),
    [self(9, '127.0.0.1:87', 87, '87', listenAt('87', 5))],
  ],
  ...['$http_host', '"${host}"', '$host:$server_port'].map((host): [string, SelfExplanation[]] => [
    inHttp(
      'server { listen 87; server_name a; }',
      `server { listen 87; server_name b; location / { proxy_set_header Host ${host}; proxy_pass http://127.0.0.1:87; } }`,
    ),
    [self(4, '127.0.0.1:87', 87, '87')],
  ]),
  [
    inHttp('server { listen 87; server_name a; }', 'server { listen 87 default_server; location / { proxy_pass http://127.0.0.1:87; } }'),
    [self(4, '127.0.0.1:87', 87, '87')],
  ],
  [inServer('listen 81;', 'location / { proxy_pass "http://localhost:81"; }'), at5('localhost:81', 81, '81')],
  [inServer('listen "81" default_server backlog=9;', "location / { proxy_pass 'http://LOCALHOST:81/'; }"), at5('LOCALHOST:81', 81, '81')],
  [inServer('listen 127.0.0.1:81;', 'location / { proxy_pass http://127.0.0.1:81; }'), at5('127.0.0.1:81', 81, '127.0.0.1:81')],
  [inServer('listen 10.0.0.1:81;', 'location / { proxy_pass http://10.0.0.1:81; }'), at5('10.0.0.1:81', 81, '10.0.0.1:81')],
  [inServer('listen 0.0.0.0:81;', 'location / { proxy_pass http://127.0.0.1:81; }'), at5('127.0.0.1:81', 81, '0.0.0.0:81')],
  [inServer('listen *:81;', 'location / { proxy_pass http://127.0.0.1:81; }'), at5('127.0.0.1:81', 81, '*:81')],
  [inServer('listen [::]:81;', 'location / { proxy_pass http://[::1]:81; }'), at5('[::1]:81', 81, '[::]:81')],
  [inServer('listen 80; listen [::1]:81;', 'location / { proxy_pass http://[::1]:81; }'), at5('[::1]:81', 81, '[::1]:81')],
  [inServer('listen 81-83;', 'location / { proxy_pass http://127.0.0.1:82; }'), at5('127.0.0.1:82', 82, '81-83')],
  [inServer('server_name a;', 'location / { proxy_pass http://localhost; }'), at5('localhost', 80, null)],
  [inServer(`listen 443 ssl; ${TLS}`, 'location / { proxy_pass https://127.0.0.1; }'), at5('127.0.0.1', 443, '443')],
  [
    inServer('listen 81;', 'location /app/ { proxy_pass http://127.0.0.1:81/app/; }', 'location ~ x { root /a; }'),
    at5('127.0.0.1:81', 81, '81'),
  ],
  [inServer('listen 81;', 'location / { proxy_pass http://127.0.0.1:81/x/; }', 'location /y/ { root /a; }'), at5('127.0.0.1:81', 81, '81')],
  [inServer('listen 81;', 'location /a { root /a; location /a/b { proxy_pass http://127.0.0.1:81; } }'), at5('127.0.0.1:81', 81, '81')],
]

const quiet = [
  inServer('listen 84;', 'location /api { proxy_pass http://127.0.0.1:84/; }', 'location / { root /a; }'),
  inServer('listen 89;', 'location /app/ { proxy_pass http://localhost:89/; }', 'location / { root /a; }'),
  inHttp('server { listen 82; }', 'server { listen 82; server_name a; location / { proxy_pass http://127.0.0.1:82; } }'),
  inHttp('server { listen 82; server_name a; location / { proxy_pass http://127.0.0.1:82; } }', 'server { listen 82 default_server; }'),
  inHttp('server { listen 82; location / { proxy_pass http://localhost:82; } }', 'server { listen 82; server_name localhost; }'),
  inHttp(
    'server { listen 82; location / { proxy_set_header Host b.test; proxy_pass http://127.0.0.1:82; } }',
    'server { listen 82; server_name *.test; }',
  ),
  inHttp('server { listen 82; location / { proxy_pass http://127.0.0.1:82; } }', 'server { listen 127.0.0.1:82; }'),
  inHttp('server { listen 82; }', `server { listen 81; listen 82; location / { ${HOST} proxy_pass http://127.0.0.1:82; } }`),
  inHttp('server { listen 81; location / { proxy_pass http://localhost:81; } }', 'server { listen [::]:81; }'),
  inServer('listen 81;', 'location / { proxy_pass http://127.0.0.1:82; }'),
  inServer('listen 81;', 'location / { proxy_pass http://10.0.0.1:81; }'),
  inServer('listen 81;', 'location / { proxy_pass http://[::1]:81; }'),
  inServer('listen [::]:81;', 'location / { proxy_pass http://127.0.0.1:81; }'),
  inServer('listen 10.0.0.1:81;', 'location / { proxy_pass http://127.0.0.1:81; }'),
  inServer('listen unix:/a.sock;', 'location / { proxy_pass http://127.0.0.1; }'),
  inServer('listen 81;', 'location / { proxy_pass http://127.0.0.1:81$request_uri; }'),
  inServer('listen 81;', 'location / { proxy_pass https://127.0.0.1:81; }'),
  inServer(`listen 443 ssl; ${TLS}`, 'location / { proxy_pass http://127.0.0.1:443; }'),
  inServer('listen 81 proxy_protocol;', 'location / { proxy_pass http://127.0.0.1:81; }'),
  inServer('listen 81;', 'location / { proxy_pass http://127.0.0.1:81/x/; }', 'location /x/ { root /a; }'),
  inServer('listen 81;', 'location / { proxy_pass http://127.0.0.1:81/x/; }', 'location ~ y { root /a; }'),
  inServer('listen 81;', 'location / { proxy_pass http://127.0.0.1:81/x; }', 'location = /x { root /a; }'),
  ...[
    'if ($arg_a) { return 204; }',
    'rewrite ^/a /b break;',
    'return 204;',
    'internal;',
    'deny all;',
    'try_files $uri @b;',
    'include a.conf;',
  ].map((line) => inServer('listen 81;', `location / { ${line} proxy_pass http://127.0.0.1:81; }`, 'location @b { root /a; }')),
  ...['return 204;', 'if ($host != a) { return 444; }', 'include a.conf;'].map((line) =>
    inServer('listen 81;', line, 'location / { proxy_pass http://127.0.0.1:81; }'),
  ),
  inHttp('upstream me { server 127.0.0.1:86; server 10.0.0.1:86; }', 'server { listen 86; location / { proxy_pass http://me; } }'),
  inHttp('upstream me { server 127.0.0.1:86 down; server 127.0.0.1:86; }', 'server { listen 86; location / { proxy_pass http://me; } }'),
  inHttp('upstream localhost { server 10.0.0.1:86; }', 'server { listen 80; location / { proxy_pass http://localhost; } }'),
  inHttp('include conf.d/*.conf;', 'server { listen 81; location / { proxy_pass http://127.0.0.1:81; } }'),
]

describe.each(['1.18', '1.30'])('a proxy_pass to its own server, on nginx %s', (nginx) => {
  it.each(loops)('is reported: %s', (text, found) => {
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.selfPasses).toEqual(found)
      expect(checkView(answer).selfPasses).toEqual(found)
    }
  })

  it.each(quiet)('is not seen in: %s', (text) => {
    const answer = answerOf(text, nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('selfPasses')
  })

  it('is reported once in a file that two servers include, with the file of the listen', () => {
    const files = {
      [main]: inHttp('server { listen 82; include a.conf; }', 'server {', 'listen 81;', 'include a.conf;', '}'),
      'a.conf': '\nlocation / { proxy_pass http://127.0.0.1:81; }\n',
    }
    const found = self(2, '127.0.0.1:81', 81, null, { file: 'a.conf', listen: { address: '81', line: 5, file: main } })
    expect(answerOf(files, nginx).selfPasses).toEqual([found])
  })

  it('is reported with an include that holds no servers before it, or an include not given after it', () => {
    const server = 'server { listen 81; location / { proxy_pass http://127.0.0.1:81; } }'
    expect(answerOf(inHttp('include mime.types;', server, 'include conf.d/*.conf;'), nginx).selfPasses).toHaveLength(1)
  })

  it('is reported next to an unrelated error', () => {
    const answer = answerOf(inServer('listen 81;', 'location / { proxy_pass http://127.0.0.1:81; }', 'gzip maybe;'), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.selfPasses).toEqual(at5('127.0.0.1:81', 81, '81'))
  })
})

it.each(['optional', 'on'])('a proxy_pass over https is not reported with ssl_verify_client %s', (value) => {
  const text = inServer(
    `listen 443 ssl; ${TLS}`,
    `ssl_client_certificate c.pem; ssl_verify_client ${value};`,
    'location / { proxy_pass https://127.0.0.1; }',
  )
  expect(answerOf(text, '1.30')).not.toHaveProperty('selfPasses')
})
