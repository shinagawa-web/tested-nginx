import { directives, type Files, type Message, parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { check, checkByEngine } from '../src/engine-node'
import { checked } from '../src/checked'
import type {
  AdviceExplanation,
  DroppedExplanation,
  IfExplanation,
  RegexExplanation,
  ScriptExplanation,
  SlashExplanation,
  UnusedExplanation,
} from '../src/explain-advice'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: inHttp(given) } : given, main, nginx })
const at = (name: string, line: number, file: string | null = null) => ({ name, line, file })
const group = (line: number, dropped: DroppedExplanation['dropped'], more: Partial<DroppedExplanation> = {}): DroppedExplanation => ({
  kind: 'dropped',
  directive: 'add_header',
  block: 'location',
  dropped,
  fix: 'merge',
  file: main,
  line,
  ...more,
})

const KINDS = ['add_header', 'add_trailer', 'proxy_set_header', 'grpc_set_header', 'fastcgi_param', 'scgi_param', 'uwsgi_param']

describe('which settings from outside have no effect', () => {
  it.each<{ what: string; body: string; groups: DroppedExplanation[] }>([
    {
      what: 'a location in a server',
      body: 'server {\nadd_header A 1;\nlocation / {\nadd_header B 1;\n}\n}',
      groups: [group(6, [at('A', 4)])],
    },
    {
      what: 'an if in a location',
      body: 'server {\nlocation / {\nadd_header A 1;\nif ($uri) {\nadd_header B 1;\n}\n}\n}',
      groups: [group(7, [at('A', 5)], { block: 'if' })],
    },
    {
      what: 'two settings in one group',
      body: 'server {\nadd_header A 1;\nadd_header "A b" 1;\nlocation / {\nadd_header B 1;\n}\n}',
      groups: [group(7, [at('A', 4), at('A b', 5)])],
    },
    {
      what: 'a group at each of two levels',
      body: 'add_header A 1;\nserver {\nadd_header B 1;\nlocation / {\nadd_header C 1;\n}\n}',
      groups: [group(5, [at('A', 3)], { block: 'server', fix: 'repeat' }), group(7, [at('B', 5)])],
    },
    {
      what: 'a name with quotes, spaces and a colon',
      body: 'server {\nadd_header "x\\" of y:3" 1;\nlocation / { add_header B 1; }\n}',
      groups: [group(5, [at('x" of y:3', 4)])],
    },
  ])('$what', ({ body, groups }) => {
    expect(answerOf(body).adviceExplanations).toEqual(groups)
    expect(answerOf(body, '1.18').adviceExplanations).toEqual(groups.map((g) => ({ ...g, fix: 'repeat' })))
  })

  it('gives two settings from two levels as one group', () => {
    const body =
      'add_header A 1;\nserver {\nadd_header B 1;\nadd_header_inherit merge;\nlocation / {\nadd_header C 1;\nadd_header_inherit on;\n}\n}'
    expect(answerOf(body).adviceExplanations).toEqual([group(8, [at('A', 3), at('B', 5)], { fix: 'repeat' })])
  })

  it.each(KINDS)('%s', (directive) => {
    const body = `server {\n${directive} A 1;\nlocation / {\n${directive} B 1;\n}\n}`
    const fix = directive.startsWith('add_') ? 'merge' : 'repeat'
    expect(answerOf(body).adviceExplanations).toEqual([group(6, [at('A', 4)], { directive, fix })])
    expect(answerOf(body, '1.18').adviceExplanations).toEqual([group(6, [at('A', 4)], { directive, fix: 'repeat' })])
  })
})

describe('when merge would do more than the fix says', () => {
  it.each([
    { what: 'the same name outside', body: 'server {\nadd_header A 1;\nadd_header X 1;\nlocation / {\nadd_header x 2;\n}\n}', line: 7 },
    {
      what: 'a block inside with a setting of its own, which takes over merge',
      body: 'add_header A 1;\nserver {\nadd_header B 1;\nlocation / {\nadd_header C 1;\n}\n}',
      line: 5,
    },
  ])('$what', ({ body, line }) => {
    expect(answerOf(body).adviceExplanations?.find((e) => e.line === line)).toMatchObject({ fix: 'repeat' })
  })
})

describe('with included files', () => {
  const file = 'conf.d/a b:1.conf'

  it('names the file of a setting in another file', () => {
    const text = inHttp(`include "${file}";\nserver {\nadd_header B 1;\n}`)
    expect(answerOf({ [main]: text, [file]: 'add_header A 1;' }).adviceExplanations).toEqual([
      group(5, [at('A', 1, file)], { block: 'server' }),
    ])
  })

  it('gives a file used in two locations once', () => {
    const text = inHttp(`server {\nadd_header A 1;\nlocation /a { include "${file}"; }\nlocation /b { include "${file}"; }\n}`)
    const answer = answerOf({ [main]: text, [file]: 'add_header B 1;' })
    const groups = [group(1, [at('A', 4, main)], { file })]
    expect(answer.advice).toHaveLength(2)
    expect(answer.adviceExplanations).toEqual(groups)
    expect(checkView(answer).advice).toEqual(groups)
  })

  it('leaves the advice as it is when the file is used in a server and in a location', () => {
    const text = inHttp(`add_header A 1;\nserver { include "${file}"; }\nserver {\nadd_header C 1;\nlocation / { include "${file}"; }\n}`)
    const answer = answerOf({ [main]: text, [file]: 'add_header B 1;' })
    expect(answer.advice.filter((m) => m.file === file)).toHaveLength(2)
    expect(answer.adviceExplanations?.some((e) => e.file === file)).toBe(false)
    expect(checkView(answer).advice.filter((m) => 'message' in m)).toEqual(answer.advice.filter((m) => m.file === file))
  })
})

it('leaves other advice as it is, in the same order', () => {
  const body =
    'server {\nadd_header A 1;\nadd_header B 1;\nlocation "" {\nproxy_pass http://h/;\n}\nlocation /b {\nadd_header C 1;\n}\nlocation /c {\nadd_header D 1;\n}\n}'
  const answer = answerOf(body)
  const other = answer.advice.filter((m) => !m.message.includes('is dropped by'))
  expect(other.length).toBeGreaterThan(0)
  const expected = answer.advice.flatMap((m, i): (Message | AdviceExplanation)[] => {
    if (other.includes(m)) return [m]
    const isFirst = answer.advice.findIndex((x) => x.line === m.line && !other.includes(x)) === i
    return isFirst ? [group(m.line ?? 0, [at('A', 4), at('B', 5)])] : []
  })
  expect(expected).toHaveLength(other.length + 2)
  expect(checkView(answer).advice).toEqual(expected)
})

it.each([
  {
    what: 'the directives cannot be read',
    engine: {
      check,
      parse,
      directives: () => {
        throw new Error('no')
      },
    },
  },
  {
    what: 'the tree cannot be read',
    engine: {
      check,
      parse: () => {
        throw new Error('no')
      },
      directives,
    },
  },
])('leaves the advice as it is when $what', ({ engine }) => {
  const files = { [main]: inHttp('server {\nadd_header A 1;\nlocation / { add_header B 1; }\n}') }
  const answer = checked(engine, files, main, '1.30')
  expect(answer).not.toHaveProperty('adviceExplanations')
  expect(answer.advice).toHaveLength(1)
  expect(checkView(answer).advice).toEqual(answer.advice)
})

type Fix = SlashExplanation['fix']
const slashesOf = (given: string | Files) =>
  (answerOf(given).adviceExplanations ?? []).filter((e): e is SlashExplanation => e.kind === 'slash')
const fixOf = (line: number, from: string, to: string, sent: string, more: Partial<Fix> = {}): Fix => ({
  kind: 'location',
  line,
  file: null,
  from,
  to,
  sent,
  redirects: true,
  ...more,
})
const inUrl: Partial<Fix> = { kind: 'url', redirects: false }
const inExact: Partial<Fix> = { kind: 'exact', redirects: false }

describe('a "/" at the end of only one of location and the URL of proxy_pass', () => {
  it('says what is sent now and what to change', () => {
    expect(answerOf('server {\nlocation /app {\nproxy_pass http://127.0.0.1:8080/;\n}\n}').adviceExplanations).toEqual([
      {
        kind: 'slash',
        cause: 'url',
        location: '/app',
        url: 'http://127.0.0.1:8080/',
        request: '/app/x',
        sent: '//x',
        fix: fixOf(4, 'location /app {', 'location /app/ {', '/x'),
        file: main,
        line: 5,
      },
    ])
  })

  it.each<{ location: string; url: string; sent: string; fix: Fix }>([
    { location: '^~ /app', url: 'http://h/', sent: '//x', fix: fixOf(4, 'location ^~ /app {', 'location ^~ /app/ {', '/x') },
    { location: '^~/app', url: 'http://h/', sent: '//x', fix: fixOf(4, 'location ^~/app {', 'location ^~/app/ {', '/x') },
    { location: '"/a b"', url: '"http://h/"', sent: '//x', fix: fixOf(4, 'location "/a b" {', 'location "/a b/" {', '/x') },
    { location: "'/a\\'b'", url: 'http://h/', sent: '//x', fix: fixOf(4, "location '/a\\'b' {", "location '/a\\'b/' {", '/x') },
    { location: '/nexus', url: 'http://h/nexus/', sent: '/nexus//x', fix: fixOf(4, 'location /nexus {', 'location /nexus/ {', '/nexus/x') },
    { location: '/app', url: 'http://unix:/tmp/a.sock:/', sent: '//x', fix: fixOf(4, 'location /app {', 'location /app/ {', '/x') },
    {
      location: '/w/',
      url: 'http://h/web',
      sent: '/webx',
      fix: fixOf(5, 'proxy_pass http://h/web;', 'proxy_pass http://h/web/;', '/web/x', inUrl),
    },
    {
      location: '/',
      url: 'http://h/web',
      sent: '/webx',
      fix: fixOf(5, 'proxy_pass http://h/web;', 'proxy_pass http://h/web/;', '/web/x', inUrl),
    },
    {
      location: '/w/',
      url: '"http://h/web"',
      sent: '/webx',
      fix: fixOf(5, 'proxy_pass "http://h/web";', 'proxy_pass "http://h/web/";', '/web/x', inUrl),
    },
    {
      location: '/w/',
      url: 'http://h/a.b/web',
      sent: '/a.b/webx',
      fix: fixOf(5, 'proxy_pass http://h/a.b/web;', 'proxy_pass http://h/a.b/web/;', '/a.b/web/x', inUrl),
    },
    {
      location: '/w/',
      url: 'http://unix:/tmp/a.sock:/web',
      sent: '/webx',
      fix: fixOf(5, 'proxy_pass http://unix:/tmp/a.sock:/web;', 'proxy_pass http://unix:/tmp/a.sock:/web/;', '/web/x', inUrl),
    },
    {
      location: '/wsapp/',
      url: 'http://h/socket.php',
      sent: '/socket.phpx',
      fix: fixOf(4, 'location /wsapp/ {', 'location = /wsapp/ {', '/socket.php', inExact),
    },
    {
      location: '/api/',
      url: 'http://h/v1.2',
      sent: '/v1.2x',
      fix: fixOf(5, 'proxy_pass http://h/v1.2;', 'proxy_pass http://h/v1.2/;', '/v1.2/x', inUrl),
    },
    {
      location: '^~ /wsapp/',
      url: 'http://h/s.php',
      sent: '/s.phpx',
      fix: fixOf(4, 'location ^~ /wsapp/ {', 'location = /wsapp/ {', '/s.php', inExact),
    },
    {
      location: '"^~/wsapp/"',
      url: 'http://h/s.php',
      sent: '/s.phpx',
      fix: fixOf(4, 'location "^~/wsapp/" {', 'location = "/wsapp/" {', '/s.php', inExact),
    },
  ])('location $location with $url', ({ location, url, sent, fix }) => {
    expect(slashesOf(`server {\nlocation ${location} {\nproxy_pass ${url};\n}\n}`)).toMatchObject([{ sent, fix, line: 5 }])
  })

  it('finds the right one when everything is on one line', () => {
    const text =
      'events {} http { server { location /a { proxy_pass http://h/; } location /b { proxy_pass http://h/; } location /c/ { proxy_pass http://h/c; } } }'
    expect(slashesOf({ [main]: text }).map((e) => e.fix)).toEqual([
      fixOf(1, 'location /a {', 'location /a/ {', '/x'),
      fixOf(1, 'location /b {', 'location /b/ {', '/x'),
      fixOf(1, 'proxy_pass http://h/c;', 'proxy_pass http://h/c/;', '/c/x', inUrl),
    ])
  })

  it('reads a file given as bytes', () => {
    const text = inHttp('server {\nlocation /日本 {\nproxy_pass http://h/;\n}\n}')
    expect(slashesOf({ [main]: Array.from(new TextEncoder().encode(text)) })).toMatchObject([
      { location: '/日本', fix: fixOf(4, 'location /日本 {', 'location /日本/ {', '/x') },
    ])
  })

  it.each([
    { what: 'the URL has a "?"', body: 'location /w/ { proxy_pass http://h/a?u=; }' },
    { what: 'a location with "/" is beside it', body: 'location /app { proxy_pass http://h/; }\nlocation /app/ { return 404; }' },
    { what: 'a location with ^~ and "/" is beside it', body: 'location /app { proxy_pass http://h/; }\nlocation ^~ /app/ { return 404; }' },
  ])('says nothing when $what', ({ body }) => {
    const answer = answerOf(`server {\n${body}\n}`)
    expect(answer.advice).toEqual([])
    expect(answer).not.toHaveProperty('adviceExplanations')
  })

  it('still advises when only "= /app/" is beside it', () => {
    expect(slashesOf('server {\nlocation /app { proxy_pass http://h/; }\nlocation = /app/ { return 404; }\n}')).toHaveLength(1)
  })

  it('does not promise a redirect when "= /app" is beside it', () => {
    const body = 'server {\nlocation /app { proxy_pass http://h/; }\nlocation = /app { return 404; }\n}'
    expect(slashesOf(body)).toMatchObject([{ fix: { kind: 'location', redirects: false } }])
  })

  it.each([
    { what: 'gives another error', body: 'location /app { proxy_pass http://h/; location /apple { return 404; } }' },
    { what: 'is for a location without a path', body: 'location "" { proxy_pass http://h/; }' },
  ])('leaves the advice as it is when the fix $what', ({ body }) => {
    const answer = answerOf(`server {\n${body}\n}`)
    expect(answer.advice).toHaveLength(1)
    expect(checkView(answer).advice).toEqual(answer.advice)
  })

  it('explains at most 20', () => {
    const many = Array.from({ length: 22 }, (_, i) => `location /a${i} { proxy_pass http://h/; }`).join('\n')
    const answer = answerOf(`server {\n${many}\n}`)
    expect(answer.adviceExplanations).toHaveLength(20)
    expect(checkView(answer).advice.slice(20)).toEqual(answer.advice.slice(20))
  })
})

describe('proxy_pass in an included file', () => {
  const file = 'proxy.conf'

  it('names the file of the location', () => {
    const text = inHttp(`server {\nlocation /app { include ${file}; }\n}`)
    expect(slashesOf({ [main]: text, [file]: 'proxy_pass http://h/;' })).toMatchObject([
      { file, line: 1, fix: fixOf(4, 'location /app {', 'location /app/ {', '/x', { file: main }) },
    ])
  })

  it('shows the same advice once', () => {
    const text = inHttp(`server { include ${file}; }\nserver { listen 81; include ${file}; }`)
    const answer = answerOf({ [main]: text, [file]: 'location /app { proxy_pass http://h/; }' })
    expect(answer.advice).toHaveLength(2)
    expect(answer.adviceExplanations).toHaveLength(1)
    expect(checkView(answer).advice).toEqual(answer.adviceExplanations)
  })

  it('leaves the advice as it is when the fix breaks another location', () => {
    const text = inHttp(`server {\nlocation /a/ { include ${file}; }\nlocation /b { include ${file}; }\n}`)
    const answer = answerOf({ [main]: text, [file]: 'proxy_pass http://h/web;' })
    expect(answer.advice).toHaveLength(1)
    expect(checkView(answer).advice).toEqual(answer.advice)
  })
})

it('keeps the order of both kinds', () => {
  const body =
    'server {\nadd_header A 1;\nlocation /app {\nproxy_pass http://h/;\n}\nlocation /b {\nadd_header C 1;\n}\nlocation /c/ {\nproxy_pass http://h/c;\nadd_header D 1;\n}\n}'
  const answer = answerOf(body)
  const shown = checkView(answer).advice
  expect(shown).toHaveLength(4)
  expect(shown.map((e) => 'kind' in e && e.kind)).toEqual(
    answer.advice.map((m) => (m.message.includes('is dropped by') ? 'dropped' : 'slash')),
  )
  expect(shown.map((e) => e.line)).toEqual(answer.advice.map((m) => m.line))
})

it('keeps the settings without effect when the slash cannot be explained', () => {
  let parses = 0
  const failing: typeof check = (...q) => {
    if (parses > 2) throw new Error('no')
    return check(...q)
  }
  const counting: typeof parse = (...q) => {
    parses++
    return parse(...q)
  }
  const files = { [main]: inHttp('server {\nadd_header A 1;\nlocation /app { add_header B 1; proxy_pass http://h/; }\n}') }
  const answer = checked({ check: failing, parse: counting, directives }, files, main, '1.30')
  expect(answer.adviceExplanations).toEqual([group(5, [at('A', 4)])])
  expect(answer.advice).toHaveLength(2)
})

const regexesOf = (given: string | Files) =>
  (answerOf(given).adviceExplanations ?? []).filter((e): e is RegexExplanation => e.kind === 'regex')
const EXPIRES = '{ expires 30d; }'
const FILES = `location ~* \\.(js|css|png)$ ${EXPIRES}`
const PHP = 'location ~ \\.php$ { fastcgi_pass 127.0.0.1:9000; fastcgi_param SCRIPT_FILENAME $uri; }'
const API = 'location /api { proxy_pass http://h; }'

describe('files that a regex location takes from a prefix location', () => {
  it('says which location answers and what to change', () => {
    expect(answerOf(`server {\n${API}\n${FILES}\n}`).adviceExplanations).toEqual([
      {
        kind: 'regex',
        location: '/api',
        request: '/api/app.js',
        regex: 'location ~* \\.(js|css|png)$',
        at: { line: 5, file: null },
        fix: { from: 'location /api {', to: 'location ^~ /api {' },
        file: main,
        line: 4,
      },
    ])
  })

  it.each([
    { what: 'a later regex than the one the engine names', body: `${API}\nlocation ~ /\\.ht { deny all; }\n${FILES}`, line: 6 },
    { what: 'a regex that matches all', body: `${API}\nlocation ~ \\.* ${EXPIRES}`, regex: 'location ~ \\.*' },
    { what: 'a regex with quotes', body: `${API}\nlocation ~ "\\.js$" ${EXPIRES}`, regex: 'location ~ "\\.js$"' },
    { what: 'a regex without a space', body: `${API}\nlocation ~*\\.JS$ ${EXPIRES}`, regex: 'location ~*\\.JS$' },
    {
      what: 'a regex for only one of the files',
      body: `${API}\nlocation ~ \\.png$ ${EXPIRES}`,
      regex: 'location ~ \\.png$',
      request: '/api/app.png',
    },
    { what: 'alias', body: `location /s/ { alias /srv/; }\n${FILES}`, request: '/s/app.js', to: 'location ^~ /s/ {' },
    { what: 'root', body: `location /s/ { root /srv; }\n${FILES}`, request: '/s/app.js', to: 'location ^~ /s/ {' },
    {
      what: 'a path with quotes',
      body: `location "/ab" { proxy_pass http://h; }\n${FILES}`,
      request: '/ab/app.js',
      to: 'location ^~ "/ab" {',
    },
    { what: 'a proxied location beside PHP', body: `${API}\n${FILES}\n${PHP}`, line: 5 },
    {
      what: 'a longer prefix that takes the first file only',
      body: `${API}\nlocation /api/app.js { return 404; }\n${FILES}`,
      line: 6,
      request: '/api/app.css',
    },
    {
      what: 'an exact location for the first file only',
      body: `${API}\nlocation = /api/app.js { return 404; }\n${FILES}`,
      line: 6,
      request: '/api/app.css',
    },
  ])('$what', ({ body, line = 5, regex = 'location ~* \\.(js|css|png)$', request = '/api/app.js', to = 'location ^~ /api {' }) => {
    expect(regexesOf(`server {\n${body}\n}`)).toMatchObject([{ request, regex, at: { line }, fix: { to } }])
  })

  it('reads a file given as bytes', () => {
    const text = inHttp(`server {\n${API}\nlocation ~ \\.(js|日本)$ ${EXPIRES}\n}`)
    expect(regexesOf({ [main]: Array.from(new TextEncoder().encode(text)) })).toMatchObject([
      { request: '/api/app.js', regex: 'location ~ \\.(js|日本)$', fix: { to: 'location ^~ /api {' } },
    ])
  })

  it.each([
    { what: 'only PHP is taken', body: `${API}\n${PHP}` },
    { what: 'the location has no handler', body: `location /s/ { expires 1d; }\n${FILES}` },
    { what: 'an alias is beside PHP', body: `location /s/ { alias /srv/; }\n${FILES}\n${PHP}` },
    { what: 'an alias is beside a regex for .htaccess', body: `location /s/ { alias /srv/; }\n${FILES}\nlocation ~ /\\.ht { deny all; }` },
    { what: 'the regex location has its own proxy_pass', body: `${API}\nlocation ~ \\.js$ { proxy_pass http://k; }` },
    { what: 'the regex location returns', body: `${API}\nlocation ~ \\.js$ { return 404; }` },
    { what: 'a longer prefix takes every file', body: `${API}\nlocation /api/app { return 404; }\n${FILES}` },
    { what: 'JS cannot read a regex', body: `${API}\nlocation ~ (?i)\\.js$ ${EXPIRES}` },
    { what: 'JS reads a regex in another way', body: `${API}\nlocation ~ \\.js\\z ${EXPIRES}\n${FILES}` },
    { what: 'JS reads a class in another way', body: `${API}\nlocation ~ \\.[[:alpha:]]+$ ${EXPIRES}\n${FILES}` },
  ])('says nothing when $what', ({ body }) => {
    const text = inHttp(`server {\n${body}\n}`)
    const raw = check({ [main]: text }, main, '1.30').advice
    expect(raw.some((m) => m.message.includes('nginx tries the regexes'))).toBe(true)
    const answer = answerOf({ [main]: text })
    expect(answer.advice.filter((m) => m.message.includes('nginx tries the regexes'))).toEqual([])
    expect(answer).not.toHaveProperty('adviceExplanations')
  })

  it('explains at most 20 and does not show the others', () => {
    const many = Array.from({ length: 22 }, (_, i) => `location /a${i} { proxy_pass http://h; }`).join('\n')
    const answer = answerOf(`server {\n${many}\n${FILES}\n}`)
    expect(answer.adviceExplanations).toHaveLength(20)
    expect(checkView(answer).advice).toEqual(answer.adviceExplanations)
  })

  it('names the file of a regex location in another file', () => {
    const text = inHttp(`server {\n${API}\ninclude files.conf;\n}`)
    expect(regexesOf({ [main]: text, 'files.conf': FILES })).toMatchObject([{ file: main, line: 4, at: { line: 1, file: 'files.conf' } }])
  })

  it('shows a file used in two servers once', () => {
    const text = inHttp('server { include a.conf; }\nserver { listen 81; include a.conf; }')
    const answer = answerOf({ [main]: text, 'a.conf': `${API}\n${FILES}` })
    expect(answer.advice).toHaveLength(2)
    expect(answer.adviceExplanations).toMatchObject([{ kind: 'regex', file: 'a.conf', line: 1, at: { line: 2, file: null } }])
    expect(checkView(answer).advice).toEqual(answer.adviceExplanations)
  })

  it('says nothing when the servers that share a location have other regexes', () => {
    const text = inHttp(`server { include a.conf; ${FILES} }\nserver { listen 81; include a.conf; location ~ \\.js$ { return 404; } }`)
    expect(answerOf({ [main]: text, 'a.conf': API }).advice).toEqual([])
  })
})

it('keeps the order of all kinds', () => {
  const body = `server {\nadd_header A 1;\nlocation /app {\nproxy_pass http://h/;\nadd_header B 1;\n}\n${FILES}\nlocation / {\ntry_files $uri =404;\nif ($uri) { set $a 1; }\n}\nlocation ~ \\.php$ {\nfastcgi_pass 127.0.0.1:9000;\n}\nlocation ~ \\.php$ { return 404; }\n}`
  const raw = check({ [main]: inHttp(body) }, main, '1.30').advice
  const kindOf = ({ message }: Message) =>
    message.includes('is dropped by')
      ? 'dropped'
      : message.includes('upstream as')
        ? 'slash'
        : message.includes('tries the regexes')
          ? 'regex'
          : message.includes('is not run when')
            ? 'if'
            : message.includes('gets no script')
              ? 'script'
              : message.includes('is never used')
                ? 'unused'
                : ''
  const expected = raw.filter((m) => kindOf(m) !== '' && (kindOf(m) !== 'regex' || m.line === 5)).map(kindOf)
  expect(new Set(expected)).toEqual(new Set(['dropped', 'slash', 'regex', 'if', 'script', 'unused']))
  expect(checkView(answerOf(body)).advice.map((e) => ('kind' in e ? e.kind : e))).toEqual(expected)
})

describe('when the tree or a check fails', () => {
  const files = {
    [main]: inHttp(
      `server {\nadd_header A 1;\n${API}\n${FILES}\nlocation /b { add_header B 1; }\nlocation ~ \\.php$ { fastcgi_pass 127.0.0.1:9000; fastcgi_param SCRIPT_FILENAME $uri; }\n}`,
    ),
  }
  const fail = () => {
    throw new Error('no')
  }

  it('removes both advices without the tree', () => {
    expect(check(files, main, '1.30').advice.length).toBeGreaterThan(2)
    const { advice } = checked({ check, parse: fail, directives }, files, main, '1.30')
    expect(advice).toHaveLength(1)
    expect(advice[0].message).toContain('is dropped by')
  })

  it('keeps the settings without effect when the check of the fix fails', () => {
    const failing: typeof check = (given, ...q) => (given === files ? check(given, ...q) : fail())
    const answer = checked({ check: failing, parse, directives }, files, main, '1.30')
    expect(answer.advice).toHaveLength(1)
    expect(answer.adviceExplanations).toEqual([group(7, [at('A', 4)])])
  })
})

it('does not advise to check that a PHP script exists', () => {
  const body = 'server {\nlocation ~ \\.php$ {\nfastcgi_pass 127.0.0.1:9000;\n}\n}'
  expect(check({ [main]: inHttp(body) }, main, '1.30').advice.some((m) => m.message.includes('cgi.fix_pathinfo'))).toBe(true)
  expect(answerOf(body).advice.filter((m) => m.message.includes('cgi.fix_pathinfo'))).toEqual([])
})

const placed = { file: main, line: 6 }
const isIf = (e: AdviceExplanation): e is IfExplanation => e.kind === 'if'
const isScript = (e: AdviceExplanation): e is ScriptExplanation => e.kind === 'script'
const isUnused = (e: AdviceExplanation): e is UnusedExplanation => e.kind === 'unused'
const allOf = (given: string | Files) => answerOf(given).adviceExplanations ?? []
const inLocation = (body: string) => `server {\nlocation / {\ntry_files $uri =404;\n${body}\n}\n}`

describe('an if that stops try_files', () => {
  it.each<{ what: string; body: string; fix: IfExplanation['fix'] }>([
    { what: 'only set', body: 'if ($uri) { set $a 1; }', fix: 'move' },
    { what: 'set and break', body: 'if ($uri) { set $a 1; break; }', fix: 'move' },
    { what: 'another setting', body: 'if ($uri) { set $a 1; add_header A 1; }', fix: 'map' },
    { what: 'a break block on the same line', body: 'if ($uri) { break; } if ($args) { add_header A 1; }', fix: 'map' },
  ])('$what', ({ body, fix }) => {
    const answer = answerOf(inLocation(body))
    const expected = [{ kind: 'if', at: { line: 5, file: null }, fix, ...placed }]
    expect(answer.adviceExplanations).toEqual(expected)
    expect(checkView(answer).advice).toEqual(expected)
  })

  it('does not move it out of a location in a location', () => {
    const body = 'server {\nlocation / {\nlocation /a {\ntry_files $uri =404;\nif ($uri) { set $a 1; }\n}\n}\n}'
    expect(allOf(body).filter(isIf)).toMatchObject([{ line: 7, at: { line: 6 }, fix: 'map' }])
  })

  it.each(['if ($uri) { break; }', 'if ($uri) { }', 'if ($uri) { proxy_pass http://127.0.0.1:81; }'])('says nothing for %s', (body) => {
    expect(check({ [main]: inHttp(inLocation(body)) }, main, '1.30').advice).toHaveLength(1)
    expect(answerOf(inLocation(body)).advice).toEqual([])
  })

  it('names the file of try_files, and gives each try_files', () => {
    const file = 'a "b" of c:1'
    const text = inHttp(
      `server {\nlocation /a { try_files $uri =404; include 'if.conf'; }\nlocation /b { include '${file}'; include 'if.conf'; }\n}`,
    )
    const answer = answerOf({ [main]: text, [file]: 'try_files $uri =404;', 'if.conf': 'if ($uri) { set $a 1; }' })
    const own = { kind: 'if', fix: 'move', file: 'if.conf', line: 1 }
    expect(checkView(answer).advice).toEqual([
      { ...own, at: { line: 4, file: main } },
      { ...own, at: { line: 1, file } },
    ])
  })
})

const L1 = 'include fastcgi_params;'
const L2 = 'fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;'
const PASS = 'fastcgi_pass 127.0.0.1:9000;'

describe('fastcgi_pass without SCRIPT_FILENAME', () => {
  it.each<{ what: string; body: string; add: string[]; beside?: ScriptExplanation['beside'] }>([
    { what: 'no fastcgi_param', body: `server {\nlocation ~ \\.php$ {\n\n${PASS}\n}\n}`, add: [L1, L2] },
    { what: 'its own fastcgi_param', body: `server {\nlocation ~ \\.php$ {\nfastcgi_param A 1;\n${PASS}\n}\n}`, add: [L2] },
    {
      what: 'fastcgi_param in the server',
      body: `server {\nfastcgi_param A 1; fastcgi_param B 1;\nlocation ~ \\.php$ {\n${PASS}\n}\n}`,
      add: [L2],
      beside: { line: 4, file: null },
    },
    {
      what: 'fastcgi_param in http and in the server',
      body: `fastcgi_param A 1; server { fastcgi_param B 1;\n\nlocation ~ \\.php$ {\n${PASS}\n}\n}`,
      add: [L2],
      beside: { line: 3, file: null },
    },
    { what: 'PHP in the location around it', body: `server {\nlocation /PHP {\nlocation /PHP/a {\n${PASS}\n}\n}\n}`, add: [L1, L2] },
    { what: 'PHP in the address', body: 'server {\n\nlocation / {\nfastcgi_pass unix:/run/php/fpm.sock;\n}\n}', add: [L1, L2] },
  ])('$what', ({ body, add, beside = null }) => {
    const answer = answerOf(body)
    const expected = [{ kind: 'script', add, beside, ...placed }]
    expect(answer.adviceExplanations).toEqual(expected)
    expect(checkView(answer).advice.filter((e) => 'kind' in e)).toEqual(expected)
  })

  it('says nothing when it is not for PHP', () => {
    const body = `server {\nlocation / {\n${PASS}\n}\n}`
    expect(check({ [main]: inHttp(body) }, main, '1.30').advice.some((m) => m.message.includes('gets no script'))).toBe(true)
    expect(answerOf(body).advice).toEqual([])
  })

  it('names the file of fastcgi_param', () => {
    const text = inHttp(`server {\ninclude p.conf;\nlocation ~ \\.php$ {\n${PASS}\n}\n}`)
    expect(allOf({ [main]: text, 'p.conf': '\nfastcgi_param A 1;' }).filter(isScript)).toEqual([
      { kind: 'script', add: [L2], beside: { line: 2, file: 'p.conf' }, ...placed },
    ])
  })

  it('takes the first PHP location for a file used in several', () => {
    const text = inHttp(
      'server {\nlocation / { include p.conf; }\nlocation ~ \\.php$ { include p.conf; }\nlocation /php { fastcgi_param A 1; include p.conf; }\n}',
    )
    const answer = answerOf({ [main]: text, 'p.conf': PASS })
    const expected = [{ kind: 'script', add: [L1, L2], beside: null, file: 'p.conf', line: 1 }]
    expect(answer.adviceExplanations).toEqual(expected)
    expect(checkView(answer).advice).toEqual(expected)
  })

  it('takes the one that has no SCRIPT_FILENAME when all are on one line', () => {
    const text = `events {} http { server { location ~ \\.php$ { ${PASS} ${L2} } location /php { ${PASS} } } }`
    expect(allOf({ [main]: text }).filter(isScript)).toMatchObject([{ add: [L1, L2], beside: null }])
  })
})

describe('a location that is never used', () => {
  it.each<{ first: string; second: string; fix: UnusedExplanation['fix'] }>([
    { first: '~ .*', second: '~ \\.php$', fix: 'before' },
    { first: '~ ^/', second: '~ "a \\" of b:1"', fix: 'before' },
    { first: '~ \\.php$', second: '~ \\.php$', fix: 'merge' },
    { first: '~ \\.php$', second: '~\\.php$', fix: 'merge' },
    { first: '~ .*', second: '~ .*', fix: 'merge' },
    { first: '~ .*', second: '~* ^/', fix: 'merge' },
    { first: '~ ^/', second: '~ ^/(.*)$', fix: 'merge' },
  ])('$second after $first', ({ first, second, fix }) => {
    const answer = answerOf(`server {\nlocation ${first} { return 403; }\n\nlocation ${second} { return 404; }\n}`)
    const expected = [{ kind: 'unused', by: first, at: { line: 4, file: null }, fix, ...placed }]
    expect(answer.adviceExplanations).toEqual(expected)
    expect(checkView(answer).advice).toEqual(expected)
  })

  it('names the file of the first one', () => {
    const text = inHttp('server {\ninclude "a b:1";\n\nlocation ~ \\.php$ { return 404; }\n}')
    expect(allOf({ [main]: text, 'a b:1': 'location ~ .* { return 403; }' }).filter(isUnused)).toEqual([
      { kind: 'unused', by: '~ .*', at: { line: 1, file: 'a b:1' }, fix: 'before', ...placed },
    ])
  })

  it('says nothing about a file used twice in one server', () => {
    const files = { [main]: inHttp('server { include a.conf; include a.conf; }'), 'a.conf': 'location ~ \\.php$ { return 404; }' }
    expect(check(files, main, '1.30').advice).toHaveLength(1)
    expect(answerOf(files).advice).toEqual([])
  })

  it('shows a file used in two servers once', () => {
    const text = inHttp('server { include a.conf; }\nserver { listen 81; include a.conf; }')
    const answer = answerOf({ [main]: text, 'a.conf': 'location ~ .* { return 403; }\nlocation ~ a { return 404; }' })
    expect(answer.advice).toHaveLength(2)
    expect(answer.adviceExplanations).toHaveLength(1)
    expect(checkView(answer).advice).toEqual(answer.adviceExplanations)
  })
})

it('explains only a location that is never used without the tree', () => {
  const body = `${inLocation('if ($uri) { break; }').slice(0, -2)}\nlocation /x {\n${PASS}\n}\nlocation ~ a { return 404; }\nlocation ~ a { return 404; }\n}`
  const fail = () => {
    throw new Error('no')
  }
  const answer = checked({ check, parse: fail, directives }, { [main]: inHttp(body) }, main, '1.30')
  expect(answer.adviceExplanations).toMatchObject([{ kind: 'unused', fix: 'merge' }])
  const shown = checkView(answer).advice.map((m) => ('message' in m ? m.message : m.kind))
  expect(shown).toHaveLength(3)
  expect(shown).toEqual(
    expect.arrayContaining(['unused', expect.stringContaining('is not run when'), expect.stringContaining('gets no script')]),
  )
})
