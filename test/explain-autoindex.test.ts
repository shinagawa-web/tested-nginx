import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { AutoindexExplanation } from '../src/explain-autoindex'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => `server { ${body} }`

const ON = 'autoindex on;'
const OFF = 'autoindex off;'
const CLOSED = 'location / { deny all; }'

const any = (more: Partial<AutoindexExplanation> = {}): AutoindexExplanation => ({ kind: 'autoindex', file: main, line: 3, ...more })

const found: [body: string, more?: Partial<AutoindexExplanation>][] = [
  [`${ON} server { }`],
  [`${ON} server { location / { } }`],
  [`${ON} server { ${CLOSED} location /a { } }`],
  [`${OFF} server { ${ON} }`],
  [inServer(ON)],
  [inServer(`${ON} location / { }`)],
  [inServer(`${ON} ${CLOSED} location /a { }`)],
  [inServer(`${ON} location /a { ${OFF} }`)],
  [inServer(`${ON} location /a { deny all; }`)],
  [inServer(`${ON} location /a { proxy_pass http://127.0.0.1:81; }`)],
  [inServer(`${ON} location / { ${OFF} } location /a { }`)],
  [inServer(`${ON} ${CLOSED} location /a { internal; } location /b { }`)],
  [inServer(`location / { ${ON} }`)],
  [inServer(`location /a { ${ON} }`)],
  [inServer(`location ^~ /a/ { ${ON} }`)],
  [inServer(`location = / { ${ON} }`)],
  [inServer(`location = /a/ { ${ON} }`)],
  [inServer(`location =/a/ { ${ON} }`)],
  [inServer(`location ~ ^/a { ${ON} }`)],
  [inServer(`location ~* ^/a { ${ON} }`)],
  [inServer(`location ~ ^/a.b/$ { ${ON} }`)],
  [inServer(`location ~ \\.d/ { ${ON} }`)],
  [inServer(`${ON} location ~ \\.png$ { }`)],
  [inServer(`${OFF} location /a { ${ON} }`)],
  [`server {\nlocation /a {\n${ON}\n}\n}`, { line: 5 }],
  [inServer(`location /a { location /a/b { ${ON} } }`)],
  [inServer(`location /a { ${ON} location /a/b { ${OFF} } }`)],
  [inServer(`location /a { ${ON} deny all; } location /b {\n${ON} }`), { line: 4 }],
  [inServer(`${CLOSED} location /a { ${ON} return 404; location /a/b { } }`)],
  [inServer(`location /a { ${ON} proxy_pass http://127.0.0.1:81; location /a/b { } }`)],
  [inServer(`location /a { ${ON} try_files $uri =404; location /a/b { } }`)],
  [inServer(`try_files $uri =404; location /a { ${ON} }`)],
  [inServer('autoindex "on";')],
  [inServer("autoindex 'on';")],
  [inServer('autoindex ON;')],
  [inServer('autoindex On;')],
  [inServer(`location /a/ { alias /srv/a/; ${ON} }`)],
  [inServer(`location /a { root /srv; ${ON} }`)],
  [inServer(`location /a { ${ON} try_files $uri $uri/ =404; }`)],
  [inServer(`location /a { ${ON} try_files $uri/ /index.html; }`)],
  [inServer(`${ON} try_files $uri $uri/ =404;`)],
  [inServer(`location /a { ${ON} auth_basic off; }`)],
  [inServer(`location /a { ${ON} allow all; }`)],
  [inServer(`location /a { ${ON} if ($arg_a) { return 404; } }`)],
  [`${ON} server { return 301 https://a.example/; } server { listen 81; }`],
  [inServer(`include proxy_params; ${ON}`)],
  [`include mime.types; ${ON} server { }`],
  [`include conf.d/*.conf; ${inServer(ON)}`],
  [`include conf.d/*.conf; ${inServer(`location /a { ${ON} }`)}`],
  [inServer(`${ON} location /a { include a.conf; }`)],
  [`${ON} server { include a.conf; } server { listen 81; }`],
]

const quiet = [
  'server { }',
  inServer('location /a { }'),
  ON,
  `${OFF} server { }`,
  inServer(OFF),
  inServer('autoindex OFF;'),
  inServer(`location /a { ${OFF} }`),
  `${ON} server { ${OFF} }`,
  `${ON} server { location / { ${OFF} } }`,
  inServer(`${ON} location / { ${OFF} }`),
  inServer(`${ON} location / { ${OFF} location /a { } }`),
  ...['deny all;', 'allow 192.0.2.1; deny all;', 'auth_basic a; auth_basic_user_file a;', 'auth_request /b;'].flatMap((limit) => [
    `${limit} ${ON} server { }`,
    `${limit} server { ${ON} }`,
    `${limit} server { location /a { ${ON} } }`,
    `${ON} server { ${limit} }`,
    inServer(`${limit} ${ON}`),
    inServer(`${limit} location /a { ${ON} }`),
    inServer(`location /a { ${limit} ${ON} }`),
    inServer(`location /a { ${limit} location /a/b { ${ON} } }`),
    inServer(`${ON} location / { ${limit} }`),
  ]),
  inServer(`location /a { internal; ${ON} }`),
  inServer(`location /a { internal; location /a/b { ${ON} } }`),
  ...['proxy_pass http://127.0.0.1:81;', 'grpc_pass 127.0.0.1:81;', 'return 404;'].flatMap((answer) => [
    inServer(`location /a { ${ON} ${answer} }`),
    inServer(`${ON} location / { ${answer} }`),
    `${ON} server { location / { ${answer} } }`,
  ]),
  ...['fastcgi_pass', 'uwsgi_pass', 'scgi_pass', 'set $memcached_key $uri; memcached_pass'].map((name) =>
    inServer(`location /a { ${ON} ${name} 127.0.0.1:81; }`),
  ),
  inServer(`location = /a { ${ON} }`),
  ...['~ \\.png$', '~* \\.(png|jpe?g)$', '~* \\.(?:css|js)$', '~\\.php$'].flatMap((files) => [
    inServer(`location ${files} { ${ON} }`),
    inServer(`${ON} ${CLOSED} location ${files} { }`),
  ]),
  inServer(`location /a { ${ON} stub_status; }`),
  inServer(`location /a { ${ON} empty_gif; }`),
  inServer(`location =/a { ${ON} }`),
  inServer(`${ON} return 404;`),
  inServer(`return 404; location /a { ${ON} }`),
  `${ON} server { return 404; location /a { } }`,
  ...['$uri =404', '$uri /index.html', '$uri /a/', '$uri @a'].flatMap((tried) => [
    inServer(`location /a { ${ON} try_files ${tried}; } location @a { return 404; }`),
    inServer(`${ON} try_files ${tried}; location @a { return 404; }`),
  ]),
  ...['include a.conf;', 'include a/*.conf;'].flatMap((include) => [
    `${include} ${ON} server { }`,
    `${include} ${ON} server { location /a { } }`,
    `${ON} server { ${include} }`,
    inServer(`${include} ${ON}`),
    inServer(`${include} location /a { ${ON} }`),
    inServer(`location /a { ${include} ${ON} }`),
    inServer(`location /a { ${include} location /a/b { ${ON} } }`),
    inServer(`${ON} location / { ${include} }`),
  ]),
]

describe.each(['1.18', '1.30'])('a list of files that anyone can see, on nginx %s', (nginx) => {
  it.each(found)('is reported: %s', (body, more) => {
    const text = inHttp(body)
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.autoindexes).toEqual([any(more)])
      expect(checkView(answer).autoindexes).toEqual(answer.autoindexes)
    }
  })

  it.each(quiet)('is left alone: %s', (body) => {
    const answer = answerOf(inHttp(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('autoindexes')
    expect(checkView(answer).autoindexes).toEqual([])
  })

  it('is gone without the line', () => {
    expect(answerOf(inHttp(inServer(`location /a { root /srv; ${ON} }`)), nginx).autoindexes).toEqual([any()])
    const answer = answerOf(inHttp(inServer('location /a { root /srv; }')), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('autoindexes')
  })

  it('is looked for in each server on its own', () => {
    const servers = `server { listen 81;\n${ON} deny all;\n}\nserver { listen 82;\n${ON}\n}`
    const answer = answerOf(inHttp(servers), nginx)
    expect(answer.error).toBeNull()
    expect(answer.autoindexes).toEqual([any({ line: 7 })])
  })

  it('is reported for each line, and once for a line', () => {
    const lines = `location /a { ${ON} }\nlocation /b { ${ON} }`
    expect(answerOf(inHttp(inServer(lines)), nginx).autoindexes).toEqual([any(), any({ line: 4 })])
    const servers = `${ON}\nserver { listen 81; }\nserver { listen 82; location /a { } }`
    expect(answerOf(inHttp(servers), nginx).autoindexes).toEqual([any()])
  })

  it.each(['', 'deny all;'])('is reported once for a file that two servers include, the first with "%s"', (own) => {
    const files = {
      [main]: inHttp(`server { listen 81; ${own} include a.conf; }\nserver { listen 82; include a.conf; }`),
      'a.conf': `\n${ON}\n`,
    }
    const answer = answerOf(files, nginx)
    expect(answer.error).toBeNull()
    expect(answer.autoindexes).toEqual([any({ file: 'a.conf', line: 2 })])
  })

  it('is reported next to an unrelated error, but not at the place of one', () => {
    const answer = answerOf(inHttp(inServer(`${ON}\ngzip maybe;`)), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.autoindexes).toEqual([any()])
    expect(answerOf(inHttp(inServer(`gzip maybe; ${ON}`)), nginx)).not.toHaveProperty('autoindexes')
  })
})
