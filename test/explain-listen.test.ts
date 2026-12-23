import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { Explanation } from '../src/explain'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const servers = (...bodies: string[]) => inHttp(bodies.map((body) => `server { ${body} }`).join('\n'))
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })

type Duplicate = Extract<Explanation, { kind: 'duplicate-listen' }>
const again = (what: Duplicate['what'], line: number, earlier: number, more: Partial<Duplicate> = {}): Duplicate => ({
  kind: 'duplicate-listen',
  what,
  address: '0.0.0.0:80',
  line,
  file: main,
  earlier: { line: earlier, file: null },
  options: what === 'default' ? ['default_server'] : [],
  merge: false,
  ...more,
})
const messageOf = ({ what, address }: Duplicate) =>
  ({ default: 'a duplicate default server for', listen: 'a duplicate listen', options: 'duplicate listen options for' })[what] +
  ` ${address}`

const said = (given: string | Files, nginx: string) => {
  const { error, explanation } = answerOf(given, nginx)
  return { error, explanation }
}
const saying = (explanation: Duplicate) => ({
  error: { message: messageOf(explanation), file: explanation.file, line: explanation.line },
  explanation,
})

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string; explanation: Duplicate }>([
    ...[
      ['80', '*:80'],
      ['*:80', '0.0.0.0:80'],
      ['0.0.0.0', '80'],
    ].map(([a, b]) => ({
      what: `${a} and ${b}`,
      given: servers(`listen ${a} default_server;`, `listen ${b} default_server;`),
      explanation: again('default', 4, 3),
    })),
    {
      what: 'the old word on the later line',
      given: servers('listen 80 default_server;', 'listen 80 default;'),
      explanation: again('default', 4, 3, { options: ['default'] }),
    },
    {
      what: 'two default servers of IPv6',
      given: servers('listen 80 default_server; listen [::]:80 default_server;', 'listen [::] default_server;'),
      explanation: again('default', 4, 3, { address: '[::]:80' }),
    },
    {
      what: 'two default servers of a unix socket',
      given: servers('listen unix:/A default_server;', 'listen unix:/A default_server;'),
      explanation: again('default', 4, 3, { address: 'unix:/A' }),
    },
    {
      what: 'a server without listen, and one that is not the default',
      given: servers('root /a;', 'listen 80;', 'listen 80 default_server;', 'listen 80 default_server;'),
      explanation: again('default', 6, 5),
    },
    {
      what: 'three default servers',
      given: servers('listen 80 default_server;', 'listen 80 default_server;', 'listen 80 default_server;'),
      explanation: again('default', 4, 3),
    },
    {
      what: 'everything on one line',
      given: 'events {} http { server { listen 80 default_server; } server { listen 80 default_server; } }',
      explanation: again('default', 1, 1),
    },
    {
      what: 'the same listen twice',
      given: inHttp('server { listen 80; }\nserver {\nlisten 80;\nlisten *:80;\n}'),
      explanation: again('listen', 6, 5),
    },
    {
      what: 'the same listen three times',
      given: inHttp('server {\nlisten 80;\nlisten 80;\nlisten 80;\n}'),
      explanation: again('listen', 5, 4),
    },
    {
      what: 'the same listen twice, one with an option',
      given: inHttp('server {\nlisten [::]:80 ipv6only=on;\nlisten [::]:80;\n}'),
      explanation: again('listen', 5, 4, { address: '[::]:80', merge: true }),
    },
    {
      what: 'the same option',
      given: servers('listen 80;', 'listen [::]:80 ipv6only=on;', 'listen [::]:80 ipv6only=on;'),
      explanation: again('options', 5, 4, { address: '[::]:80', options: ['ipv6only=on'] }),
    },
    {
      what: 'one of the options of the earlier one',
      given: servers('listen 80 bind backlog=5;', 'listen 80 default_server backlog=5;'),
      explanation: again('options', 4, 3, { options: ['backlog=5'] }),
    },
    {
      what: 'other options',
      given: servers('listen 80 bind;', 'listen 80 reuseport so_keepalive=on;'),
      explanation: again('options', 4, 3, { options: ['reuseport', 'so_keepalive=on'], merge: true }),
    },
    {
      what: 'the same option with another value',
      given: servers('listen [::]:80 ipv6only=on;', 'listen [::]:80 ipv6only=off;'),
      explanation: again('options', 4, 3, { address: '[::]:80', options: ['ipv6only=off'], merge: true }),
    },
    {
      what: 'the same option and another default server',
      given: servers('listen 80 bind default_server;', 'listen 80 bind default_server;'),
      explanation: again('options', 4, 3, { options: ['bind'] }),
    },
  ])('explains $what', ({ given, explanation }) => {
    expect(said(given, nginx)).toEqual(saying(explanation))
  })

  it('reads quotes, and words over lines', () => {
    const { error, explanation } = answerOf(servers('listen "80" "default_server";', 'listen\n80\n"default_server";'), nginx)
    expect(error?.line).toBe(6)
    expect(explanation).toEqual(again('default', 4, 3))
  })

  it('names the file of the earlier listen', () => {
    const files = {
      [main]: inHttp('include a.conf;\ninclude b.conf;'),
      'a.conf': 'server {\nlisten 80 default_server;\n}\n',
      'b.conf': 'server { listen 80 default_server; }\n',
    }
    expect(said(files, nginx)).toEqual(saying(again('default', 1, 2, { file: 'b.conf', earlier: { line: 2, file: 'a.conf' } })))
  })

  it('reads bytes', () => {
    const given = inHttp('server { listen 80 bind; } # あ\nserver { listen 80 bind; }')
    expect(said({ [main]: [...new TextEncoder().encode(given)] }, nginx)).toEqual(saying(again('options', 4, 3, { options: ['bind'] })))
  })

  it.each<{ what: string; given: string | Files }>([
    {
      what: 'one listen, included twice',
      given: { [main]: servers('include a.conf;', 'include a.conf;'), 'a.conf': 'listen 80 default_server;' },
    },
    { what: 'an address written in another way', given: servers('listen [0::0]:80 bind;', 'listen [::]:80 bind;') },
    { what: 'a range of ports', given: servers('listen 80-82 default_server;', 'listen 81 default_server;') },
  ])('explains nothing: $what', ({ given }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error?.message).toMatch(/duplicate/)
    expect(answer).not.toHaveProperty('explanation')
  })

  it('takes one default server for each address', () => {
    expect(answerOf(servers('listen 80 default_server;', 'listen 127.0.0.1:80 default_server;'), nginx).error).toBeNull()
  })
})

it('keeps quic apart from tcp', () => {
  const listens = ['listen 443 default_server;', 'listen 443 quic default_server;', 'listen 443 quic default_server;']
  expect(said(servers(...listens), '1.30')).toEqual(saying(again('default', 5, 4, { address: '0.0.0.0:443' })))
  expect(said(servers('listen 443 quic; listen 443;\nlisten 443;'), '1.30')).toEqual(
    saying(again('listen', 4, 3, { address: '0.0.0.0:443' })),
  )
})

it('explains a listen of stream', () => {
  const stream = 'stream {\nserver {\nlisten 80 udp;\nlisten 80;\nlisten 80;\nreturn a;\n}\n}\n'
  expect(said(`events {}\n${stream}`, '1.30')).toEqual(saying(again('listen', 6, 5)))
})
