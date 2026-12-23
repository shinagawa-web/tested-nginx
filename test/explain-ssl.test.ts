import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { check, checkByEngine } from '../src/engine-node'
import type { SslExplanation } from '../src/explain-ssl'

const main = 'nginx.conf'
const WARNING = 'the "ssl" directive is deprecated, use the "listen ... ssl" directive instead'
const HTTP2 = 'the "listen ... http2" directive is deprecated, use the "http2" directive instead'
const CERTIFICATE = 'ssl_certificate a; ssl_certificate_key b;'
const inHttp = (body: string) => `events {}\nhttp {\n${CERTIFICATE}\n${body}\n}\n`
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const on = (line: number, file: string | null = null, written = 'ssl on;') => ({ line, file, written })
const off = (line: number, file: string | null = null) => on(line, file, 'ssl off;')
const to = (line: number, fixed: string, file: string | null = null) => ({ line, file, fixed })

type Fix = Pick<SslExplanation, 'lines' | 'listens'>
type Case = { what: string; given: string | Files; fix: Fix; warned?: Fix }

const explained: Case[] = [
  { what: 'one server', given: inHttp('server {\nlisten 443;\nssl on;\n}'), fix: { lines: [on(6)], listens: [to(5, 'listen 443 ssl;')] } },
  {
    what: 'two servers, one with ssl on listen',
    given: inHttp('server {\nlisten 443;\nssl on;\n}\nserver {\nlisten 444 ssl;\nssl on;\n}'),
    fix: { lines: [on(6), on(10)], listens: [to(5, 'listen 443 ssl;')] },
  },
  { what: 'ssl off', given: inHttp('server { listen 443; ssl off; }'), fix: { lines: [off(4)], listens: [] } },
  { what: 'ssl off without a listen', given: inHttp('server { ssl off; }'), fix: { lines: [off(4)], listens: [] } },
  {
    what: 'port 80 beside another listen',
    given: inHttp('server {\nlisten 80;\nlisten 443;\nssl on;\n}'),
    fix: { lines: [on(7)], listens: [to(6, 'listen 443 ssl;')] },
  },
  { what: 'only port 80', given: inHttp('server {\nlisten 80;\nssl on;\n}'), fix: { lines: [on(6)], listens: [to(5, 'listen 80 ssl;')] } },
  {
    what: 'only port 80, on two addresses',
    given: inHttp('server {\nlisten 80;\nlisten [::]:80;\nssl on;\n}'),
    fix: { lines: [on(7)], listens: [to(5, 'listen 80 ssl;'), to(6, 'listen [::]:80 ssl;')] },
  },
  {
    what: 'ssl on in http, with port 80 and with ssl off',
    given: inHttp('ssl on;\nserver { listen 443; }\nserver { listen 80; }\nserver { server_name a; }\nserver { listen 444; ssl off; }'),
    fix: { lines: [on(4), off(8)], listens: [to(5, 'listen 443 ssl;')] },
  },
  {
    what: 'ssl off in http and on in the server',
    given: inHttp('server { listen 443; ssl on; }\nserver { listen 444; }\nssl off;'),
    fix: { lines: [on(4), off(6)], listens: [to(4, 'listen 443 ssl;')] },
  },
  {
    what: 'options',
    given: inHttp('server {\nlisten   443\tdefault_server http2;\nssl on;\n}'),
    fix: { lines: [on(6)], listens: [to(5, 'listen 443 ssl default_server http2;')] },
  },
  {
    what: 'IPv6',
    given: inHttp('server {\nlisten [::]:443 ipv6only=on;\nssl on;\n}'),
    fix: { lines: [on(6)], listens: [to(5, 'listen [::]:443 ssl ipv6only=on;')] },
  },
  {
    what: 'a unix socket',
    given: inHttp('server {\nlisten unix:/a;\nlisten 443;\nssl on;\n}'),
    fix: { lines: [on(7)], listens: [to(6, 'listen 443 ssl;')] },
  },
  {
    what: 'a range of ports',
    given: inHttp('server {\nlisten 8080-8082;\nlisten 80;\nssl on;\n}'),
    fix: { lines: [on(7)], listens: [to(5, 'listen 8080-8082 ssl;')] },
  },
  {
    what: 'quotes, capitals and lines',
    given: inHttp('server {\nlisten\n"443";\nssl  "ON";\n}'),
    fix: { lines: [on(7, null, 'ssl "ON";')], listens: [to(5, 'listen "443" ssl;')] },
  },
  {
    what: 'everything on one line',
    given: inHttp('server { listen 443; ssl on; } server { listen 444; ssl on; }').replaceAll('\n', ' '),
    fix: { lines: [on(1)], listens: [to(1, 'listen 443 ssl;'), to(1, 'listen 444 ssl;')] },
  },
  {
    what: 'a file given as bytes',
    given: { [main]: [...new TextEncoder().encode(inHttp('# あ\nserver { server_name あ; listen 443; ssl on; }'))] },
    fix: { lines: [on(5)], listens: [to(5, 'listen 443 ssl;')] },
  },
  {
    what: 'included files, one read twice',
    given: {
      [main]: inHttp('server {\nlisten 443;\ninclude ssl.conf;\n}\nserver {\ninclude listen.conf;\ninclude ssl.conf;\n}'),
      'ssl.conf': '\nssl on;',
      'listen.conf': 'listen 444;',
    },
    fix: { lines: [on(2)], listens: [to(5, 'listen 443 ssl;', main), to(1, 'listen 444 ssl;', 'listen.conf')] },
    warned: { lines: [on(2, 'ssl.conf')], listens: [to(5, 'listen 443 ssl;', main), to(1, 'listen 444 ssl;', 'listen.conf')] },
  },
  {
    what: 'everything in one included file',
    given: { [main]: inHttp('include a.conf;'), 'a.conf': 'server {\nlisten 443;\nssl on;\n}' },
    fix: { lines: [on(3)], listens: [to(2, 'listen 443 ssl;')] },
  },
]

const SHARED = {
  [main]: inHttp('server { include listen.conf; ssl on; }\nserver { include listen.conf; server_name a; }'),
  'listen.conf': 'listen 443;',
}

describe.each(['1.18', '1.24'])('the warning at nginx %s', (nginx) => {
  it.each(explained)('is explained: $what', ({ given, fix, warned = fix }) => {
    const { error, warnings, explanation, warningExplanation } = answerOf(given, nginx)
    expect([error, explanation]).toEqual([null, undefined])
    expect(new Set(warnings.map((m) => m.message))).toEqual(new Set([WARNING]))
    expect(warningExplanation).toEqual({ kind: 'ssl-on', removed: false, ...warned })
  })

  it.each([
    { what: 'no listen', given: inHttp('server { ssl on; }') },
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
    expect(answerOf(inHttp('server { listen 443 ssl; }'), nginx)).toMatchObject({ error: null, warnings: [] })
  })

  it('stays in its place among the other messages', () => {
    const body = 'server { listen 443; ssl on; server_name a; }\ntypes { a/b c; d/e c; }\nserver { listen 443; ssl on; server_name a; }'
    const { warnings, conflicts, warningExplanation, conflictExplanations } = answerOf(inHttp(body), nginx)
    expect(warnings).toEqual(check({ [main]: inHttp(body) }, main, nginx).warnings)
    expect([warnings.length, warnings.filter((m) => m.message === WARNING).length]).toEqual([3, 2])
    expect(conflicts).toHaveLength(1)
    expect(warningExplanation).toMatchObject({ kind: 'ssl-on', lines: [on(4), on(6)] })
    expect(conflictExplanations).toHaveLength(1)
  })
})

describe.each(['1.25', '1.30'])('the error at nginx %s', (nginx) => {
  it.each(explained)('is explained: $what', ({ given, fix }) => {
    const { error, explanation } = answerOf(given, nginx)
    expect(error?.message).toBe('unknown directive "ssl"')
    expect(explanation).toEqual({ kind: 'ssl-on', removed: true, ...fix })
  })

  it.each([
    { what: 'another value', given: inHttp('server { listen 443; ssl certificate x; }') },
    { what: 'another value in another server', given: inHttp('server { listen 443; ssl on; }\nserver { listen 444; ssl certificate x; }') },
    { what: 'no listen', given: inHttp('server { ssl on; }') },
    { what: 'a listen shared with a server without ssl', given: SHARED },
    { what: 'ssl in mail', given: 'events {}\nmail { server { listen 993; ssl on; } }' },
    { what: 'ssl in a location too', given: inHttp('server { listen 443; ssl on;\nlocation / { ssl on; } }') },
  ])('is not explained: $what', ({ given }) => {
    const { error, explanation } = answerOf(given, nginx)
    expect([error?.message, explanation]).toEqual(['unknown directive "ssl"', undefined])
  })

  it('leaves a listen with quic as it is', () => {
    expect(answerOf(inHttp('server {\nlisten 443 quic;\nlisten 443;\nssl on;\n}'), nginx).explanation).toMatchObject({
      listens: [to(6, 'listen 443 ssl;')],
    })
  })

  it('is explained beside the warning for http2 in listen', () => {
    const { warnings, explanation, warningExplanation } = answerOf(
      inHttp('server { listen 443 http2; }\nserver { listen 444; ssl on; }'),
      nginx,
    )
    expect(explanation).toMatchObject({ kind: 'ssl-on', lines: [on(5)], listens: [to(5, 'listen 444 ssl;')] })
    expect(warnings.map((m) => m.message)).toEqual([HTTP2])
    expect(warningExplanation?.kind).toBe('listen-http2')
  })
})
