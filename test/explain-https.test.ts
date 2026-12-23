import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { HttpsExplanation } from '../src/explain-https'

const main = 'nginx.conf'
const PAIR = 'ssl_certificate /c.pem; ssl_certificate_key /k.pem;'
const TO_HTTPS = 'return 301 https://$host$request_uri;'
const BOTH = 'listen 80; listen 443 ssl;'

const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (...lines: string[]) => `events {}\nhttp {\n${lines.join('\n')}\n}\n`
const inServer = (...lines: string[]) => inHttp('server {', ...lines, '}')

type Fault = Partial<Omit<HttpsExplanation, 'kind'>> & Pick<HttpsExplanation, 'line' | 'listen' | 'fixed'>
const entry = (cause: HttpsExplanation['cause'], given: Fault): HttpsExplanation => ({
  kind: 'https',
  cause,
  file: main,
  hasCertificate: true,
  ...given,
})
const noSsl = (line: number, listen: string, fixed: string | null = `${listen} ssl;`, more: Partial<Fault> = {}) =>
  entry('no-ssl', { line, listen, fixed, ...more })
const bare = { hasCertificate: false }
const on80 = (line: number, listen: string, fixed: string) => entry('ssl-on-80', { line, listen, fixed })
const loop = (line: number, listen: string | null = 'listen 80', fixed: string | null = null) => entry('loop', { line, listen, fixed })

type Case = { what: string; text: string; found: HttpsExplanation[] }

const withoutSsl: Case[] = [
  { what: 'no certificate', text: inServer('listen 443;'), found: [noSsl(4, 'listen 443', undefined, bare)] },
  { what: 'a certificate in the server', text: inServer('listen 443;', PAIR), found: [noSsl(4, 'listen 443')] },
  { what: 'a certificate in http', text: inHttp(PAIR, 'server {', 'listen 443;', '}'), found: [noSsl(5, 'listen 443')] },
  ...['*:443', '1.2.3.4:443', '[::]:443', 'localhost:443'].map((address) => ({
    what: address,
    text: inServer(`listen ${address};`, PAIR),
    found: [noSsl(4, `listen ${address}`)],
  })),
  {
    what: 'default_server',
    text: inServer('listen 443 default_server;', PAIR),
    found: [noSsl(4, 'listen 443', 'listen 443 default_server ssl;')],
  },
  { what: 'http2', text: inServer('listen 443 http2;', PAIR), found: [noSsl(4, 'listen 443', 'listen 443 http2 ssl;')] },
  {
    what: 'one line for IPv4 and one for IPv6',
    text: inServer('listen 443;', 'listen [::]:443;', PAIR),
    found: [noSsl(4, 'listen 443'), noSsl(5, 'listen [::]:443')],
  },
  {
    what: 'two servers of one address, one without a certificate',
    text: inHttp('server {', 'listen 443;', PAIR, '}', 'server {', 'listen 443;', '}'),
    found: [noSsl(4, 'listen 443'), noSsl(8, 'listen 443', undefined, bare)],
  },
  { what: 'over two lines', text: inServer('listen 443', 'default_server;', PAIR), found: [noSsl(4, 'listen 443', null)] },
  {
    what: 'ssl on another address of the port',
    text: inHttp('server {', 'listen 443;', PAIR, '}', `server { listen 127.0.0.1:443 ssl; ${PAIR} }`),
    found: [noSsl(4, 'listen 443')],
  },
  { what: 'ssl', text: inServer('listen 443 ssl;', PAIR), found: [] },
  ...['443', '*:443', '0.0.0.0:443'].map((address) => ({
    what: `ssl in another server, on ${address}`,
    text: inHttp(`server { listen 443; ${PAIR} }`, `server { listen ${address} ssl; server_name a; ${PAIR} }`),
    found: [],
  })),
  { what: 'proxy_protocol', text: inServer('listen 443 proxy_protocol;'), found: [] },
  { what: 'another port', text: inServer('listen 8443;', PAIR), found: [] },
  { what: 'a range of ports', text: inServer('listen 443-445;', PAIR), found: [] },
  { what: 'a unix socket', text: inServer('listen unix:/run/a:443;', PAIR), found: [] },
  { what: 'stream', text: 'events {}\nstream {\nserver {\nlisten 443;\nproxy_pass 127.0.0.1:81;\n}\n}\n', found: [] },
]

const sslOn80: Case[] = [
  { what: '80', text: inServer('listen 80 ssl;', PAIR), found: [on80(4, 'listen 80', 'listen 80;')] },
  { what: 'an address without a port', text: inServer('listen 1.2.3.4 ssl;', PAIR), found: [on80(4, 'listen 1.2.3.4', 'listen 1.2.3.4;')] },
  {
    what: 'more options, which include http2',
    text: inServer('listen [::]:80 default_server ssl http2 reuseport;', PAIR),
    found: [on80(4, 'listen [::]:80', 'listen [::]:80 default_server reuseport;')],
  },
  { what: 'over two lines', text: inServer('listen 80', 'ssl;', PAIR), found: [on80(4, 'listen 80', 'listen 80;')] },
  { what: 'no ssl', text: inServer('listen 80;', PAIR), found: [] },
  { what: 'a range that starts at 80', text: inServer('listen 80-81 ssl;', PAIR), found: [] },
  { what: 'error_page 497', text: inServer('listen 80 ssl;', PAIR, 'error_page 497 =301 https://$host$request_uri;'), found: [] },
]

const inBoth = (...lines: string[]) => inServer(BOTH, PAIR, ...lines)
const looping = [
  TO_HTTPS,
  'return 308 https://$host/fixed;',
  'return https://$host$request_uri;',
  'return 301 https://${host}$request_uri;',
  'return 302 https://$http_host$request_uri;',
  'return 301 "https://$host:443$request_uri";',
  'rewrite ^ https://$host$request_uri permanent;',
  'rewrite ^/ https://$host$request_uri redirect;',
  'rewrite ^(.*)$ https://$host$1 permanent;',
  'rewrite ^/(.*)$ https://$host/$1;',
  'rewrite .* https://$host$request_uri;',
]
const ending = [
  'return 301 https://$host:445$request_uri;',
  'return 301 http://$host$request_uri;',
  'return 200 https://$host;',
  'return 301 https://www.$host$request_uri;',
  'return 301 https://$host.a.com$request_uri;',
  'return 301 https://$host$uri_of;',
  'return 301 https://$server_name$request_uri;',
  'return 301 https://a.com$request_uri;',
  'rewrite ^/a https://$host$request_uri permanent;',
  `if ($scheme = http) { ${TO_HTTPS} }`,
  `if ($scheme = http) { return 301 https://$host/a; } ${TO_HTTPS}`,
  `location / { ${TO_HTTPS} }`,
  `return 404; ${TO_HTTPS}`,
  `break; ${TO_HTTPS}`,
  `rewrite ^/a /b last; ${TO_HTTPS}`,
  `rewrite ^/a http://b.com/; ${TO_HTTPS}`,
]
const loops: Case[] = [
  ...looping.map((line) => ({ what: line, text: inBoth(line), found: [loop(6)] })),
  ...ending.map((line) => ({
    what: `not ${line}`,
    text: inHttp('map $uri $uri_of { default /; }', 'server {', BOTH, PAIR, line, '}'),
    found: [],
  })),
  {
    what: 'another port',
    text: inServer('listen 81;', 'listen 445 ssl;', PAIR, 'return 301 https://$host:445$request_uri;'),
    found: [loop(7, 'listen 81')],
  },
  { what: 'a rewrite before it that ends nothing', text: inBoth('rewrite ^/a /b;', TO_HTTPS), found: [loop(7)] },
  { what: 'no plain listen', text: inServer('listen 443 ssl;', PAIR, TO_HTTPS), found: [loop(6, null, '')] },
  {
    what: 'no plain listen, with more on the line',
    text: inServer('listen 443 ssl;', PAIR, `${TO_HTTPS} root /a;`),
    found: [loop(6, null, 'root /a;')],
  },
  { what: 'only http', text: inServer('listen 80;', TO_HTTPS), found: [] },
  { what: 'no listen', text: inServer(TO_HTTPS), found: [] },
  {
    what: 'a listen on 443 that takes TLS from another server',
    text: inHttp(`server { listen 443 ssl; ${PAIR} }`, 'server {', 'listen 80; listen 443; server_name a;', PAIR, TO_HTTPS, '}'),
    found: [loop(7)],
  },
  ...['$server_name', 'a.com', 'A.com'].map((host) => ({
    what: `the name of the server as ${host}`,
    text: inBoth('server_name a.com b.com;', `return 301 https://${host}$request_uri;`),
    found: [loop(7)],
  })),
  { what: 'the name of no server', text: inBoth('server_name a.com;', 'return 301 https://www.a.com$request_uri;'), found: [] },
  { what: '$server_name of _', text: inBoth('server_name _;', 'return 301 https://$server_name$request_uri;'), found: [] },
  ...['$server_name', 'a.com'].map((host) => ({
    what: `the name of another server with https, as ${host}`,
    text: inHttp(
      `server { listen 127.0.0.1:443 ssl; server_name A.com; ${PAIR} }`,
      `server { ${BOTH} server_name a.com; ${PAIR} return 301 https://${host}$request_uri; }`,
    ),
    found: [],
  })),
]

describe.each(['1.18', '1.24', '1.30'])('https, on nginx %s', (nginx) => {
  const knowsSslOn = nginx !== '1.30'

  describe.each([
    ['no ssl on 443', withoutSsl],
    ['ssl on 80', sslOn80],
    ['a redirect that never ends', loops],
  ])('%s', (_, cases) => {
    it.each(cases)('$what', ({ text, found }) => {
      for (const given of [text, new TextEncoder().encode(text)]) {
        const answer = answerOf({ [main]: given }, nginx)
        expect(answer.error).toBeNull()
        expect(answer.https ?? []).toEqual(found)
        expect(checkView(answer)).toMatchObject({ state: 'accepted', https: found })
      }
    })
  })

  it.each([
    ['the server', inServer('listen 443;', 'ssl on;', PAIR)],
    ['http', inHttp('ssl on;', 'server {', 'listen 443;', PAIR, '}')],
  ])('takes ssl on in %s as TLS', (_, text) => {
    const answer = answerOf(text, nginx)
    expect(answer.error === null).toBe(knowsSslOn)
    expect(answer).not.toHaveProperty('https')
  })

  it('leaves out ssl on 80 without a certificate, which nginx refuses', () => {
    const answer = answerOf(inServer('listen 80 ssl;'), nginx)
    expect(answer.error?.message).toContain('no "ssl_certificate" is defined')
    expect(answer).not.toHaveProperty('https')
  })

  it('takes only a certificate of the server when an include in http was not given', () => {
    const http = (...lines: string[]) => inHttp('include conf.d/*.conf;', 'server {', ...lines, '}')
    expect(answerOf(http('listen 443;'), nginx)).not.toHaveProperty('https')
    expect(answerOf(http('listen 443;', PAIR), nginx).https).toEqual([noSsl(5, 'listen 443')])
    expect(answerOf(http('listen 80 ssl;', PAIR), nginx).https).toEqual([on80(5, 'listen 80', 'listen 80;')])
    expect(answerOf(http(BOTH, PAIR, TO_HTTPS), nginx).https).toEqual([loop(7)])
  })

  it('takes the certificate as given when an include in the server was not given', () => {
    const include = 'include snippets/ssl.conf;'
    expect(answerOf(inServer('listen 443;', include), nginx).https ?? []).toEqual(knowsSslOn ? [] : [noSsl(4, 'listen 443')])
    expect(answerOf(inServer('listen 80 ssl;', include), nginx).https).toEqual([on80(4, 'listen 80', 'listen 80;')])
    expect(answerOf(inServer(BOTH, include, TO_HTTPS), nginx).https).toEqual([loop(6)])
  })

  it('looks past an include that is known to hold none of it', () => {
    const text = inHttp('include mime.types;', 'server {', 'listen 443;', 'include fastcgi_params;', '}')
    expect(answerOf(text, nginx).https).toEqual([noSsl(5, 'listen 443', undefined, bare)])
  })

  it('is reported once in a file that two servers include', () => {
    const files = {
      [main]: inHttp('server { include a.conf; server_name a; }', 'server { include a.conf; server_name b; }'),
      'a.conf': `listen 443;\n${PAIR}\n`,
    }
    expect(answerOf(files, nginx).https).toEqual([noSsl(1, 'listen 443', undefined, { file: 'a.conf' })])
  })

  it('is reported next to an unrelated error', () => {
    const answer = answerOf(inServer('gzip maybe;', 'listen 443;', PAIR), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.https).toEqual([noSsl(5, 'listen 443')])
  })

  it('is not reported on the line of the error, or when the text does not parse', () => {
    expect(answerOf(inServer('listen 443 sll;', PAIR), nginx)).not.toHaveProperty('https')
    expect(answerOf('events {}\nhttp {\nserver {\nlisten 443;\n', nginx)).not.toHaveProperty('https')
  })
})

it('does not take quic for TLS over TCP', () => {
  expect(answerOf(inServer('listen 443 quic;', PAIR), '1.30')).not.toHaveProperty('https')
  expect(answerOf(inServer('listen 443 quic;', 'listen 443;', PAIR), '1.30').https).toEqual([noSsl(5, 'listen 443')])
})
