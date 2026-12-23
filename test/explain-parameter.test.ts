import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)
const inUpstream = (body: string) => inHttp(`upstream u {\n${body}\n}`)
const said = (given: string | Files, nginx: string) => {
  const { error, explanation } = checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
  return { message: error?.message, explanation }
}
const invalid = (value: string) => `invalid parameter "${value}"`
const at = { kind: 'invalid-parameter', line: 4, file: main }

type Case = { given: string; x: string; is: Record<string, unknown> }
const ports = (given: string, x: string, ...fixed: string[]): Case => ({ given, x, is: { cause: 'ports', fixed } })
const split = (given: string, x: string, fixed: string): Case => ({
  given,
  x,
  is: { cause: 'split', value: x.replace('=', ''), fixed: [fixed] },
})
const similar = (given: string, x: string, suggestion: string): Case => ({ given, x, is: { cause: 'similar', suggestion } })
const address = (given: string, wrong: string | null, ...fixed: string[]): Case => ({
  given,
  x: given.replace(/^\w+ |;$/g, ''),
  is: { cause: 'address', wrong, fixed },
})
const placeholder = (given: string, x: string, value: string): Case => ({ given, x, is: { cause: 'placeholder', value } })

describe.each(['1.18', '1.24', '1.30'])('at nginx %s', (nginx) => {
  const answer = ({ given, x, is }: Case) => ({
    message: invalid(x),
    explanation: { ...at, value: x, directive: given.split(' ')[0], ...is },
  })

  it.each<Case>([
    ports('listen 80 443 ssl;', '443', 'listen 80;', 'listen 443 ssl;'),
    ports('listen 443 [::]:443 ssl;', '[::]:443', 'listen 443 ssl;', 'listen [::]:443 ssl;'),
    ports('listen 80 [::]:80 ssl;', '[::]:80', 'listen 80 ssl;', 'listen [::]:80 ssl;'),
    ports('listen 80, 443;', '443', 'listen 80;', 'listen 443;'),
    ports('listen 80, 443, 8443 ssl, http2;', '443,', 'listen 80;', 'listen 443 ssl http2;', 'listen 8443 ssl http2;'),
    ports('listen 80 443 ssl default_server;', '443', 'listen 80 default_server;', 'listen 443 ssl default_server;'),
    ports('listen 80 [::]:80 ipv6only=on;', '[::]:80', 'listen 80;', 'listen [::]:80 ipv6only=on;'),
    { given: 'listen 53 udp;', x: 'udp', is: { cause: 'udp' } },
    { given: 'listen 80 example.com;', x: 'example.com', is: { cause: 'host' } },
    { given: 'listen 80 example.com, www.example.com;', x: 'example.com,', is: { cause: 'host', value: 'example.com' } },
    { given: 'listen 80 *.example.com;', x: '*.example.com', is: { cause: 'host' } },
    similar('listen 80 defualt_server;', 'defualt_server', 'default_server'),
    similar('listen 443 sll;', 'sll', 'ssl'),
    similar('listen 80 backlg=5;', 'backlg=5', 'backlog=5'),
    similar('rewrite ^/a /b premanent;', 'premanent', 'permanent'),
    address('allow x.x.x.x;', null),
    address('allow 192.168.1.*;', null, 'allow 192.168.1.0/24;'),
    address('allow 192.168.*;', null, 'allow 192.168.0.0/16;'),
    address('deny 10.*;', null, 'deny 10.0.0.0/8;'),
    address('deny 10.*.*.*;', null, 'deny 10.0.0.0/8;'),
    address('allow 1.2.3.4.*;', null),
    address('allow localhost;', null),
    address('allow 10.0.0.1-10.0.0.5;', null),
    address('allow $ip;', 'variable'),
    address('allow example.com;', 'host'),
    address('deny 256.1.1.1;', 'number'),
    address('allow 300.1.*;', 'number'),
    address('allow 10.0.0.0/33;', 'prefix'),
    placeholder('listen <the port> ssl;', 'port>', '<the port>'),
    placeholder('allow <ip>;', '<ip>', '<ip>'),
    placeholder('limit_req <zone>;', '<zone>', '<zone>'),
  ])('explains $given in a server', (one) => {
    expect(said(inServer(one.given), nginx)).toEqual(answer(one))
  })

  it.each<Case>([
    split('server a:80 weight = 5;', 'weight', 'server a:80 weight=5;'),
    split('server a:80 weight =5 down;', 'weight', 'server a:80 weight=5 down;'),
    split('server a:80 weight= 5;', 'weight=', 'server a:80 weight=5;'),
    split('server a:80 max_fails = 3 fail_timeout = 5s;', 'max_fails', 'server a:80 max_fails=3 fail_timeout=5s;'),
    { given: 'server a:80 slow_start=30s;', x: 'slow_start=30s', is: { cause: 'plus' } },
    similar('server a:80 wieght=5;', 'wieght=5', 'weight=5'),
    similar('server a:80 bakup;', 'bakup', 'backup'),
    placeholder('server a:80 weight=<n>;', 'weight=<n>', '<n>'),
  ])('explains $given in an upstream', (one) => {
    expect(said(inUpstream(one.given), nginx)).toEqual(answer(one))
  })

  it.each([
    ['limit_req off;', 'off'],
    ['rewrite ^/a /b xyzzy;', 'xyzzy'],
    ['rewrite ^/(?<a>b)$ /b xyzzy;', 'xyzzy'],
    ['listen 80 *:80;', '*:80'],
    ['listen 80 99999;', '99999'],
    ['listen ssl 443;', '443'],
    ['listen 80 localhost;', 'localhost'],
    ['listen 80 ipv6only=yes;', 'ipv6only=yes'],
  ])('explains nothing for %s in a server', (given, x) => {
    expect(said(inServer(given), nginx)).toEqual({ message: invalid(x), explanation: undefined })
  })

  it.each([
    ['server a:80 weight;', 'weight'],
    ['server a:80 weight=a;', 'weight=a'],
    ['server a:80 weight = a;', 'weight'],
    ['server a:80 b:80;', 'b:80'],
  ])('explains nothing for %s in an upstream', (given, x) => {
    expect(said(inUpstream(given), nginx)).toEqual({ message: invalid(x), explanation: undefined })
  })

  it('names the included file', () => {
    const files = { [main]: inHttp('include a.conf;'), 'a.conf': 'server {\nlisten 80 443;\n}\n' }
    const fixed = ['listen 80;', 'listen 443;']
    expect(said(files, nginx)).toEqual({
      message: invalid('443'),
      explanation: { ...at, line: 2, file: 'a.conf', value: '443', directive: 'listen', cause: 'ports', fixed },
    })
  })

  it('reads bytes, quotes and words over lines', () => {
    const given = inServer('listen "80" # あ\n443\nssl;')
    const fixed = ['listen "80";', 'listen 443 ssl;']
    expect(said({ [main]: [...new TextEncoder().encode(given)] }, nginx)).toEqual({
      message: invalid('443'),
      explanation: { ...at, value: '443', directive: 'listen', cause: 'ports', fixed },
    })
  })

  it('finds the directive when everything is on one line', () => {
    const given = 'events {} http { server { server_name 443; listen 80 443; } server { listen 81 443; } }'
    expect(said(given, nginx).explanation).toEqual({
      ...at,
      line: 1,
      value: '443',
      directive: 'listen',
      cause: 'ports',
      fixed: ['listen 80;', 'listen 443;'],
    })
  })

  it('leaves a missing semicolon to its own explanation', () => {
    expect(said(inServer('listen 80\nserver_name example.com;'), nginx)).toMatchObject({
      message: invalid('server_name'),
      explanation: { kind: 'missing-semicolon', line: 4, fixed: 'listen 80;' },
    })
  })
})

const listen = (value: string, more: Record<string, unknown>) => ({
  message: invalid(value),
  explanation: { ...at, directive: 'listen', value, ...more },
})

it.each([
  ['1.24', 'listen 443 ssl spdy;', 'listen 443 ssl http2;', false],
  ['1.24', 'listen 443 ssl spdy http2;', 'listen 443 ssl http2;', false],
  ['1.24', 'listen 443 ssl spdy; listen [::]:443 ssl spdy;', 'listen 443 ssl http2;', false],
  ['1.30', 'listen 443 ssl spdy;', 'listen 443 ssl;', true],
  ['1.30', 'listen 443 ssl spdy http2;', 'listen 443 ssl http2;', false],
  ['1.30', 'listen 443 ssl spdy; http2 on;', 'listen 443 ssl;', false],
  ['1.30', 'listen 443 ssl spdy; listen [::]:443 ssl spdy;', 'listen 443 ssl;', true],
])('explains spdy at nginx %s: %s', (nginx, given, fixed, addHttp2) => {
  expect(said(inServer(given), nginx)).toEqual(listen('spdy', { cause: 'spdy', fixed: [fixed], addHttp2 }))
})

it('leaves spdy alone at nginx 1.18, which takes it', () => {
  expect(said(inServer('listen 443 spdy;'), '1.18')).toEqual({ message: undefined, explanation: undefined })
})

it.each([
  ['listen 443 http3;', ['listen 443 quic;']],
  ['listen 443 http3 reuseport;', ['listen 443 quic reuseport;']],
  ['listen 443 ssl http2 http3;', ['listen 443 ssl http2;', 'listen 443 quic;']],
  ['listen 443 ssl; listen 443 ssl http3;', ['listen 443 quic;']],
])('explains http3 at nginx 1.30: %s', (given, fixed) => {
  expect(said(inServer(given), '1.30')).toEqual(listen('http3', { cause: 'http3', fixed }))
})

it.each(['1.18', '1.24'])('explains what nginx %s does not have yet', (nginx) => {
  expect(said(inServer('listen 443 http3;'), nginx)).toEqual(listen('http3', { cause: 'no-http3' }))
  expect(said(inServer('listen 443 quic;'), nginx)).toEqual(listen('quic', { cause: 'no-http3' }))
  expect(said(inServer('listen 443 quik;'), nginx)).toEqual({ message: invalid('quik'), explanation: undefined })
  expect(said(inUpstream('server a:80 resolve;'), nginx)).toEqual({
    message: invalid('resolve'),
    explanation: { ...at, directive: 'server', value: 'resolve', cause: 'resolve' },
  })
})

it.each(['1.24', '1.30'])('explains nothing for proxy_redirect false at nginx %s', (nginx) => {
  expect(said(inServer('location / { proxy_redirect false; }'), nginx)).toEqual({ message: invalid('false'), explanation: undefined })
})

it('explains only a misspelled parameter in stream', () => {
  const stream = (given: string) => `events {}\nstream {\nserver {\n${given}\nreturn a;\n}\n}\n`
  expect(said(stream('listen 80 reusport;'), '1.30')).toEqual(listen('reusport', { cause: 'similar', suggestion: 'reuseport' }))
  expect(said(stream('listen 80 443;'), '1.30')).toEqual({ message: invalid('443'), explanation: undefined })
})
