import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { NameExplanation } from '../src/explain-names'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const messageOf = (name: string) => `server name "${name}" has suspicious symbols`

type More = Partial<Pick<NameExplanation, 'path' | 'port' | 'fix' | 'line' | 'file'>>
const slash = (name: string, host: string | null, more: More = {}): NameExplanation => ({
  kind: 'server-name-slash',
  name,
  host,
  path: null,
  port: null,
  fix: 'replace',
  message: messageOf(name),
  file: main,
  line: 4,
  ...more,
})

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string | Files; found: NameExplanation[] }>([
    { what: 'http', given: inServer('server_name http://a.com;'), found: [slash('http://a.com', 'a.com')] },
    { what: 'https', given: inServer('server_name https://a.com;'), found: [slash('https://a.com', 'a.com')] },
    { what: 'capitals', given: inServer('server_name HTTP://A.com;'), found: [slash('HTTP://A.com', 'A.com')] },
    { what: 'a path', given: inServer('server_name b.com/x;'), found: [slash('b.com/x', 'b.com', { path: '/x' })] },
    { what: 'a path that ends with *', given: inServer('server_name b.com/x/*;'), found: [slash('b.com/x/*', 'b.com', { path: '/x/' })] },
    { what: 'only * as the path', given: inServer('server_name b.com/*;'), found: [slash('b.com/*', 'b.com')] },
    { what: 'a port', given: inServer('server_name http://a.com:81;'), found: [slash('http://a.com:81', 'a.com', { port: '81' })] },
    {
      what: 'a port and a path',
      given: inServer('server_name http://a.com:81/x/y;'),
      found: [slash('http://a.com:81/x/y', 'a.com', { port: '81', path: '/x/y' })],
    },
    { what: 'a slash at the end', given: inServer('server_name a.com/;'), found: [slash('a.com/', 'a.com')] },
    {
      what: 'a host that is there already',
      given: inServer('server_name http://A.com;\nserver_name a.com;'),
      found: [slash('http://A.com', 'A.com', { fix: 'remove' })],
    },
    { what: 'a wildcard', given: inServer('server_name *.a.com/x;'), found: [slash('*.a.com/x', '*.a.com', { path: '/x' })] },
    { what: 'a dot at the start', given: inServer('server_name .a.com/;'), found: [slash('.a.com/', '.a.com')] },
    { what: 'letters outside ASCII', given: inServer('server_name あ.jp/;'), found: [slash('あ.jp/', 'あ.jp')] },
    {
      what: 'IP addresses',
      given: inServer('server_name http://127.0.0.1 http://[::1]:81/;'),
      found: [slash('http://127.0.0.1', '127.0.0.1'), slash('http://[::1]:81/', '[::1]', { port: '81' })],
    },
    ...['~^.example.gr/en/*', '~^(www\\.)?(a|b)\\.com/x$', '~^a\\.com\\/x$'].map((name) => ({
      what: `the regex ${name}`,
      given: inServer(`server_name ${name};`),
      found: [slash(name, null, { fix: 'location' })],
    })),
    {
      what: 'http and https of one host',
      given: inServer('server_name http://a.com https://a.com;'),
      found: [slash('http://a.com', 'a.com'), slash('https://a.com', 'a.com', { fix: 'remove' })],
    },
    {
      what: 'one name twice',
      given: inServer('server_name http://a.com http://a.com;'),
      found: [slash('http://a.com', 'a.com'), slash('http://a.com', 'a.com', { fix: 'remove' })],
    },
    {
      what: 'names on more than one line',
      given: inServer('server_name b.com\nhttp://a.com;'),
      found: [slash('http://a.com', 'a.com', { line: 5 })],
    },
    {
      what: 'two servers',
      given: inHttp('server { server_name http://a.com; }\nserver { server_name a.com; }'),
      found: [slash('http://a.com', 'a.com', { line: 3 })],
    },
    {
      what: 'a file that two servers include',
      given: {
        [main]: inHttp('server { include a.conf; server_name a.com; }\nserver { include a.conf; listen 81; }'),
        'a.conf': '\nserver_name http://a.com;',
      },
      found: [1, 2].map(() => slash('http://a.com', 'a.com', { file: 'a.conf', line: 2 })),
    },
    {
      what: 'a missing ; in another server_name',
      given: inHttp('server {\nserver_name http://a.com;\n}\nserver {\nserver_name b.com\nreturn 301 https://c.com/x;\n}'),
      found: [slash('http://a.com', 'a.com')],
    },
  ])('is explained: $what', ({ given, found }) => {
    const { error, warnings, nameExplanations } = answerOf(given, nginx)
    expect(error).toBeNull()
    expect(nameExplanations).toEqual(found)
    for (const { message, file, line } of found) expect(warnings).toContainEqual({ message, file, line })
  })

  it.each([
    '$host/a',
    'a.com/$b',
    '/a',
    'http:///x',
    'ftp://a.com',
    '10.0.0.0/8',
    'a.com:/x',
    'a.com./x',
    '"a b/c"',
    'a.com/x?y=1',
    'a.com/x*y',
    '~^/a$',
    '~^https?://a\\.com$',
    '~^a\\.com/?$',
    '~^(a|b/c)$',
    '~^a$|^b/c$',
    '~^a[/.]com$',
  ])('is not explained: %s', (name) => {
    const { error, warnings, nameExplanations } = answerOf(inServer(`server_name ${name};`), nginx)
    expect([error, warnings.map((m) => m.message), nameExplanations]).toEqual([null, [messageOf(name.replaceAll('"', ''))], undefined])
  })

  it.each([
    { what: 'after a name', names: 'b.com' },
    { what: 'after a URL', names: 'http://b.com' },
    { what: 'after two lines of names', names: 'b.com\nc.com' },
  ])('leaves a line read as names to the advice on the missing ;: $what', ({ names }) => {
    const answer = answerOf(inServer(`server_name ${names}\nreturn 301 https://a.com/x;`), nginx)
    expect(answer.warnings.map((m) => m.message)).toContain(messageOf('https://a.com/x'))
    expect(answer.nameExplanations).toBeUndefined()
    expect(answer.silentSemicolons).toMatchObject([{ directive: 'server_name', next: { name: 'return' } }])
  })

  it('stays beside other warnings', () => {
    const server = 'server { server_name http://a.com a.test; }'
    const answer = answerOf(inHttp(`types { a/b c; d/e c; }\n${server}\n${server}`), nginx)
    expect(answer.warnings).toHaveLength(3)
    expect(answer.nameExplanations).toEqual([slash('http://a.com', 'a.com'), slash('http://a.com', 'a.com', { line: 5 })])
    expect(answer.conflictExplanations).toHaveLength(1)
  })
})
