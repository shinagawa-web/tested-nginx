import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { WebsocketExplanation } from '../src/explain-websocket'

const main = 'nginx.conf'
const HTTP11 = 'proxy_http_version 1.1;'
const CONNECTION = 'proxy_set_header Connection "upgrade";'
const UPGRADE = 'proxy_set_header Upgrade $http_upgrade;'
const PASS = 'proxy_pass http://127.0.0.1:81;'
const MAP = "map $http_upgrade $connection_upgrade { default upgrade; '' close; }"

const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (...lines: string[]) => `events {}\nhttp {\n${lines.join('\n')}\n}\n`
const inLocation = (...lines: string[]) => inHttp('server {', 'location / {', ...lines, '}', '}')

type Fault = Omit<WebsocketExplanation, 'kind'>
const lacks = (line: number, cause: Fault['cause'], file = main): Fault => ({
  cause,
  file,
  line,
  add: { version: [HTTP11], connection: [CONNECTION], both: [HTTP11, CONNECTION] }[cause],
  fixed: null,
})
const written = (line: number, fixed: string | null = HTTP11, file = main): Fault => ({ cause: 'version', file, line, add: [], fixed })
const all = (faults: Fault[]): WebsocketExplanation[] => faults.map((fault) => ({ kind: 'websocket', ...fault }))

type Case = { what: string; text: string; old: Fault[]; now: Fault[] }
const cases: Case[] = [
  { what: 'neither', text: inLocation(UPGRADE, PASS), old: [lacks(5, 'both')], now: [lacks(5, 'connection')] },
  { what: 'no version', text: inLocation(UPGRADE, CONNECTION, PASS), old: [lacks(5, 'version')], now: [] },
  { what: 'no Connection', text: inLocation(HTTP11, UPGRADE, PASS), old: [lacks(6, 'connection')], now: [lacks(6, 'connection')] },
  { what: 'all of it', text: inLocation(HTTP11, UPGRADE, CONNECTION, PASS), old: [], now: [] },
  {
    what: 'HTTP/1.0 written',
    text: inLocation('proxy_http_version 1.0;', UPGRADE, CONNECTION, PASS),
    old: [written(5)],
    now: [written(5)],
  },
  {
    what: 'HTTP/1.0 written in quotes, with more on its line',
    text: inLocation(`proxy_http_version "1.0"; ${UPGRADE} ${CONNECTION}`, PASS),
    old: [written(5, `proxy_http_version "1.1"; ${UPGRADE} ${CONNECTION}`)],
    now: [written(5, `proxy_http_version "1.1"; ${UPGRADE} ${CONNECTION}`)],
  },
  {
    what: 'HTTP/1.0 written over two lines',
    text: inLocation('proxy_http_version', '1.0;', UPGRADE, CONNECTION, PASS),
    old: [written(5, null)],
    now: [written(5, null)],
  },
  {
    what: 'HTTP/1.0 written and no Connection',
    text: inLocation('proxy_http_version 1.0;', UPGRADE, PASS),
    old: [written(5), lacks(6, 'connection')],
    now: [written(5), lacks(6, 'connection')],
  },
  {
    what: 'HTTP/1.0 in the server, for two locations',
    text: inHttp('server {', 'proxy_http_version 1.0;', UPGRADE, CONNECTION, `location / { ${PASS} }`, `location /a { ${PASS} }`, '}'),
    old: [written(4)],
    now: [written(4)],
  },
  { what: 'HTTP/2 written', text: inLocation('proxy_http_version 2;', UPGRADE, PASS), old: [], now: [] },
  {
    what: 'names in another case and quotes',
    text: inLocation('proxy_set_header "UPGRADE" "$http_upgrade";', "proxy_set_header 'connection' 'Upgrade';", PASS),
    old: [lacks(5, 'version')],
    now: [],
  },
  {
    what: 'a map for Connection',
    text: inHttp(MAP, 'server {', 'location / {', UPGRADE, 'proxy_set_header Connection $connection_upgrade;', PASS, '}', '}'),
    old: [lacks(6, 'version')],
    now: [],
  },
  ...['close', '""', 'keep-alive', 'Close'].map((value) => ({
    what: `Connection ${value}`,
    text: inLocation(UPGRADE, `proxy_set_header Connection ${value};`, PASS),
    old: [],
    now: [],
  })),
  { what: 'an empty Upgrade', text: inLocation('proxy_set_header Upgrade "";', PASS), old: [], now: [] },
  { what: 'no Upgrade', text: inLocation('proxy_set_header Host a;', PASS), old: [], now: [] },
  { what: 'no proxy_pass', text: inLocation(UPGRADE), old: [], now: [] },
  { what: 'grpc_pass', text: inLocation(UPGRADE, 'grpc_pass 127.0.0.1:81;'), old: [], now: [] },
  { what: 'fastcgi_pass', text: inLocation(UPGRADE, 'fastcgi_pass 127.0.0.1:81;'), old: [], now: [] },
  {
    what: 'a URL that is a variable',
    text: inLocation('set $u http://127.0.0.1:81;', UPGRADE, 'proxy_pass $u;'),
    old: [lacks(6, 'both')],
    now: [lacks(6, 'connection')],
  },
  {
    what: 'https',
    text: inLocation(UPGRADE, 'proxy_pass https://127.0.0.1;'),
    old: [lacks(5, 'both')],
    now: [lacks(5, 'connection')],
  },
  {
    what: 'proxy_pass inside if',
    text: inLocation(UPGRADE, 'if ($arg_a) {', PASS, '}'),
    old: [lacks(5, 'both')],
    now: [lacks(5, 'connection')],
  },
  {
    what: 'headers of the server, for two locations',
    text: inHttp('server {', UPGRADE, `location / { ${PASS} }`, `location /a { ${PASS} }`, '}'),
    old: [lacks(4, 'both')],
    now: [lacks(4, 'connection')],
  },
  {
    what: 'headers of http',
    text: inHttp(UPGRADE, CONNECTION, 'server {', `location / { ${PASS} }`, '}'),
    old: [lacks(3, 'version')],
    now: [],
  },
  {
    what: 'the version in the server',
    text: inHttp('server {', HTTP11, 'location / {', UPGRADE, CONNECTION, PASS, '}', '}'),
    old: [],
    now: [],
  },
  {
    what: 'the version in only one of two locations',
    text: inHttp('server {', UPGRADE, CONNECTION, `location / { ${HTTP11} ${PASS} }`, `location /a { ${PASS} }`, '}'),
    old: [lacks(4, 'version')],
    now: [],
  },
  {
    what: 'a location with headers of its own, which loses Upgrade',
    text: inHttp('server {', UPGRADE, 'location / {', 'proxy_set_header Host a;', PASS, '}', '}'),
    old: [],
    now: [],
  },
  {
    what: 'a location that loses the Connection of the server',
    text: inHttp('server {', CONNECTION, HTTP11, 'location / {', UPGRADE, PASS, '}', '}'),
    old: [lacks(7, 'connection')],
    now: [lacks(7, 'connection')],
  },
]

describe.each(['1.18', '1.24', '1.30'])('WebSocket through proxy_pass, on nginx %s', (nginx) => {
  const isOld = nginx !== '1.30'

  it.each(cases)('$what', ({ text, old, now }) => {
    const found = all(isOld ? old : now)
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.websockets ?? []).toEqual(found)
      expect(checkView(answer)).toMatchObject({ state: 'accepted', websockets: found })
    }
  })

  it.each([
    ['http', inHttp('include a/*.conf;', 'server {', 'location / {', UPGRADE, PASS, '}', '}')],
    ['the server', inHttp('server {', 'include a.conf;', 'location / {', UPGRADE, PASS, '}', '}')],
    ['the location', inLocation('include "a.conf";', HTTP11, UPGRADE, PASS)],
    ['the location, for proxy_params', inLocation('include /etc/nginx/proxy_params;', UPGRADE, PASS)],
    ['the location, below the headers', inHttp('server {', UPGRADE, 'location / {', 'include a.conf;', PASS, '}', '}')],
  ])('is not reported when an include in %s was not given', (_, text) => {
    expect(answerOf(text, nginx)).not.toHaveProperty('websockets')
  })

  it.each([
    ['in another server', inHttp('server { listen 82; include a.conf; }', 'server {', 'location / {', HTTP11, UPGRADE, PASS, '}', '}')],
    ['outside what is in effect', inHttp('include a.conf;', 'server {', 'location / {', HTTP11, UPGRADE, PASS, '}', '}')],
    ['of mime.types', inHttp('include mime.types;', 'server {', 'location / {', HTTP11, UPGRADE, PASS, '}', '}')],
    ['of fastcgi_params', inHttp('server {', 'include fastcgi_params;', 'location / {', HTTP11, UPGRADE, PASS, '}', '}')],
  ])('is reported next to an include not given: %s', (_, text) => {
    expect(answerOf(text, nginx).websockets).toEqual(all([lacks(7, 'connection')]))
  })

  it('is reported once in a file that two servers include', () => {
    const files = {
      [main]: inHttp('server { listen 81; include a.conf; }', 'server { listen 82; include a.conf; }'),
      'a.conf': `location / {\n${UPGRADE}\n${PASS}\n}\n`,
    }
    expect(answerOf(files, nginx).websockets).toEqual(all([lacks(2, isOld ? 'both' : 'connection', 'a.conf')]))
  })

  it('takes the headers of an included file', () => {
    const files = { [main]: inLocation('include a.conf;', PASS), 'a.conf': `proxy_http_version 1.0;\n${UPGRADE}\n${CONNECTION}\n` }
    expect(answerOf(files, nginx).websockets).toEqual(all([written(1, HTTP11, 'a.conf')]))
  })

  it('is reported next to an unrelated error', () => {
    const answer = answerOf(inLocation('gzip maybe;', HTTP11, UPGRADE, PASS), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.websockets).toEqual(all([lacks(7, 'connection')]))
  })

  it('is not reported when the text does not parse', () => {
    expect(answerOf(`events {}\nhttp {\nserver {\nlocation / {\n${UPGRADE}\n${PASS}\n}`, nginx)).not.toHaveProperty('websockets')
  })
})

it.each([
  ['1.28', 'both'],
  ['1.29', 'connection'],
  ['1.31', 'connection'],
] as const)('knows the default of nginx %s', (nginx, cause) => {
  expect(answerOf(inLocation(UPGRADE, PASS), nginx).websockets).toEqual(all([lacks(5, cause)]))
})
