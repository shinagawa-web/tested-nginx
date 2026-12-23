import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inLocation = (body: string) => `server { location / {\n${body}\n} }`
const inUpstream = (body: string) => inHttp(`upstream u {\n${body}\n}`)
const withUpstream = (body: string, name = 'u') => inHttp(`upstream ${name} { server a:80; } ${inLocation(body)}`)
const said = (given: string | Files, nginx: string) => {
  const { error, explanation } = checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
  return { message: error?.message, explanation }
}
const at = { kind: 'address', line: 4, file: main }
const prefix = 'invalid URL prefix'
const host = (x: string) => `invalid host in upstream "${x}"`
const port = (x: string) => `invalid port in upstream "${x}"`
const none = (x: string) => `no port in upstream "${x}"`
const partsOf = (given: string) => {
  const [directive, value] = given.replace(/;$/, '').split(' ')
  return { directive, value: value.replaceAll('"', '') }
}

type Row = [given: string, message: string, is: Record<string, unknown>]
const scheme = (given: string, fixed: string): Row => [given, prefix, { cause: 'no-scheme', fixed }]
const noUpstream = (given: string, name: string, address: string, fixed: string): Row => [
  given,
  none(name),
  { cause: 'no-upstream', value: name, add: `upstream ${name} { server ${address}; }`, fixed, similar: null },
]
const noPort = (given: string, fixed: string): Row => [given, none(partsOf(given).value), { cause: 'no-port', fixed }]
const notTaken = (given: string, taken: string, fixed: string, path = false): Row => [
  given,
  host(partsOf(given).value),
  { cause: 'scheme-not-taken', scheme: taken, path, fixed },
]
const path = (given: string, fixed: string, isMore: boolean): Row => [
  given,
  host(partsOf(given).value),
  { cause: 'path-not-taken', path: isMore, fixed },
]
const socket = (given: string, fixed: string): Row => [given, host(partsOf(given).value), { cause: 'socket', fixed }]
const badPort = (given: string, x: string, wrong: string): Row => [given, port(x), { cause: 'bad-port', port: wrong, fixed: null }]

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<Row>([
    scheme('proxy_pass localhost:8000;', 'proxy_pass http://localhost:8000;'),
    scheme('proxy_pass 127.0.0.1:8080;', 'proxy_pass http://127.0.0.1:8080;'),
    scheme('proxy_pass "127.0.0.1:8080";', 'proxy_pass "http://127.0.0.1:8080";'),
    scheme('proxy_pass http:/localhost;', 'proxy_pass http://localhost;'),
    scheme('proxy_pass http:localhost:5000;', 'proxy_pass http://localhost:5000;'),
    scheme('proxy_pass unix:/tmp/a.sock;', 'proxy_pass http://unix:/tmp/a.sock;'),
    scheme('proxy_pass ws://a:80/x;', 'proxy_pass http://a:80/x;'),
    scheme('proxy_pass wss://a/x;', 'proxy_pass https://a/x;'),
    scheme('proxy_pass tcp://a:80;', 'proxy_pass http://a:80;'),
    scheme('proxy_pass <http://a:80>;', 'proxy_pass http://a:80;'),
    scheme('proxy_pass django;', 'proxy_pass http://django;'),
    noUpstream('fastcgi_pass php;', 'php', '127.0.0.1:9000', 'fastcgi_pass 127.0.0.1:9000;'),
    noUpstream('uwsgi_pass app;', 'app', '127.0.0.1:9000', 'uwsgi_pass 127.0.0.1:9000;'),
    noUpstream('scgi_pass app;', 'app', '127.0.0.1:9000', 'scgi_pass 127.0.0.1:9000;'),
    noUpstream('memcached_pass cache;', 'cache', '127.0.0.1:11211', 'memcached_pass 127.0.0.1:11211;'),
    noUpstream('grpc_pass app;', 'app', '127.0.0.1:50051', 'grpc_pass 127.0.0.1:50051;'),
    noUpstream('grpc_pass grpc://app;', 'app', '127.0.0.1:50051', 'grpc_pass grpc://127.0.0.1:50051;'),
    noPort('fastcgi_pass 127.0.0.1;', 'fastcgi_pass 127.0.0.1:9000;'),
    noPort('fastcgi_pass localhost;', 'fastcgi_pass localhost:9000;'),
    noPort('fastcgi_pass [::1];', 'fastcgi_pass [::1]:9000;'),
    noPort('grpc_pass a.example.com;', 'grpc_pass a.example.com:50051;'),
    notTaken('fastcgi_pass http://127.0.0.1:9000;', 'http://', 'fastcgi_pass 127.0.0.1:9000;'),
    notTaken('fastcgi_pass http://127.0.0.1/;', 'http://', 'fastcgi_pass 127.0.0.1:9000;'),
    notTaken('fastcgi_pass http://unix:/a.sock;', 'http://', 'fastcgi_pass unix:/a.sock;'),
    notTaken('grpc_pass http://a:50051;', 'http://', 'grpc_pass a:50051;'),
    notTaken('grpc_pass https://a.com;', 'https://', 'grpc_pass grpcs://a.com:443;'),
    socket('fastcgi_pass /run/php.sock;', 'fastcgi_pass unix:/run/php.sock;'),
    badPort('proxy_pass http://127.0.0.1:80a;', '127.0.0.1:80a', '80a'),
    badPort('proxy_pass http://127.0.0.1:99999/x;', '127.0.0.1:99999/x', '99999'),
    ['proxy_pass http://a:/x;', port('a:/x'), { cause: 'bad-port', value: 'a:', port: '', fixed: null }],
  ])('explains %s in a location', (given, message, is) => {
    expect(said(inHttp(inLocation(given)), nginx)).toEqual({ message, explanation: { ...at, ...partsOf(given), ...is } })
  })

  it.each<Row>([
    notTaken('server http://127.0.0.1:80;', 'http://', 'server 127.0.0.1:80;'),
    notTaken('server http://a:80 weight=5;', 'http://', 'server a:80 weight=5;'),
    notTaken('server "http://a:80/x";', 'http://', 'server "a:80";', true),
    notTaken('server https://a.com;', 'https://', 'server a.com:443;'),
    path('server 127.0.0.1:80/;', 'server 127.0.0.1:80;', false),
    path('server 127.0.0.1:80/x down;', 'server 127.0.0.1:80 down;', true),
    socket('server /tmp/a.sock;', 'server unix:/tmp/a.sock;'),
    badPort('server 127.0.0.1:port;', '127.0.0.1:port', 'port'),
    badPort('server a:0;', 'a:0', '0'),
    ['server web: 8000 weight=5;', port('web:'), { cause: 'bad-port', port: '', fixed: 'server web:8000 weight=5;' }],
    ['server ${H}:${P};', port('${H}:${P}'), { cause: 'variable' }],
    ['server http://$h;', host('http://$h'), { cause: 'variable' }],
  ])('explains %s in an upstream', (given, message, is) => {
    expect(said(inUpstream(given), nginx)).toEqual({ message, explanation: { ...at, ...partsOf(given), ...is } })
  })

  it.each([
    ['proxy_pass http://u:80;', '80', 'proxy_pass http://u;'],
    ['proxy_pass http://u:81/x;', '81', 'proxy_pass http://u/x;'],
    ['fastcgi_pass u:9000;', '9000', 'fastcgi_pass u;'],
  ])('explains the port of an upstream in %s', (given, number, fixed) => {
    const { directive } = partsOf(given)
    expect(said(withUpstream(given), nginx)).toEqual({
      message: `upstream "u" may not have port ${number}`,
      explanation: { ...at, directive, value: 'u', cause: 'upstream-port', fixed },
    })
  })

  it.each([
    ['proxy_pass u:80/x;', 'proxy_pass http://u/x;'],
    ['fastcgi_pass http://u:80;', 'fastcgi_pass u;'],
  ])('leaves no port of an upstream in the line for %s', (given, fixed) => {
    expect(said(withUpstream(given), nginx).explanation).toMatchObject({ fixed })
  })

  it('names an upstream with almost the same name', () => {
    expect(said(withUpstream('fastcgi_pass php;', 'phpp'), nginx).explanation).toMatchObject({ cause: 'no-upstream', similar: 'phpp' })
    expect(said(withUpstream('fastcgi_pass php;', 'api'), nginx).explanation).toMatchObject({ cause: 'no-upstream', similar: null })
  })

  it.each(['', '# server a:80;', 'keepalive 5;'])('explains an upstream with only "%s"', (body) => {
    expect(said(inUpstream(body), nginx)).toEqual({
      message: 'no servers are inside upstream',
      explanation: { ...at, line: 3, directive: 'upstream', value: 'u', cause: 'empty-upstream', add: 'server 127.0.0.1:8080;' },
    })
  })

  it('names the included file', () => {
    const files = { [main]: inHttp('include a.conf;'), 'a.conf': 'upstream u {\nserver http://a:80;\n}\n' }
    expect(said(files, nginx).explanation).toMatchObject({ line: 2, file: 'a.conf', fixed: 'server a:80;' })
  })

  it('finds the directive when everything is on one line', () => {
    const given = 'events {} http { server { location /a { proxy_pass http://a; } location /b { proxy_pass b:80; } } }'
    expect(said(given, nginx).explanation).toMatchObject({ line: 1, value: 'b:80', fixed: 'proxy_pass http://b:80;' })
    const empty = 'events {} http { upstream a { server b; } upstream u { } }'
    expect(said(empty, nginx).explanation).toMatchObject({ line: 1, value: 'u', cause: 'empty-upstream' })
  })

  it('reads bytes', () => {
    const given = inUpstream('server http://a:80; # あ')
    expect(said({ [main]: [...new TextEncoder().encode(given)] }, nginx).explanation).toMatchObject({ fixed: 'server a:80;' })
  })

  it.each([
    ['proxy_pass http://localhost:8000;'],
    ['proxy_pass http://unix:/tmp/a.sock;'],
    ['proxy_pass http://u;'],
    ['proxy_pass http:$uri;'],
    ['fastcgi_pass 127.0.0.1:9000;'],
    ['fastcgi_pass unix:/run/php.sock;'],
    ['fastcgi_pass u;'],
  ])('has nothing to explain for %s', (given) => {
    expect(said(withUpstream(given), nginx)).toEqual({ message: undefined, explanation: undefined })
  })

  it.each([
    [inHttp(inLocation('proxy_pass /a;')), prefix],
    [inHttp(inLocation('fastcgi_pass ...;')), none('...')],
    [inHttp(inLocation('proxy_pass http://http://a;')), port('http://a')],
    [inUpstream('server ::1:80;'), port('::1:80')],
    [inUpstream('sever a:80;'), 'no servers are inside upstream'],
    [inHttp(`upstrem php { server a:80; } ${inLocation('fastcgi_pass php;')}`), none('php')],
    ['events {}\nstream { server { listen 1; proxy_pass php; } }', none('php')],
  ])('explains nothing for %s', (given, message) => {
    expect(said(given, nginx)).toEqual({ message, explanation: undefined })
  })
})
