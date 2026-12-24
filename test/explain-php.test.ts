import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { PhpExplanation } from '../src/explain-php'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)

const PHP = 'location ~ \\.php$ { fastcgi_pass 127.0.0.1:9000; }'
const ADMIN = 'location /admin/ { deny all; }'

const open = (more: Partial<PhpExplanation> = {}): PhpExplanation => ({
  kind: 'php',
  file: main,
  line: 4,
  location: '/admin/',
  request: '/admin/x.php',
  php: 'location ~ \\.php$',
  phpFile: main,
  phpLine: 5,
  ...more,
})

const found: [body: string, more?: Partial<PhpExplanation>][] = [
  [`${ADMIN}\n${PHP}`],
  [`location /admin/ { deny 192.0.2.1; }\n${PHP}`],
  [`location /admin/ { allow 192.0.2.1; deny all; }\n${PHP}`],
  [`location /admin/ { auth_basic "a"; auth_basic_user_file a; }\n${PHP}`],
  [`location /admin/ { auth_request /auth; }\n${PHP}`],
  [`location /admin/ { satisfy all; deny all; }\n${PHP}`],
  [`location /admin { deny all; }\n${PHP}`, { location: '/admin' }],
  [`location / { deny all; }\n${PHP}`, { location: '/', request: '/x.php' }],
  [`location "/admin/" { deny all; }\n${PHP}`],
  [`location /admin/ { deny all; try_files $uri =404; }\n${PHP}`],
  [`location /admin/ { deny all; location /admin/img/ { expires 1d; } }\n${PHP}`],
  [`location /admin/ { deny all; location ~ \\.jpg$ { expires 1d; } }\n${PHP}`],
  [`${ADMIN}\nlocation ~* \\.PHP$ { fastcgi_pass 127.0.0.1:9000; }`, { php: 'location ~* \\.PHP$' }],
  [`${ADMIN}\nlocation ~ [^/]\\.php(/|$) { fastcgi_pass 127.0.0.1:9000; }`, { php: 'location ~ [^/]\\.php(/|$)' }],
  [`${ADMIN}\nlocation ~ "\\.php$" { fastcgi_pass 127.0.0.1:9000; }`, { php: 'location ~ "\\.php$"' }],
  [`${ADMIN}\nlocation ~ \\.php$ { include fastcgi_params; fastcgi_pass 127.0.0.1:9000; }`],
  [`${ADMIN}\nlocation ~ \\.php$ { include snippets/fastcgi-php.conf; fastcgi_pass 127.0.0.1:9000; }`],
  [`${ADMIN} if ($host = a.example) { return 404; }\n${PHP}`],
  [`${ADMIN}\n${PHP}\nlocation ~ ^/admin/ { deny all; }`],
  [`${ADMIN} location ~ \\.jpg$ { expires 1d; }\n${PHP}`],
  [`${ADMIN} location ^~ /admin/img/ { expires 1d; }\n${PHP}`],
  [`${ADMIN} location ^~ / { expires 1d; }\n${PHP}`],
  [`${ADMIN} location = /admin/ { return 204; }\n${PHP}`],
  [`${ADMIN} auth_basic off;\n${PHP}`],
  [`${ADMIN} location /pub/ { satisfy any; }\n${PHP}`],
  [`${PHP}\n${ADMIN}`, { line: 5, phpLine: 4 }],
]

const quiet = [
  ADMIN,
  PHP,
  `location /admin/ { }\n${PHP}`,
  `location /admin/ { allow all; }\n${PHP}`,
  `location /admin/ { auth_basic off; }\n${PHP}`,
  `location /admin/ { auth_request off; }\n${PHP}`,
  `location /admin/ { limit_except GET { deny all; } }\n${PHP}`,
  `location ^~ /admin/ { deny all; }\n${PHP}`,
  `location ^~/admin/ { deny all; }\n${PHP}`,
  `location = /admin/ { deny all; }\n${PHP}`,
  `location ~ ^/admin/ { deny all; }\n${PHP}`,
  `location @admin { deny all; }\n${PHP}`,
  `location /a/ { location /a/admin/ { deny all; } }\n${PHP}`,
  `location /admin/ { deny all; ${PHP} }\n${PHP}`,
  `location /admin/ { deny all; location /admin/x { } }\n${PHP}`,
  `location /admin/ { deny all; location = /admin/x.php { } }\n${PHP}`,
  `location /admin/ { deny all; location ~ (?i)\\.php$ { fastcgi_pass 127.0.0.1:9000; } }\n${PHP}`,
  ...[
    'alias /srv/a/;',
    'root /srv/a;',
    'return 404;',
    'stub_status;',
    'proxy_pass http://127.0.0.1:81;',
    'fastcgi_pass 127.0.0.1:9001;',
  ].map((own) => `location /admin/ { deny all; ${own} }\n${PHP}`),
  `${ADMIN} location ^~ /admin/x { }\n${PHP}`,
  `location /admin { deny all; } location ^~ /admin/ { }\n${PHP}`,
  `location /admin { deny all; } location /admin/ { }\n${PHP}`,
  `${ADMIN} location = /admin/x.php { return 404; }\n${PHP}`,
  `location /.user.ini { deny all; }\n${PHP}`,
  ...['deny 192.0.2.1;', 'allow 192.0.2.1;', 'auth_basic "a";', 'auth_request /auth;', 'satisfy any;', 'return 404;'].map(
    (own) => `${own} ${ADMIN}\n${PHP}`,
  ),
  `location /admin/ { satisfy any; allow 192.0.2.1; deny all; }\n${PHP}`,
  ...['deny all;', 'allow all;', 'auth_basic "a";', 'auth_basic off;', 'auth_request /auth;', 'internal;', 'return 404;'].map(
    (own) => `${ADMIN}\nlocation ~ \\.php$ { ${own} fastcgi_pass 127.0.0.1:9000; }`,
  ),
  `${ADMIN}\nlocation ~ \\.php$ { location ~ ^/admin/ { deny all; } fastcgi_pass 127.0.0.1:9000; }`,
  `${ADMIN}\nlocation ~ \\.php$ { proxy_pass http://127.0.0.1:81; }`,
  `${ADMIN} if ($uri ~ ^/admin) { return 403; }\n${PHP}`,
  `${ADMIN}\nlocation ~ \\.php$ { if ($request_uri ~ ^/admin) { return 403; } fastcgi_pass 127.0.0.1:9000; }`,
  `${ADMIN}\nlocation ~ ^/admin/ { deny all; }\n${PHP}`,
  `location /.git/ { deny all; }\nlocation ~ /\\. { deny all; }\n${PHP}`,
  `${ADMIN}\nlocation ~ ^/index\\.php$ { fastcgi_pass 127.0.0.1:9000; }`,
  `${ADMIN}\n${PHP}\nlocation ~ (?i)\\.jpg$ { expires 1d; }`,
  ...['include a.conf;', 'include a/*.conf;'].flatMap((include) => [
    `location /admin/ { deny all; ${include} }\n${PHP}`,
    `${ADMIN}\nlocation ~ \\.php$ { ${include} fastcgi_pass 127.0.0.1:9000; }`,
    `${include} ${ADMIN}\n${PHP}`,
  ]),
]

describe.each(['1.18', '1.30'])('a restriction that PHP files get around, on nginx %s', (nginx) => {
  it.each(found)('is reported: %s', (body, more) => {
    const text = inServer(body)
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.phps).toEqual([open(more)])
      expect(checkView(answer).phps).toEqual(answer.phps)
    }
  })

  it.each(quiet)('is left alone: %s', (body) => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('phps')
    expect(checkView(answer).phps).toEqual([])
  })

  it.each(['deny all;', 'allow all;', 'auth_basic "a";', 'auth_request /auth;', 'satisfy any;'])('is left alone with %s in http', (own) => {
    const answer = answerOf(inHttp(`${own}\nserver {\n${ADMIN}\n${PHP}\n}`), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('phps')
  })

  it('is looked for in each server on its own', () => {
    const text = inHttp(
      `server { listen 81;\n${ADMIN}\n}\nserver { listen 82;\n${ADMIN}\n${PHP}\n}\nserver { listen 83; deny all;\n${ADMIN}\n${PHP}\n}`,
    )
    const answer = answerOf(text, nginx)
    expect(answer.error).toBeNull()
    expect(answer.phps).toEqual([open({ line: 7, phpLine: 8 })])
  })

  it('is reported for each location, and once for a line', () => {
    const b = 'location /b/ { deny all; }'
    expect(answerOf(inServer(`${ADMIN}\n${PHP}\n${b}`), nginx).phps).toEqual([
      open(),
      open({ line: 6, location: '/b/', request: '/b/x.php' }),
    ])
    expect(answerOf(inServer(`${ADMIN} ${b}\n${PHP}`), nginx).phps).toEqual([open()])
  })

  it('is reported with the files of both locations, once for a file that two servers include', () => {
    const files = {
      [main]: inHttp('server { listen 81; include a.conf; include php.conf; }\nserver { listen 82; include a.conf; include php.conf; }'),
      'a.conf': `\n${ADMIN}\n`,
      'php.conf': `${PHP}\n`,
    }
    const answer = answerOf(files, nginx)
    expect(answer.error).toBeNull()
    expect(answer.phps).toEqual([open({ file: 'a.conf', line: 2, phpFile: 'php.conf', phpLine: 1 })])
  })

  it('is gone when the PHP location is also inside', () => {
    const text = inServer(`location /admin/ {\ndeny all;\n${PHP}\n}\n${PHP}`)
    const answer = answerOf(text, nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('phps')
  })

  it('is reported next to an unrelated error, but not at the place of one', () => {
    const answer = answerOf(inServer(`${ADMIN}\n${PHP}\ngzip maybe;`), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.phps).toEqual([open()])
    expect(answerOf(inServer(`gzip maybe; ${ADMIN}\n${PHP}`), nginx)).not.toHaveProperty('phps')
  })
})
