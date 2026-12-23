import { directives, type Files, parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it, vi } from 'vitest'
import { checkView } from '../src/check-view'
import { checked } from '../src/checked'
import { check, checkByEngine } from '../src/engine-node'
import type { ResolverExplanation } from '../src/explain-resolver'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inLocation = (body: string, before = '') => inHttp(`${before}\nserver {\nlocation ~ ^/(.*)$ {\n${body}\n}\n}`)
const pass = (url: string, before = '') => inLocation(`proxy_pass ${url};`, before)

const local = (fixed: string | null, more: Partial<ResolverExplanation> = {}): ResolverExplanation => ({
  kind: 'no-resolver',
  cause: 'local',
  file: main,
  line: 6,
  host: 'localhost',
  fixed,
  add: null,
  ...more,
})
const port = (fixed: string | null, more: Partial<ResolverExplanation> = {}) => local(fixed, { cause: 'port', host: 'app', ...more })
const name = (fixed: string | null, add: string | null, more: Partial<ResolverExplanation> = {}) =>
  local(fixed, { cause: 'name', host: 'app', add, ...more })
const APP = 'upstream app { server 127.0.0.1:81; }'

describe.each(['1.18', '1.30'])('a proxy_pass with a variable and no resolver, on nginx %s', (nginx) => {
  it.each<{ what: string; text: string; found: ResolverExplanation[] }>([
    { what: 'localhost', text: pass('http://localhost:81$request_uri'), found: [local('proxy_pass http://127.0.0.1:81$request_uri;')] },
    { what: 'a capture', text: pass('http://localhost:81/$1'), found: [local('proxy_pass http://127.0.0.1:81/$1;')] },
    { what: 'arguments', text: pass('http://localhost:81/$is_args$args'), found: [local('proxy_pass http://127.0.0.1:81/$is_args$args;')] },
    { what: 'the port', text: pass('http://localhost:$server_port'), found: [local('proxy_pass http://127.0.0.1:$server_port;')] },
    { what: 'https', text: pass('https://localhost$request_uri'), found: [local('proxy_pass https://127.0.0.1$request_uri;')] },
    {
      what: 'quotes and upper case',
      text: pass('"HTTP://LocalHost:81${request_uri}"'),
      found: [local('proxy_pass "HTTP://127.0.0.1:81${request_uri}";', { host: 'LocalHost' })],
    },
    { what: 'an upstream with a port', text: pass('http://app:81$request_uri', APP), found: [port('proxy_pass http://app$request_uri;')] },
    { what: 'an upstream with a variable port', text: pass('http://app:$server_port', APP), found: [port('proxy_pass http://app;')] },
    {
      what: 'an upstream with a variable port and a path that would be read in another way',
      text: inHttp(`${APP}\nserver {\nlocation /a/ {\nproxy_pass http://app:$server_port/b;\n}\n}`),
      found: [port(null)],
    },
    {
      what: 'an upstream in upper case',
      text: pass('http://APP:81$request_uri', APP),
      found: [port('proxy_pass http://APP$request_uri;', { host: 'APP' })],
    },
    {
      what: 'an upstream named localhost',
      text: pass('http://localhost:81$request_uri', 'upstream localhost { server 127.0.0.1:81; }'),
      found: [port('proxy_pass http://localhost$request_uri;', { host: 'localhost' })],
    },
    {
      what: 'an upstream that another directive names',
      text: pass('http://app:80$request_uri', `${APP} server { listen 82; location / { proxy_pass http://app; } }`),
      found: [port('proxy_pass http://app$request_uri;')],
    },
    {
      what: 'another name',
      text: pass('http://app:81$request_uri'),
      found: [name('proxy_pass http://app$request_uri;', 'upstream app { server app:81; }')],
    },
    { what: 'another name without a port', text: pass('http://app$request_uri'), found: [name(null, 'upstream app { server app:80; }')] },
    { what: 'another name with https', text: pass('https://app/$1'), found: [name(null, 'upstream app { server app:443; }')] },
    { what: 'another name with a variable port', text: pass('http://app:$server_port$request_uri'), found: [name(null, null)] },
    {
      what: 'another name with two ports',
      text: inLocation('proxy_pass http://app:81$request_uri;\n}\nlocation / {\nproxy_pass http://app:82$request_uri;'),
      found: [name(null, null), name(null, null, { line: 9 })],
    },
    {
      what: 'the same host with another port elsewhere',
      text: pass('http://localhost:81$request_uri', 'server { listen 82; location / { proxy_pass http://localhost:82; } }'),
      found: [local('proxy_pass http://127.0.0.1:81$request_uri;')],
    },
    {
      what: 'a resolver only in another server',
      text: pass('http://localhost:81$request_uri', 'server { listen 82; resolver 127.0.0.1; }'),
      found: [local('proxy_pass http://127.0.0.1:81$request_uri;')],
    },
    {
      what: 'inside limit_except',
      text: inLocation('limit_except GET {\nproxy_pass http://localhost:81;\n}\nproxy_pass http://localhost:82$request_uri;'),
      found: [local('proxy_pass http://127.0.0.1:82$request_uri;', { line: 9 })],
    },
    { what: 'a URL on the next line', text: inLocation('proxy_pass\nhttp://localhost:81$request_uri;'), found: [local(null)] },
    {
      what: 'a host that is not ASCII',
      text: pass('http://あ:81$request_uri'),
      found: [name('proxy_pass http://あ$request_uri;', 'upstream あ { server あ:81; }', { host: 'あ' })],
    },
  ])('is reported: $what', ({ text, found }) => {
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.resolvers).toEqual(found)
      expect(checkView(answer)).toMatchObject({ resolvers: found })
    }
  })

  const elsewhere = (body: string) => `server {\nlisten 82;\nlocation / { ${body} }\n}`
  it.each<{ what: string; text: string }>([
    { what: 'the URL has no variable', text: pass('http://localhost:81') },
    { what: 'the host is an IPv4 address', text: pass('http://127.0.0.1:81$request_uri') },
    { what: 'the host is an IPv6 address', text: pass('http://[::1]:81$request_uri') },
    { what: 'it is a socket', text: pass('http://unix:/tmp/a.sock:$request_uri') },
    { what: 'the host is an upstream and there is no port', text: pass('http://App$request_uri', APP) },
    { what: 'the host comes from set', text: inLocation('set $h localhost;\nproxy_pass http://$h:81;') },
    { what: 'the whole URL comes from set', text: inLocation('set $h http://localhost;\nproxy_pass $h;') },
    { what: 'the host ends in a variable', text: pass('http://app$1') },
    { what: 'a resolver is in the location', text: inLocation('resolver 127.0.0.1;\nproxy_pass http://localhost:81$request_uri;') },
    {
      what: 'a resolver is in the server',
      text: inHttp('server {\nlocation / {\nproxy_pass http://localhost:81$request_uri;\n}\nresolver 127.0.0.1;\n}'),
    },
    { what: 'a resolver is in http', text: pass('http://localhost:81$request_uri', 'resolver 127.0.0.1;') },
    {
      what: 'a resolver is in the location around it',
      text: inHttp('server {\nlocation / {\nresolver 127.0.0.1;\nlocation /a {\nproxy_pass http://localhost:81$request_uri;\n}\n}\n}'),
    },
    { what: 'another server has it', text: pass('http://LOCALHOST:81$request_uri', elsewhere('proxy_pass http://localhost:81;')) },
    { what: 'fastcgi_pass has it', text: pass('http://localhost:81$request_uri', elsewhere('fastcgi_pass localhost:81;')) },
    { what: 'port 80 is left out elsewhere', text: pass('http://localhost:80$request_uri', elsewhere('proxy_pass http://localhost/;')) },
    { what: 'port 443 is left out here', text: pass('https://localhost$request_uri', elsewhere('proxy_pass http://localhost:443;')) },
    { what: 'the port is a variable', text: pass('http://localhost:$server_port', elsewhere('proxy_pass http://localhost:81;')) },
  ])('is not reported when $what', ({ text }) => {
    const answer = answerOf(text, nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('resolvers')
    expect(checkView(answer).resolvers).toEqual([])
  })

  const url = 'proxy_pass http://localhost:81$request_uri;'
  it.each([
    ['http', inHttp(`include a/*.conf;\nserver { location / { ${url} } }`)],
    ['the server', inHttp(`server { include a.conf; location / { ${url} } }`)],
    ['the location', inHttp(`server { location / { include "a.conf"; ${url} } }`)],
    ['http, after an error', inHttp(`gzip maybe;\ninclude a/*.conf;\nserver { location / { ${url} } }`)],
  ])('is not reported when an include in %s was not given', (_, text) => {
    expect(answerOf(text, nginx)).not.toHaveProperty('resolvers')
  })

  it.each([
    ['in another server', `server { listen 82; include a.conf; }\nserver { location / {\n${url}\n} }`],
    ['of a file that nginx ships', `include /etc/nginx/mime.types;\nserver { location / {\n${url}\n} }`],
  ])('is reported next to an include not given: %s', (_, body) => {
    expect(answerOf(inHttp(body), nginx).resolvers).toEqual([local('proxy_pass http://127.0.0.1:81$request_uri;', { line: 5 })])
  })

  it('is reported once in a file that two servers include', () => {
    const files = {
      [main]: inHttp('server { listen 81; include a.conf; }\nserver { listen 82; include a.conf; }'),
      'a.conf': 'location / {\nproxy_pass http://app:81$request_uri;\n}\n',
    }
    expect(answerOf(files, nginx).resolvers).toEqual([
      name('proxy_pass http://app$request_uri;', 'upstream app { server app:81; }', { file: 'a.conf', line: 2 }),
    ])
  })

  it.each(['gzip maybe;\n@', '@\ngzip maybe;'])('is reported next to an unrelated error: %j', (body) => {
    const text = inLocation(body.replace('@', 'proxy_pass http://app:81$request_uri;'))
    const answer = answerOf(text, nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(checkView(answer).state).toBe('refused')
    expect(answer.resolvers).toEqual([
      name('proxy_pass http://app$request_uri;', 'upstream app { server app:81; }', { line: body.startsWith('@') ? 6 : 7 }),
    ])
  })

  it('leaves the verdict as it is', () => {
    expect(checkView(answerOf(pass('http://localhost:81$request_uri'), nginx)).state).toBe('accepted')
  })

  it('is not reported when the text does not parse', () => {
    expect(answerOf(inHttp(`server {\nlocation / {\n${url}\n}`), nginx)).not.toHaveProperty('resolvers')
  })

  it('is not reported in stream', () => {
    const text = 'events {}\nstream {\nserver {\nlisten 82;\nproxy_pass localhost:$server_port;\n}\n}\n'
    expect(answerOf(text, nginx)).not.toHaveProperty('resolvers')
  })
})

it('gives no fix past the checks it takes', () => {
  const spy = vi.fn<typeof check>(check)
  const text = inHttp(
    `server {\n${Array.from({ length: 30 }, (_, i) => `location /${i} {\nproxy_pass http://localhost:81$request_uri;\n}`).join('\n')}\n}`,
  )
  const { resolvers = [] } = checked({ check: spy, parse, directives }, { [main]: text }, main, '1.30')
  expect(resolvers.map(({ fixed }) => fixed !== null)).toEqual(Array.from({ length: 30 }, (_, i) => i < 20))
  expect(spy).toHaveBeenCalledTimes(21)
})
