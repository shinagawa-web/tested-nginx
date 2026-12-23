import { directives, type Files, parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it, vi } from 'vitest'
import { checked } from '../src/checked'
import { check, checkByEngine } from '../src/engine-node'
import type { Explanation } from '../src/explain'

const main = 'nginx.conf'
const events = 'events {}\n'
const inHttp = (body: string) => `${events}http {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })

type Of<K extends Explanation['kind']> = Omit<Extract<Explanation, { kind: K }>, 'kind'>
type Case<K extends Explanation['kind']> = { what: string; given: string | Files; line: number; explanation: Of<K> }

const notAllowed = (name: string) => `"${name}" directive is not allowed here`
const duplicate = (name: string) => `"${name}" directive is duplicate`
const values = (name: string) => `invalid number of arguments in "${name}" directive`
const endOfFile = 'unexpected end of file, expecting "}"'

const place = (
  directive: string,
  inside: [name: string, line: number, file?: string] | null,
  places: string[],
  more: { outsideToo?: true; web?: string[] } = {},
): Of<'wrong-place'> => ({
  directive,
  inside: inside && { name: inside[0], line: inside[1], file: inside[2] ?? null },
  outsideToo: more.outsideToo ?? false,
  places: places.map((p) => p.split(' ')),
  web: more.web ?? null,
})
const twice = (directive: string, earlier: number, line: number, more: Partial<Of<'duplicate'>> = {}): Of<'duplicate'> => ({
  directive,
  isBlock: false,
  inBlock: true,
  line,
  file: main,
  earlier: { line: earlier, file: null },
  ...more,
})
const count = (directive: string, min: number, max: number | null, given: number, quote = true): Of<'value-count'> => ({
  directive,
  min,
  max,
  count: given,
  quote,
})

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  const proxied = ['location', 'location if', 'limit_except']
  it.each<Case<'wrong-place'>>([
    {
      what: 'server outside every block',
      given: `${events}http {}\nserver {\n}\n`,
      line: 3,
      explanation: place('server', null, ['http', 'stream', 'mail'], { web: ['http'] }),
    },
    {
      what: 'a server with an address, which only an upstream takes',
      given: `${events}http {}\nserver 127.0.0.1;\n`,
      line: 3,
      explanation: place('server', null, ['upstream'], { web: ['http', 'upstream'] }),
    },
    {
      what: 'listen outside every block',
      given: `${events}http {}\nlisten 80;\n`,
      line: 3,
      explanation: place('listen', null, ['server'], { web: ['http', 'server'] }),
    },
    {
      what: 'proxy_pass outside every block',
      given: `${events}http {}\nproxy_pass http://127.0.0.1;\n`,
      line: 3,
      explanation: place('proxy_pass', null, [...proxied, 'stream server'], { web: ['http', 'location'] }),
    },
    {
      what: 'location outside every block',
      given: `${events}http {}\nlocation / {\n}\n`,
      line: 3,
      explanation: place('location', null, ['server', 'location']),
    },
    {
      what: 'a directive of stream only, outside every block',
      given: `${events}http {}\nssl_preread on;\n`,
      line: 3,
      explanation: place('ssl_preread', null, ['stream', 'stream server']),
    },
    {
      what: 'server in events',
      given: 'events {\nserver {\n}\n}\nhttp {}\n',
      line: 2,
      explanation: place('server', ['events', 1], ['http', 'stream', 'mail'], { web: ['http'] }),
    },
    {
      what: 'proxy_pass in a server of http',
      given: inServer('proxy_pass http://127.0.0.1;'),
      line: 4,
      explanation: place('proxy_pass', ['server', 3], proxied),
    },
    {
      what: 'proxy_pass in stream',
      given: `${events}stream {\nproxy_pass 127.0.0.1:1;\n}\n`,
      line: 3,
      explanation: place('proxy_pass', ['stream', 2], ['server']),
    },
    {
      what: 'proxy_pass in an if of a server',
      given: inServer('if ($uri) {\nproxy_pass http://127.0.0.1;\n}'),
      line: 5,
      explanation: place('proxy_pass', ['if', 4], proxied),
    },
    {
      what: 'root in an upstream',
      given: inHttp('upstream u {\nroot /a;\n}'),
      line: 4,
      explanation: place('root', ['upstream', 3], ['http', 'server', 'location', 'location if']),
    },
    { what: 'user in http', given: inHttp('user a;'), line: 3, explanation: place('user', ['http', 2], [], { outsideToo: true }) },
    {
      what: 'error_log in an upstream',
      given: inHttp('upstream u {\nerror_log /a;\n}'),
      line: 4,
      explanation: place('error_log', ['upstream', 3], ['http', 'server', 'location'], { outsideToo: true }),
    },
    {
      what: 'user after a Lua block, with CRLF',
      given: inServer('content_by_lua_block {\nx = "}"\n}\r\nuser a;\r'),
      line: 7,
      explanation: place('user', ['server', 3], [], { outsideToo: true }),
    },
    {
      what: 'the first wrong one of two on a line',
      given: `${events}http {\ngzip on; }\ngzip on; http {}\n`,
      line: 4,
      explanation: place('gzip', null, ['http', 'server', 'location', 'location if']),
    },
  ])('explains a wrong place: $what', ({ given, line, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ file: main, line, message: notAllowed(explanation.directive) })
    expect(answer.explanation).toEqual({ kind: 'wrong-place', ...explanation })
  })

  it.each<Case<'duplicate'>>([
    { what: 'gzip', given: inHttp('gzip on;\ngzip off;'), line: 4, explanation: twice('gzip', 3, 4) },
    {
      what: 'over several lines, by the line it starts on',
      given: inHttp('gzip on;\ngzip\n  off;'),
      line: 5,
      explanation: twice('gzip', 3, 4),
    },
    {
      what: 'not by one in another block',
      given: inHttp('gzip on;\nserver {\ngzip on;\nroot /a;\ngzip off;\n}'),
      line: 7,
      explanation: twice('gzip', 5, 7),
    },
    { what: 'pid', given: `${events}http {}\npid /a;\npid /b;\n`, line: 4, explanation: twice('pid', 3, 4, { inBlock: false }) },
    {
      what: 'http',
      given: `${events}http {\n}\nhttp {\n}\n`,
      line: 4,
      explanation: twice('http', 2, 4, { inBlock: false, isBlock: true }),
    },
    {
      what: 'after a Lua block, with CRLF',
      given: inHttp('init_by_lua_block {\nx = "}"\n}\r\ngzip on;\r\ngzip on;\r'),
      line: 7,
      explanation: twice('gzip', 6, 7),
    },
  ])('explains a duplicate: $what', ({ given, line, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ file: main, line, message: duplicate(explanation.directive) })
    expect(answer.explanation).toEqual({ kind: 'duplicate', ...explanation })
  })

  const http = { text: 'http {', line: 2 }
  const server = { text: 'server {', line: 3 }
  it.each<Case<'missing-brace'>>([
    {
      what: 'one, with a block after it',
      given: `${events}http {\nserver {\n}\n`,
      line: 5,
      explanation: { open: [http], closedAfter: true },
    },
    { what: 'one, with none', given: `${events}http {\ngzip on;\n`, line: 4, explanation: { open: [http], closedAfter: false } },
    {
      what: 'two',
      given: `${events}http {\nserver {\nlisten 80;\n`,
      line: 5,
      explanation: { open: [http, server], closedAfter: false },
    },
    {
      what: 'three, one with a brace in quotes',
      given: `${events}http {\nserver {\nlocation / {\n}\nlocation ~  "a{2}" # {\n{\n`,
      line: 8,
      explanation: { open: [http, server, { text: 'location ~ "a{2}" {', line: 6 }], closedAfter: true },
    },
    {
      what: 'after a Lua block, with CRLF',
      given: `${events}http {\r\ninit_by_lua_block {\r\nx = "}}"\r\n}\r\ngzip on;\r\n`,
      line: 7,
      explanation: { open: [http], closedAfter: true },
    },
  ])('explains a missing "}": $what', ({ given, line, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ file: main, line, message: endOfFile })
    expect(answer.explanation).toEqual({ kind: 'missing-brace', ...explanation })
  })

  const location = { text: 'location / {', line: 4 }
  it.each<Case<'unclosed-block'>>([
    {
      what: 'a server before a server',
      given: `${events}http {\nserver {\nlisten 80;\nserver {\nlisten 81;\n}\n}\n`,
      line: 5,
      explanation: { directive: 'server', line: 5, blocks: [server], closedAfter: false },
    },
    {
      what: 'events before http',
      given: 'events {\nhttp {\nserver {\n}\n}\n',
      line: 2,
      explanation: { directive: 'http', line: 2, blocks: [{ text: 'events {', line: 1 }], closedAfter: false },
    },
    {
      what: 'a server before an upstream',
      given: `${events}http {\nserver {\nlisten 80;\nupstream u {\nserver 127.0.0.1;\n}\n}\n`,
      line: 5,
      explanation: { directive: 'upstream', line: 5, blocks: [server], closedAfter: false },
    },
    {
      what: 'a location and its server before a server',
      given: `${events}http {\nserver {\nlocation / {\nroot /a;\nserver {\nlisten 81;\n}\n}\n`,
      line: 6,
      explanation: { directive: 'server', line: 6, blocks: [server, location], closedAfter: false },
    },
    {
      what: 'a location, closed by the "}" of its server',
      given: `${events}http {\nserver {\nlocation / {\nroot /a;\n}\nserver {\nlisten 81;\n}\n}\n`,
      line: 7,
      explanation: { directive: 'server', line: 7, blocks: [server], closedAfter: true },
    },
    {
      what: 'a server, with http not closed at the end either',
      given: `${events}http {\nserver {\nlisten 80;\nserver {\nlisten 81;\n}\n`,
      line: 5,
      explanation: { directive: 'server', line: 5, blocks: [server], closedAfter: false },
    },
    {
      what: 'a server before a server with another error',
      given: `${events}http {\nserver {\nlisten 80;\nserver {\nroot /a /b;\n}\n}\n`,
      line: 5,
      explanation: { directive: 'server', line: 5, blocks: [server], closedAfter: false },
    },
  ])('explains a block not closed: $what', ({ given, line, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ file: main, line, message: notAllowed(explanation.directive) })
    expect(answer.explanation).toEqual({ kind: 'unclosed-block', ...explanation })
  })

  it.each<Case<'value-count'>>([
    { what: 'two for one', given: inHttp('root /a /b;'), line: 3, explanation: count('root', 1, 1, 2) },
    { what: 'two for on or off', given: inHttp('gzip on off;'), line: 3, explanation: count('gzip', 1, 1, 2, false) },
    { what: 'more than a range', given: inHttp('expires 1 2 3;'), line: 3, explanation: count('expires', 1, 2, 3) },
    { what: 'one for none', given: inHttp('upstream u {\nip_hash 1;\n}'), line: 4, explanation: count('ip_hash', 0, 0, 1) },
    { what: 'none for one', given: inHttp('root;'), line: 3, explanation: count('root', 1, 1, 0) },
    { what: 'less than a range', given: inServer('rewrite a;'), line: 4, explanation: count('rewrite', 2, 3, 1) },
    { what: 'none for one or more', given: inHttp('index;'), line: 3, explanation: count('index', 1, null, 0) },
    { what: 'one for two or more', given: inHttp('error_page 404;'), line: 3, explanation: count('error_page', 2, null, 1) },
    { what: 'a quoted value is one', given: inHttp('root "a b" \'c d\';'), line: 3, explanation: count('root', 1, 1, 2) },
    {
      what: 'after a Lua block, with CRLF',
      given: inHttp('init_by_lua_block {\nx = "}"\n}\r\nroot /a /b;\r'),
      line: 6,
      explanation: count('root', 1, 1, 2),
    },
  ])('explains a number of values: $what', ({ given, line, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ file: main, line, message: values(explanation.directive) })
    expect(answer.explanation).toEqual({ kind: 'value-count', ...explanation })
  })

  const uriPart =
    '"proxy_pass" cannot have URI part in location given by regular expression, or inside named location, or inside "if" statement, or inside "limit_except" block'
  const pathIn = (
    where: Of<'proxy-pass-uri'>['where'],
    line: number,
    uri: string,
    rewrite: string | null,
    more: Partial<Of<'proxy-pass-uri'>> = {},
  ): Of<'proxy-pass-uri'> => ({
    where,
    line,
    uri,
    fixed: 'proxy_pass http://127.0.0.1:81;',
    rewritten: false,
    rewrite,
    example: false,
    ...more,
  })
  const pass = (uri: string) => `proxy_pass http://127.0.0.1:81${uri};`
  const all = 'rewrite ^ /v1/one.xml break;'
  const prefix = 'rewrite ^/api/(.*)$ /v1/$1 break;'
  const example = { example: true }
  const rewritten = { rewritten: true }
  it.each<Case<'proxy-pass-uri'>>([
    {
      what: 'a regex location',
      given: inServer(`location ~ ^/a {\n${pass('/v1/one.xml')}\n}`),
      line: 5,
      explanation: pathIn('regex', 5, '/v1/one.xml', all),
    },
    {
      what: 'a regex location without a space',
      given: inServer(`location ~^/a {\n${pass('/v1/one.xml')}\n}`),
      line: 5,
      explanation: pathIn('regex', 5, '/v1/one.xml', all),
    },
    {
      what: 'a regex location of any case, with a path that ends in "/"',
      given: inServer(`location ~* ^/a {\n${pass('/v1/')}\n}`),
      line: 5,
      explanation: pathIn('regex', 5, '/v1/', prefix, example),
    },
    {
      what: 'a named location, with only "/"',
      given: inServer(`location @x {\n${pass('/')}\n}`),
      line: 5,
      explanation: pathIn('named', 5, '/', 'rewrite ^/api/(.*)$ /$1 break;', example),
    },
    {
      what: 'an if',
      given: inServer(`location / {\nif ($uri) {\n${pass('/v1/one.xml')}\n}\n}`),
      line: 6,
      explanation: pathIn('if', 6, '/v1/one.xml', all),
    },
    {
      what: 'an if in a regex location with the same text as the path',
      given: inServer(`location ~ /v1/ {\nif ($uri) {\n${pass('/v1/')}\n}\n}`),
      line: 6,
      explanation: pathIn('if', 6, '/v1/', prefix, example),
    },
    ...['/v1', '^~ /v1', '= /v1', '=/v1'].map((path) => ({
      what: `an if in location ${path} with the same path`,
      given: inServer(`location ${path} {\nif ($uri) {\n${pass('/v1')}\n}\n}`),
      line: 6,
      explanation: pathIn('if', 6, '/v1', null),
    })),
    {
      what: 'a limit_except',
      given: inServer(`location / {\nlimit_except GET {\n${pass('/v1/')}\n}\n}`),
      line: 6,
      explanation: pathIn('limit_except', 6, '/v1/', null),
    },
    {
      what: 'a block with a rewrite',
      given: inServer(`location ~ a {\nrewrite ^ /b break;\n${pass('/v1/')}\n}`),
      line: 6,
      explanation: pathIn('regex', 6, '/v1/', null, rewritten),
    },
    {
      what: 'an if with a rewrite in the location around it',
      given: inServer(`location / {\nif ($uri) {\n${pass('/v1/')}\n}\nrewrite ^ /b break;\n}`),
      line: 6,
      explanation: pathIn('if', 6, '/v1/', null, rewritten),
    },
    {
      what: 'a block with a rewrite that has no break',
      given: inServer(`location ~ a {\nrewrite ^/b /c last;\n${pass('/v1/')}\n}`),
      line: 6,
      explanation: pathIn('regex', 6, '/v1/', prefix, example),
    },
    ...['/a%20b/', '/a b', "/a'b", '/a;b', '/a{b}'].map((uri) => ({
      what: `a path that a rewrite cannot take as it is, ${uri}`,
      given: inServer(`location ~ a {\nproxy_pass "http://127.0.0.1:81${uri}";\n}`),
      line: 5,
      explanation: pathIn('regex', 5, uri, null),
    })),
    {
      what: 'a path with a query that ends in "/"',
      given: inServer(`location ~ a {\n${pass('/a?b=/')}\n}`),
      line: 5,
      explanation: pathIn('regex', 5, '/a?b=/', 'rewrite ^ /a?b=/ break;'),
    },
    {
      what: 'a unix socket',
      given: inServer('location ~ a {\nproxy_pass http://unix:/tmp/s:/v1/;\n}'),
      line: 5,
      explanation: pathIn('regex', 5, '/v1/', prefix, { example: true, fixed: 'proxy_pass http://unix:/tmp/s;' }),
    },
    {
      what: 'the one that fails of two on a line',
      given: inServer(`location /b { ${pass('/b')} } location ~ a { ${pass('/v1/')} }`),
      line: 4,
      explanation: pathIn('regex', 4, '/v1/', prefix, example),
    },
    {
      what: 'over two lines, by the line it starts on',
      given: inServer('location ~ a {\nproxy_pass\n  http://127.0.0.1:81/v1/;\n}'),
      line: 6,
      explanation: pathIn('regex', 5, '/v1/', prefix, example),
    },
  ])('explains a path in proxy_pass: $what', ({ given, line, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ file: main, line, message: uriPart })
    expect(answer.explanation).toEqual({ kind: 'proxy-pass-uri', ...explanation })
  })

  it.each([
    { what: 'a regex location', around: (body: string) => `location ~ ^/a {\n${body}\n}`, uri: '/v1/one.xml' },
    { what: 'a named location', around: (body: string) => `location @x {\n${body}\n}`, uri: '/' },
    { what: 'an if', around: (body: string) => `location / {\nif ($uri) {\n${body}\n}\n}`, uri: '/v1/' },
    { what: 'a limit_except', around: (body: string) => `location / {\nlimit_except GET {\n${body}\n}\n}`, uri: '/v1/' },
  ])('gives a fix that nginx accepts, in $what', ({ around, uri }) => {
    const { explanation } = answerOf(inServer(around(pass(uri))), nginx)
    if (explanation?.kind !== 'proxy-pass-uri') throw new Error('not explained')
    expect(answerOf(inServer(around(explanation.fixed)), nginx).error).toBeNull()
    expect(answerOf(inServer(around(`${explanation.rewrite ?? ''}\n${explanation.fixed}`)), nginx).error).toBeNull()
  })

  it('explains a missing ";" before a path in proxy_pass', () => {
    const { explanation } = answerOf(inServer(`location ~ a {\nroot /a\nproxy_buffering off;\n${pass('/v1/')}\n}`), nginx)
    expect(explanation?.kind).toBe('missing-semicolon')
  })

  it.each([
    { what: 'a query without a path', given: inServer('location ~ a {\nproxy_pass http://127.0.0.1?a=/b;\n}') },
    {
      what: 'a query without a path, before a path on the same line',
      given: inServer(`location ~ a { proxy_pass http://127.0.0.1?a=b; } location ~ b { ${pass('/v1/')} }`),
    },
    { what: 'a unix socket with nothing after the ":"', given: inServer('location ~ a {\nproxy_pass http://unix:/tmp/s:;\n}') },
    { what: 'a unix socket with a space', given: inServer('location ~ a {\nproxy_pass "http://unix:/tmp/a b:/v1/";\n}') },
  ])('explains no path in proxy_pass: $what', ({ given }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error?.message).toBe(uriPart)
    expect(answer).not.toHaveProperty('explanation')
  })

  it.each([
    { what: 'only a server', given: 'server {\nlisten 80;\n}\n', message: notAllowed('server') },
    { what: 'only a location', given: 'location / {\n}\n', message: notAllowed('location') },
    { what: 'only a location with a path in proxy_pass', given: `location ~ a {\n${pass('/v1/')}\n}\n`, message: notAllowed('location') },
    { what: 'only a server, not closed', given: 'server {\nlisten 80;\n', message: notAllowed('server') },
    { what: 'one "}" too many before it', given: `${events}http {\nserver {\n}\n}\nlocation / {\n}\n}\n`, message: notAllowed('location') },
    { what: 'two of the same on the line', given: `${events}http {\nserver { server {\n}\n}\n`, message: notAllowed('server') },
    { what: 'only servers, one not closed', given: 'server {\nlisten 80;\nserver {\nlisten 81;\n}\n', message: notAllowed('server') },
    {
      what: 'a directive of http in stream',
      given: `${events}stream {\nserver {\nproxy_set_header A b;\n}\n}\n`,
      message: notAllowed('proxy_set_header'),
    },
    { what: 'a block of a directive that is none', given: `${events}http {}\ngzip {\n}\n`, message: notAllowed('gzip') },
    { what: 'a duplicate on the same line', given: inHttp('gzip on; gzip off;'), message: duplicate('gzip') },
    {
      what: 'a zone given twice to limit_req, which can be there many times',
      given: inHttp('limit_req_zone $uri zone=a:1m rate=1r/s;\nlimit_req zone=a;\nlimit_req zone=a;'),
      message: duplicate('limit_req'),
    },
    { what: 'off twice on one line', given: inHttp('mirror off; mirror off;'), message: duplicate('mirror') },
    { what: 'values over two lines', given: inHttp('root /a\nb;'), message: values('root') },
    { what: 'a directive among the values', given: inHttp('root /a index b;'), message: values('root') },
  ])('explains nothing: $what', ({ given, message }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error?.message).toBe(message)
    expect(answer).not.toHaveProperty('explanation')
  })

  it.each([
    { what: 'off after a value', body: 'mirror /a;\nmirror off;', earlier: 3, line: 4 },
    { what: 'a value after off', body: 'mirror off;\nmirror /a;', earlier: 3, line: 4 },
    { what: 'off after two values', body: 'mirror /a;\nmirror /b;\nmirror off;', earlier: 4, line: 5 },
  ])('explains off beside another of a directive that can be there many times: $what', ({ body, earlier, line }) => {
    const answer = answerOf(inHttp(body), nginx)
    expect(answer.error).toEqual({ file: main, line, message: duplicate('mirror') })
    expect(answer.explanation).toEqual({ kind: 'duplicate', ...twice('mirror', earlier, line, { off: true }) })
  })

  it('names the file of the other place when it is not the file of the error', () => {
    const include = inHttp('gzip on;\ninclude a.conf;')
    const inFile = (text: string, given = include) => answerOf({ [main]: given, 'a.conf': text }, nginx).explanation
    expect(inFile('\ngzip off;')).toEqual({
      kind: 'duplicate',
      ...twice('gzip', 3, 2, { file: 'a.conf', earlier: { line: 3, file: main } }),
    })
    expect(inFile('\ngzip off;', inHttp('include a.conf;\ngzip on;'))).toEqual({
      kind: 'duplicate',
      ...twice('gzip', 2, 4, { earlier: { line: 2, file: 'a.conf' } }),
    })
    expect(inFile('user a;')).toEqual({ kind: 'wrong-place', ...place('user', ['http', 2, main], [], { outsideToo: true }) })
    expect(inFile('server {\nuser a;\n}')).toEqual({ kind: 'wrong-place', ...place('user', ['server', 1], [], { outsideToo: true }) })
    expect(inFile('\nserver {\nlisten 80;\n')).toEqual({
      kind: 'missing-brace',
      open: [{ text: 'server {', line: 2 }],
      closedAfter: false,
    })
    expect(inFile('\nroot /a /b;')).toEqual({ kind: 'value-count', ...count('root', 1, 1, 2) })
    expect(inFile('gzip off;', inHttp('include a.conf;\ninclude a.conf;'))).toBeUndefined()
    expect(inFile(`\n${pass('/v1/')}`, inServer('location /b {\ninclude a.conf;\n}\nlocation @x {\ninclude a.conf;\n}'))).toEqual({
      kind: 'proxy-pass-uri',
      ...pathIn('named', 2, '/v1/', prefix, example),
    })
  })

  it('takes the place that fails when a file is included in two', () => {
    const files = {
      [main]: inHttp('server {\nlocation / {\ninclude a.conf;\n}\ninclude a.conf;\n}'),
      'a.conf': 'proxy_pass http://127.0.0.1;\n',
    }
    expect(answerOf(files, nginx).explanation).toEqual({ kind: 'wrong-place', ...place('proxy_pass', ['server', 3, main], proxied) })
  })

  it('reads bytes', () => {
    const bytes = (text: string) => ({ [main]: [...new TextEncoder().encode(text)] })
    expect(answerOf(bytes(inServer(`location ~ あ {\n${pass('/い')}\n}`)), nginx).explanation).toEqual({
      kind: 'proxy-pass-uri',
      ...pathIn('regex', 5, '/い', 'rewrite ^ /い break;'),
    })
    expect(answerOf(bytes(inHttp('# あ\nroot "あ" /b;')), nginx).explanation).toEqual({
      kind: 'value-count',
      ...count('root', 1, 1, 2),
    })
    expect(answerOf(bytes(`${events}http {\nserver {\nlocation /あ {\n`), nginx).explanation).toEqual({
      kind: 'missing-brace',
      open: [http, server, { text: 'location /あ {', line: 4 }],
      closedAfter: false,
    })
    expect(answerOf(bytes(`${events}http {\nserver {\nlocation /あ {\nserver {\n}\n}\n`), nginx).explanation).toEqual({
      kind: 'unclosed-block',
      directive: 'server',
      line: 5,
      blocks: [server, { text: 'location /あ {', line: 4 }],
      closedAfter: false,
    })
  })
})

it('takes the places and the numbers of the chosen version', () => {
  const resolver = inHttp('upstream u {\nresolver 127.0.0.1;\n}')
  expect(answerOf(resolver, '1.18').explanation).toEqual({
    kind: 'wrong-place',
    ...place('resolver', ['upstream', 3], ['http', 'server', 'location']),
  })
  expect(answerOf(resolver, '1.30').error?.message).not.toBe(notAllowed('resolver'))
  const keepalive = inHttp('upstream u {\nserver 127.0.0.1;\nkeepalive 1 local;\n}')
  expect(answerOf(keepalive, '1.18').explanation).toEqual({ kind: 'value-count', ...count('keepalive', 1, 1, 2) })
  expect(answerOf(keepalive, '1.30').error).toBeNull()
})

it.each([
  { what: 'a wrong place', text: inHttp('user a;'), checks: 1 },
  { what: 'a duplicate', text: inHttp('gzip on;\ngzip on;'), checks: 1 },
  { what: 'a missing "}", with what stands before it', text: `${events}http {\ngzip on;\n`, checks: 2 },
  { what: 'a number of values', text: inHttp('root /a /b;'), checks: 1 },
  { what: 'a path in proxy_pass', text: inServer('location ~ a {\nproxy_pass http://127.0.0.1/b;\n}'), checks: 1 },
])('takes no check more than it needs: $what', ({ text, checks }) => {
  const spy = vi.fn<typeof check>(check)
  const answer = checked({ check: spy, parse, directives }, { [main]: text }, main, '1.30')
  expect(answer.explanation).toBeDefined()
  expect(spy).toHaveBeenCalledTimes(checks)
})

describe('proxy_redirect off beside another proxy_redirect', () => {
  const redirects = (...values: string[]) =>
    inServer(`location / {\nproxy_pass http://127.0.0.1;\n${values.map((value) => `proxy_redirect ${value};`).join('\n')}\n}`)

  it.each([
    { what: 'off twice', values: ['off', 'off'] },
    { what: 'off first', values: ['off', 'http://a/ /'] },
    { what: 'off last', values: ['http://a/ /', 'off'] },
  ])('is explained at 1.30, and accepted at 1.18: $what', ({ values }) => {
    const { error, explanation } = answerOf(redirects(...values))
    expect(error).toEqual({ file: main, line: 7, message: duplicate('proxy_redirect') })
    expect(explanation).toEqual({ kind: 'duplicate', ...twice('proxy_redirect', 6, 7, { off: true }) })
    expect(answerOf(redirects(...values), '1.18').error).toBeNull()
  })

  it.each(['1.18', '1.30'])('is not there for two values at %s', (nginx) => {
    const { error, explanation } = answerOf(redirects('http://a/ /', 'http://b/ /'), nginx)
    expect([error, explanation]).toEqual([null, undefined])
  })
})
