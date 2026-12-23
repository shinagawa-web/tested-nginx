import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { ConflictExplanation, WarningExplanation } from '../src/explain-warnings'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const explanationOf = (body: string) => answerOf(inHttp(body)).warningExplanation
const moved = (more: Partial<WarningExplanation> = {}): WarningExplanation => ({
  kind: 'listen-http2',
  count: 1,
  servers: 1,
  add: 'all',
  others: [],
  ...more,
})
const onLine = (...lines: number[]) => lines.map((line) => ({ line, file: null }))

describe('which server still needs http2 on', () => {
  it.each<{ what: string; body: string; explanation: WarningExplanation }>([
    { what: 'one server', body: 'server { listen 443 http2; }', explanation: moved() },
    {
      what: 'two listens in one server',
      body: 'server {\nlisten 443 http2;\nlisten [::]:443 http2;\n}',
      explanation: moved({ count: 2 }),
    },
    {
      what: 'two servers',
      body: 'server { listen 443 http2; }\nserver { listen 443 http2; server_name a; }',
      explanation: moved({ count: 2, servers: 2 }),
    },
    { what: 'http2 on in the server', body: 'server { listen 443 http2; http2 on; }', explanation: moved({ add: 'none' }) },
    { what: 'http2 ON in the server', body: 'server { listen 443 http2; http2 ON; }', explanation: moved({ add: 'none' }) },
    { what: 'http2 on in http', body: 'server { listen 443 http2; }\nhttp2 on;', explanation: moved({ add: 'none' }) },
    {
      what: 'http2 off in http and on in the server',
      body: 'http2 off;\nserver { listen 443 http2; http2 on; }',
      explanation: moved({ add: 'none' }),
    },
    {
      what: 'http2 on in one of two servers',
      body: 'server { listen 443 http2; http2 on; }\nserver { listen 444 http2; }',
      explanation: moved({ count: 2, servers: 2, add: 'some' }),
    },
  ])('$what', ({ body, explanation }) => {
    expect(explanationOf(body)).toEqual(explanation)
  })

  it.each([
    { what: 'in the server', body: 'server { listen 443 http2; http2 off; }' },
    { what: 'in http', body: 'http2 off;\nserver { listen 443 http2; }' },
    { what: 'in one of two servers', body: 'server { listen 443 http2; }\nserver { listen 444 http2; http2 off; }' },
  ])('explains nothing with http2 off $what', ({ body }) => {
    const answer = answerOf(inHttp(body))
    expect(answer.warnings.length).toBeGreaterThan(0)
    expect(answer).not.toHaveProperty('warningExplanation')
  })
})

describe('which other servers lose HTTP/2', () => {
  it.each<{ what: string; listen: string; other: string; lost: boolean }>([
    { what: 'the same port', listen: '443', other: 'listen 443;', lost: true },
    { what: '*:443 and 443', listen: '443', other: 'listen *:443;', lost: true },
    { what: '0.0.0.0:443 and *:443', listen: '*:443', other: 'listen 0.0.0.0:443;', lost: true },
    { what: 'another port', listen: '443', other: 'listen 444;', lost: false },
    { what: 'an address and the wildcard', listen: '443', other: 'listen 127.0.0.1:443;', lost: false },
    { what: 'the same address', listen: '127.0.0.1:443', other: 'listen 127.0.0.1:443;', lost: true },
    { what: 'IPv6 and IPv4', listen: '443', other: 'listen [::]:443;', lost: false },
    { what: 'the same IPv6 address', listen: '[::]:443', other: 'listen [::]:443;', lost: true },
    { what: 'an IPv6 address without a port', listen: '[::1]', other: 'listen [::1]:80;', lost: true },
    { what: 'an address without a port', listen: '80', other: 'listen 0.0.0.0;', lost: true },
    { what: 'a name in other letter case', listen: 'localhost:80', other: 'listen LOCALHOST;', lost: true },
    { what: 'the same unix socket', listen: 'unix:/a.sock', other: 'listen unix:/a.sock;', lost: true },
    { what: 'a second listen of the other server', listen: '443', other: 'listen 80; listen 443;', lost: true },
    { what: 'no listen, and port 80', listen: '80', other: '', lost: true },
    { what: 'no listen, and port 443', listen: '443', other: '', lost: false },
    { what: 'http2 on in the other server', listen: '443', other: 'listen 443; http2 on;', lost: false },
    { what: 'http2 off in the other server', listen: '443', other: 'listen 443; http2 off;', lost: false },
    { what: 'http2 on another listen of the other server', listen: '443', other: 'listen 443; listen 444 http2;', lost: false },
  ])('$what: $lost', ({ listen, other, lost }) => {
    const found = explanationOf(`server { listen ${listen} http2; server_name a; }\nserver { ${other} server_name b; }`)
    expect(found).toMatchObject({ others: lost ? onLine(4) : [] })
  })

  it('does not count a listen with quic', () => {
    const quic = 'ssl_certificate a; ssl_certificate_key a; listen 443 quic;'
    expect(explanationOf(`server { listen 443 http2; }\nserver { ${quic} }`)).toEqual(moved())
  })

  it('names none when http has http2 on', () => {
    expect(explanationOf('http2 on;\nserver { listen 443 http2; }\nserver { listen 443; server_name a; }')).toEqual(moved({ add: 'none' }))
  })

  it('names the lines in the order of the configuration', () => {
    const plain = (name: string) => `server { listen 443; server_name ${name}; }`
    expect(explanationOf(`${plain('a')}\nserver { listen 443 http2; }\n${plain('b')}`)).toEqual(moved({ others: onLine(3, 5) }))
  })
})

describe('with included files', () => {
  const include = inHttp('include a.conf;\nserver { listen 443; server_name b; }')

  it('names the file of a server that is not in the file of the warning', () => {
    expect(answerOf({ [main]: include, 'a.conf': 'server { listen 443 http2; }' }).warningExplanation).toEqual(
      moved({ others: [{ line: 4, file: main }] }),
    )
  })

  it('names no file when everything is in the file of the warning', () => {
    const text = 'server { listen 443 http2; }\nserver { listen 443; server_name a; }'
    expect(answerOf({ [main]: inHttp('include a.conf;'), 'a.conf': text }).warningExplanation).toEqual(moved({ others: onLine(2) }))
  })

  it('names the file when the warnings are in two files', () => {
    const text = `${include.slice(0, -2)}server { listen 444 http2; }\n}\n`
    expect(answerOf({ [main]: text, 'a.conf': 'server { listen 443 http2; }' }).warningExplanation).toEqual(
      moved({ count: 2, servers: 2, others: [{ line: 4, file: main }] }),
    )
  })

  it('takes a listen that two servers include', () => {
    const text = inHttp('server { include a.conf; server_name a; }\nserver { include a.conf; http2 on; }')
    expect(answerOf({ [main]: text, 'a.conf': 'listen 443 http2;' }).warningExplanation).toEqual(
      moved({ count: 2, servers: 2, add: 'some' }),
    )
  })

  it('reads the rest when a file was not given', () => {
    expect(explanationOf('include gone.conf;\nserver { listen 443 http2; }')).toEqual(moved())
  })
})

it('explains a listen over several lines, whose warning is moved to its last line', () => {
  const answer = answerOf(inHttp('server {\nlisten\n443\nhttp2;\n}'))
  expect(answer.warnings.map((w) => w.line)).toEqual([6])
  expect(answer.warningExplanation).toEqual(moved())
})

it('explains the warning of a refused configuration next to its error', () => {
  const answer = answerOf(`${inHttp('server { listen 443 http2; }')}pid /a;\npid /a;\n`)
  expect(answer.error?.message).toBe('"pid" directive is duplicate')
  expect(answer.explanation?.kind).toBe('duplicate')
  expect(answer.warningExplanation).toEqual(moved())
})

it.each([
  { what: 'nginx 1.24, which does not warn', body: 'server { listen 443 http2; }', nginx: '1.24', warnings: 0 },
  { what: 'http2 on without http2 in listen', body: 'server { listen 443; http2 on; }', nginx: '1.30', warnings: 0 },
  { what: 'another warning alone', body: 'types { a/b c; d/e c; }', nginx: '1.30', warnings: 1 },
])('explains nothing: $what', ({ body, nginx, warnings }) => {
  const answer = answerOf(inHttp(body), nginx)
  expect(answer.warnings).toHaveLength(warnings)
  expect(answer).not.toHaveProperty('warningExplanation')
})

const conflict = (name: string, on = '0.0.0.0:80') => `conflicting server name "${name}" on ${on}, ignored`
const same = (names: string[], lines: number[], message = conflict(names[names.length - 1])): ConflictExplanation => ({
  kind: 'server-name',
  names,
  servers: onLine(...lines),
  message,
})
const serversWith = (...bodies: string[]) => bodies.map((body) => `server { ${body} }`).join('\n')

describe('which servers have the same name', () => {
  it.each<{ what: string; servers: string[]; explanations: ConflictExplanation[] }>([
    { what: 'two servers', servers: ['server_name a.test;', 'server_name a.test;'], explanations: [same(['a.test'], [3, 4])] },
    {
      what: 'three servers',
      servers: ['server_name a.test;', 'server_name a.test;', 'server_name a.test;'],
      explanations: [same(['a.test'], [3, 4, 5])],
    },
    {
      what: 'a later server with default_server',
      servers: ['listen 80; server_name a.test;', 'listen 80 default_server; server_name a.test;'],
      explanations: [same(['a.test'], [3, 4])],
    },
    {
      what: 'two ports',
      servers: ['listen 80; listen 443; server_name a.test;', 'listen 80; listen 443; server_name a.test;'],
      explanations: [same(['a.test'], [3, 4], conflict('a.test', '0.0.0.0:443'))],
    },
    {
      what: 'IPv4 and IPv6',
      servers: ['listen 80; listen [::]:80; server_name a.test;', 'listen 80; listen [::]:80; server_name a.test;'],
      explanations: [same(['a.test'], [3, 4], conflict('a.test', '[::]:80'))],
    },
    {
      what: 'a unix socket',
      servers: ['listen unix:/A.sock; server_name a.test;', 'listen unix:/A.sock; server_name a.test;'],
      explanations: [same(['a.test'], [3, 4], conflict('a.test', 'unix:/A.sock'))],
    },
    {
      what: 'no listen, and port 80',
      servers: ['server_name a.test;', 'listen *:80; server_name a.test;'],
      explanations: [same(['a.test'], [3, 4])],
    },
    {
      what: 'quic and ssl on one port',
      servers: Array.from(
        { length: 2 },
        () => 'ssl_certificate a; ssl_certificate_key a; listen 443 quic; listen 443 ssl; server_name a.test;',
      ),
      explanations: [same(['a.test'], [3, 4], conflict('a.test', '0.0.0.0:443'))],
    },
    {
      what: 'several names',
      servers: ['server_name a.test b.test;', 'server_name a.test; server_name b.test;'],
      explanations: [same(['a.test', 'b.test'], [3, 4])],
    },
    {
      what: 'one shared name, each with another',
      servers: ['server_name a.test b.test;', 'server_name c.test a.test;'],
      explanations: [same(['a.test'], [3, 4])],
    },
    {
      what: 'two names shared by other servers',
      servers: ['server_name a.test;', 'server_name a.test b.test;', 'server_name b.test;'],
      explanations: [same(['a.test'], [3, 4]), same(['b.test'], [4, 5])],
    },
    { what: 'upper case', servers: ['server_name A.Test;', 'server_name a.test;'], explanations: [same(['a.test'], [3, 4])] },
    {
      what: 'a name twice in the later server',
      servers: ['server_name a.test;', 'server_name a.test A.TEST;'],
      explanations: [same(['a.test'], [3, 4])],
    },
    {
      what: 'a wildcard at the start',
      servers: ['server_name *.a.test;', 'server_name *.a.test;'],
      explanations: [same(['*.a.test'], [3, 4])],
    },
    { what: 'a wildcard at the end', servers: ['server_name a.*;', 'server_name a.*;'], explanations: [same(['a.*'], [3, 4])] },
    { what: '.a.test twice', servers: ['server_name .a.test;', 'server_name .a.test;'], explanations: [same(['.a.test'], [3, 4])] },
    { what: '.a.test, then a.test', servers: ['server_name .a.test;', 'server_name a.test;'], explanations: [same(['a.test'], [3, 4])] },
    {
      what: 'a.test, then .a.test',
      servers: ['server_name a.test;', 'server_name .a.test;'],
      explanations: [same(['a.test'], [3, 4], conflict('.a.test'))],
    },
    {
      what: '*.a.test, then .a.test',
      servers: ['server_name *.a.test;', 'server_name .a.test;'],
      explanations: [same(['*.a.test'], [3, 4], conflict('.a.test'))],
    },
    { what: 'no server_name', servers: ['listen 80;', '', 'listen 80;'], explanations: [same([''], [3, 4, 5])] },
    { what: 'server_name _', servers: ['server_name _;', 'server_name _;'], explanations: [same(['_'], [3, 4])] },
    {
      what: 'no server_name, and a name',
      servers: ['', '', 'server_name a.test;', 'server_name a.test;'],
      explanations: [same([''], [3, 4]), same(['a.test'], [5, 6])],
    },
    {
      what: '_ next to a real name',
      servers: ['server_name _ a.test;', 'server_name _ a.test;'],
      explanations: [same(['a.test'], [3, 4])],
    },
    {
      what: '"" next to a real name',
      servers: ['server_name "" a.test;', 'server_name "" a.test;'],
      explanations: [same(['a.test'], [3, 4])],
    },
  ])('$what', ({ servers, explanations }) => {
    expect(answerOf(inHttp(serversWith(...servers))).conflictExplanations).toEqual(explanations)
  })

  it.each<{ what: string; servers: string[]; conflicts: number }>([
    { what: 'different ports', servers: ['listen 80; server_name a.test;', 'listen 81; server_name a.test;'], conflicts: 0 },
    { what: 'a specific address', servers: ['listen 80; server_name a.test;', 'listen 127.0.0.1:80; server_name a.test;'], conflicts: 0 },
    { what: 'a name twice in one server', servers: ['server_name a.test a.test;'], conflicts: 0 },
    { what: 'the same regex', servers: ['server_name ~a;', 'server_name ~a;'], conflicts: 0 },
    { what: 'a range of ports', servers: ['listen 80-82; server_name a.test;', 'listen 81; server_name a.test;'], conflicts: 1 },
    { what: '_ with different names', servers: ['server_name _ a.test;', 'server_name _ b.test;'], conflicts: 1 },
    { what: '"" with a name', servers: ['', 'server_name "" a.test;'], conflicts: 1 },
  ])('explains nothing: $what', ({ servers, conflicts }) => {
    const answer = answerOf(inHttp(serversWith(...servers)))
    expect(answer.conflicts).toHaveLength(conflicts)
    expect(answer).not.toHaveProperty('conflictExplanations')
  })

  it('names the files when a server is not in the file of http', () => {
    const text = inHttp('include a.conf;\nserver { server_name a.test; }')
    const [first, later] = [
      { line: 1, file: 'a.conf' },
      { line: 4, file: main },
    ]
    expect(answerOf({ [main]: text, 'a.conf': 'server { server_name a.test; }' }).conflictExplanations).toEqual([
      { ...same(['a.test'], []), servers: [first, later] },
    ])
  })

  it('names the file when both servers are in one included file', () => {
    const text = serversWith('server_name a.test;', 'server_name a.test;')
    expect(answerOf({ [main]: inHttp('include a.conf;'), 'a.conf': text }).conflictExplanations?.[0].servers).toEqual([
      { line: 1, file: 'a.conf' },
      { line: 2, file: 'a.conf' },
    ])
  })

  it('explains nothing when one file is included twice, as both servers are on the same line', () => {
    const answer = answerOf({ [main]: inHttp('include a.conf;\ninclude a.conf;'), 'a.conf': 'server { server_name a.test; }' })
    expect(answer.conflicts).toHaveLength(1)
    expect(answer).not.toHaveProperty('conflictExplanations')
  })

  it('explains http2 and the names at once', () => {
    const answer = answerOf(inHttp(serversWith('listen 443 http2; server_name a.test;', 'listen 443; server_name a.test;')))
    expect(answer.warningExplanation).toEqual(moved({ others: onLine(4) }))
    expect(answer.conflictExplanations).toEqual([same(['a.test'], [3, 4], conflict('a.test', '0.0.0.0:443'))])
  })

  it('explains the names of a refused configuration, whose conflicts are among its warnings', () => {
    const answer = answerOf(`${inHttp(serversWith('server_name a.test;', 'server_name a.test;'))}pid /a;\npid /a;\n`)
    expect(answer.error?.message).toBe('"pid" directive is duplicate')
    expect(answer.conflictExplanations).toEqual([same(['a.test'], [3, 4])])
  })
})
