import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { check, checkByEngine } from '../src/engine-node'
import type { SslExplanation } from '../src/explain-ssl'

const main = 'nginx.conf'
const WARNING = 'the "ssl" directive is deprecated, use the "listen ... ssl" directive instead'
const HTTP2 = 'the "listen ... http2" directive is deprecated, use the "http2" directive instead'
const CERTIFICATE = 'ssl_certificate a; ssl_certificate_key b;'
const httpOf = (body: string) => `events {}\nhttp {\n${CERTIFICATE}\n${body}\n}\n`
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const on = (line: number, file: string | null = null, written = 'ssl on;') => ({ line, file, written })
const off = (line: number, file: string | null = null) => on(line, file, 'ssl off;')
const to = (line: number, fixed: string, file: string | null = null) => ({ line, file, fixed })

type Fix = Pick<SslExplanation, 'lines' | 'listens'>
type Case = { what: string; given: string | Files; fix: Fix; warned?: Fix; inHttp?: boolean }

const explained: Case[] = [
  { what: 'one server', given: httpOf('server {\nlisten 443;\nssl on;\n}'), fix: { lines: [on(6)], listens: [to(5, 'listen 443 ssl;')] } },
  {
    what: 'two servers, one with ssl on listen',
    given: httpOf('server {\nlisten 443;\nssl on;\n}\nserver {\nlisten 444 ssl;\nssl on;\n}'),
    fix: { lines: [on(6), on(10)], listens: [to(5, 'listen 443 ssl;')] },
  },
  { what: 'ssl off', given: httpOf('server { listen 443; ssl off; }'), fix: { lines: [off(4)], listens: [] } },
  { what: 'ssl off without a listen', given: httpOf('server { ssl off; }'), fix: { lines: [off(4)], listens: [] } },
  {
    what: 'port 80 beside another listen',
    given: httpOf('server {\nlisten 80;\nlisten 443;\nssl on;\n}'),
    fix: { lines: [on(7)], listens: [to(6, 'listen 443 ssl;')] },
  },
  { what: 'only port 80', given: httpOf('server {\nlisten 80;\nssl on;\n}'), fix: { lines: [on(6)], listens: [to(5, 'listen 80 ssl;')] } },
  {
    what: 'only port 80, on two addresses',
    given: httpOf('server {\nlisten 80;\nlisten [::]:80;\nssl on;\n}'),
    fix: { lines: [on(7)], listens: [to(5, 'listen 80 ssl;'), to(6, 'listen [::]:80 ssl;')] },
  },
  {
    what: 'ssl on in http, with port 80 and with ssl off',
    given: httpOf('ssl on;\nserver { listen 443; }\nserver { listen 80; }\nserver { server_name a; }\nserver { listen 444; ssl off; }'),
    fix: { lines: [on(4), off(8)], listens: [to(5, 'listen 443 ssl;')] },
    inHttp: true,
  },
  { what: 'ssl on in http, with no listen to be seen', given: httpOf('ssl on;'), fix: { lines: [on(4)], listens: [] }, inHttp: true },
  {
    what: 'ssl off in http and on in the server',
    given: httpOf('server { listen 443; ssl on; }\nserver { listen 444; }\nssl off;'),
    fix: { lines: [on(4), off(6)], listens: [to(4, 'listen 443 ssl;')] },
  },
  {
    what: 'options',
    given: httpOf('server {\nlisten   443\tdefault_server http2;\nssl on;\n}'),
    fix: { lines: [on(6)], listens: [to(5, 'listen 443 ssl default_server http2;')] },
  },
  {
    what: 'IPv6',
    given: httpOf('server {\nlisten [::]:443 ipv6only=on;\nssl on;\n}'),
    fix: { lines: [on(6)], listens: [to(5, 'listen [::]:443 ssl ipv6only=on;')] },
  },
  {
    what: 'a unix socket',
    given: httpOf('server {\nlisten unix:/a;\nlisten 443;\nssl on;\n}'),
    fix: { lines: [on(7)], listens: [to(6, 'listen 443 ssl;')] },
  },
  {
    what: 'a range of ports',
    given: httpOf('server {\nlisten 8080-8082;\nlisten 80;\nssl on;\n}'),
    fix: { lines: [on(7)], listens: [to(5, 'listen 8080-8082 ssl;')] },
  },
  {
    what: 'quotes, capitals and lines',
    given: httpOf('server {\nlisten\n"443";\nssl  "ON";\n}'),
    fix: { lines: [on(7, null, 'ssl "ON";')], listens: [to(5, 'listen "443" ssl;')] },
  },
  {
    what: 'everything on one line',
    given: httpOf('server { listen 443; ssl on; } server { listen 444; ssl on; }').replaceAll('\n', ' '),
    fix: { lines: [on(1)], listens: [to(1, 'listen 443 ssl;'), to(1, 'listen 444 ssl;')] },
  },
  {
    what: 'a file given as bytes',
    given: { [main]: [...new TextEncoder().encode(httpOf('# あ\nserver { server_name あ; listen 443; ssl on; }'))] },
    fix: { lines: [on(5)], listens: [to(5, 'listen 443 ssl;')] },
  },
  {
    what: 'included files, one read twice',
    given: {
      [main]: httpOf('server {\nlisten 443;\ninclude ssl.conf;\n}\nserver {\ninclude listen.conf;\ninclude ssl.conf;\n}'),
      'ssl.conf': '\nssl on;',
      'listen.conf': 'listen 444;',
    },
    fix: { lines: [on(2)], listens: [to(5, 'listen 443 ssl;', main), to(1, 'listen 444 ssl;', 'listen.conf')] },
    warned: { lines: [on(2, 'ssl.conf')], listens: [to(5, 'listen 443 ssl;', main), to(1, 'listen 444 ssl;', 'listen.conf')] },
  },
  {
    what: 'everything in one included file',
    given: { [main]: httpOf('include a.conf;'), 'a.conf': 'server {\nlisten 443;\nssl on;\n}' },
    fix: { lines: [on(3)], listens: [to(2, 'listen 443 ssl;')] },
  },
]

const SHARED = {
  [main]: httpOf('server { include listen.conf; ssl on; }\nserver { include listen.conf; server_name a; }'),
  'listen.conf': 'listen 443;',
}

describe.each(['1.18', '1.24'])('the warning at nginx %s', (nginx) => {
  it.each(explained)('is explained: $what', ({ given, fix, warned = fix, inHttp = false }) => {
    const { error, warnings, explanation, warningExplanation } = answerOf(given, nginx)
    expect([error, explanation]).toEqual([null, undefined])
    expect(new Set(warnings.map((m) => m.message))).toEqual(new Set([WARNING]))
    expect(warningExplanation).toEqual({ kind: 'ssl-on', removed: false, inHttp, ...warned })
  })

  it.each([
    { what: 'no listen', given: httpOf('server { ssl on; }') },
    { what: 'a listen shared with a server without ssl', given: SHARED },
    {
      what: 'a fix that nginx would refuse',
      given: `events {}\nhttp {\nserver { listen 443; }\nserver { listen 443; server_name a; ssl on; ${CERTIFICATE} }\n}\n`,
    },
  ])('is not explained: $what', ({ given }) => {
    const { error, warnings, warningExplanation } = answerOf(given, nginx)
    expect([error, warnings.map((m) => m.message), warningExplanation]).toEqual([null, [WARNING], undefined])
  })

  it('is not there for ssl on listen', () => {
    expect(answerOf(httpOf('server { listen 443 ssl; }'), nginx)).toMatchObject({ error: null, warnings: [] })
  })

  it('stays in its place among the other messages', () => {
    const body = 'server { listen 443; ssl on; server_name a; }\ntypes { a/b c; d/e c; }\nserver { listen 443; ssl on; server_name a; }'
    const { warnings, conflicts, warningExplanation, conflictExplanations } = answerOf(httpOf(body), nginx)
    expect(warnings).toEqual(check({ [main]: httpOf(body) }, main, nginx).warnings)
    expect([warnings.length, warnings.filter((m) => m.message === WARNING).length]).toEqual([3, 2])
    expect(conflicts).toHaveLength(1)
    expect(warningExplanation).toMatchObject({ kind: 'ssl-on', lines: [on(4), on(6)] })
    expect(conflictExplanations).toHaveLength(1)
  })
})

describe.each(['1.25', '1.30'])('the error at nginx %s', (nginx) => {
  it.each(explained)('is explained: $what', ({ given, fix, inHttp = false }) => {
    const { error, explanation } = answerOf(given, nginx)
    expect(error?.message).toBe('unknown directive "ssl"')
    expect(explanation).toEqual({ kind: 'ssl-on', removed: true, inHttp, ...fix })
  })

  it.each([
    { what: 'another value', given: httpOf('server { listen 443; ssl certificate x; }') },
    { what: 'ssl in mail', given: 'events {}\nmail { server { listen 993; ssl on; } }' },
  ])('is not explained: $what', ({ given }) => {
    const { error, explanation } = answerOf(given, nginx)
    expect([error?.message, explanation]).toEqual(['unknown directive "ssl"', undefined])
  })

  it.each<{ what: string; given: string | Files; line: number; more?: Partial<SslExplanation>; written?: string }>([
    {
      what: 'no listen',
      given: 'events {}\nhttp {\nserver {\nserver_name a.example;\nssl  on;\nlocation /a {}\n}\n}\n',
      line: 5,
      more: { add: 'listen 443 ssl;' },
    },
    {
      what: 'no listen beside a server that has one',
      given: httpOf('server { listen 443; ssl on; }\nserver { ssl on; }'),
      line: 4,
      more: { onListen: true },
    },
    { what: 'a listen shared with a server without ssl', given: SHARED, line: 4, more: { onListen: true } },
    {
      what: 'another value in another server',
      given: httpOf('server { listen 443; ssl on; }\nserver { listen 444; ssl certificate x; }'),
      line: 4,
      more: { onListen: true },
    },
    {
      what: 'ssl on listen already, and another value in another server',
      given: httpOf('server { listen 443 ssl; ssl on; }\nserver { listen 444; ssl certificate x; }'),
      line: 4,
    },
    {
      what: 'off, and another value in another server',
      given: httpOf('server { ssl off; }\nserver { listen 444; ssl certificate x; }'),
      line: 4,
      written: 'ssl off;',
    },
    {
      what: 'ssl in a location too',
      given: httpOf('server { listen 443; ssl on;\nlocation / { ssl on; } }'),
      line: 4,
      more: { onListen: true },
    },
  ])('is explained in words for its own server: $what', ({ given, line, more, written = 'ssl on;' }) => {
    const { error, explanation } = answerOf(given, nginx)
    expect(error).toEqual({ message: 'unknown directive "ssl"', file: main, line })
    expect(explanation).toEqual({ kind: 'ssl-on', removed: true, inHttp: false, lines: [on(line, null, written)], listens: [], ...more })
  })

  it('does not say to add a listen that may come after text that cannot be read', () => {
    const { error, explanation } = answerOf(httpOf('server {\nssl on;\nlocation / {\nindex "a;\n}\nlisten 443;\n}'), nginx)
    expect(error).not.toBeNull()
    expect(explanation).not.toMatchObject({ kind: 'ssl-on', add: 'listen 443 ssl;' })
  })

  it('leaves a listen with quic as it is', () => {
    expect(answerOf(httpOf('server {\nlisten 443 quic;\nlisten 443;\nssl on;\n}'), nginx).explanation).toMatchObject({
      listens: [to(6, 'listen 443 ssl;')],
    })
  })

  it('is explained beside the warning for http2 in listen', () => {
    const { warnings, explanation, warningExplanation } = answerOf(
      httpOf('server { listen 443 http2; }\nserver { listen 444; ssl on; }'),
      nginx,
    )
    expect(explanation).toMatchObject({ kind: 'ssl-on', lines: [on(5)], listens: [to(5, 'listen 444 ssl;')] })
    expect(warnings.map((m) => m.message)).toEqual([HTTP2])
    expect(warningExplanation?.kind).toBe('listen-http2')
  })
})
