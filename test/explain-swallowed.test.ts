import { directives, type Files, parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it, vi } from 'vitest'
import { checked } from '../src/checked'
import { check, checkByEngine } from '../src/engine-node'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const missing = (line: number, text: string, directive: string, next: [name: string, line: number], file?: string) => ({
  kind: 'missing-semicolon',
  line,
  text,
  fixed: `${text};`,
  directive,
  next: { name: next[0], line: next[1] },
  ...(file !== undefined && { file }),
})

const NO_CERTIFICATE = 'no "ssl_certificate" is defined for the "listen ... ssl" directive'
const NO_FORMAT = 'unknown log format "main"'
const PAIR = 'ssl_certificate /c.pem;\nssl_certificate_key /k.pem;'
const TLS = `server {\nlisten 443 ssl;\nserver_name a\n${PAIR}\n}`

describe.each(['1.18', '1.30'])('a missing ";" that causes an error elsewhere, at nginx %s', (nginx) => {
  it.each<{ what: string; given: string | Files; message: string; explanation: ReturnType<typeof missing> }>([
    {
      what: 'a certificate',
      given: inHttp(TLS),
      message: NO_CERTIFICATE,
      explanation: missing(5, 'server_name a', 'server_name', ['ssl_certificate', 6]),
    },
    {
      what: 'a key',
      given: inHttp('server {\nlisten 443 ssl;\nssl_certificate /c.pem;\nserver_name a\nssl_certificate_key /k.pem;\n}'),
      message: 'no "ssl_certificate_key" is defined for certificate "/c.pem"',
      explanation: missing(6, 'server_name a', 'server_name', ['ssl_certificate_key', 7]),
    },
    {
      what: 'a log format',
      given: inHttp('index a\nlog_format main a;\naccess_log /a main;'),
      message: NO_FORMAT,
      explanation: missing(3, 'index a', 'index', ['log_format', 4]),
    },
    {
      what: 'a cache zone',
      given: inHttp('index a\nproxy_cache_path /p keys_zone=a:10m;\nserver { proxy_cache a; }'),
      message: '"proxy_cache" zone "a" is unknown',
      explanation: missing(3, 'index a', 'index', ['proxy_cache_path', 4]),
    },
    {
      what: 'a zone of limit_req',
      given: inHttp('index a\nlimit_req_zone $binary_remote_addr zone=one:10m rate=1r/s;\nserver { limit_req zone=one; }'),
      message: 'zero size shared memory zone "one"',
      explanation: missing(3, 'index a', 'index', ['limit_req_zone', 4]),
    },
    {
      what: 'a variable',
      given: inHttp('server {\nindex a\nset $x 1;\nadd_header A $x;\n}'),
      message: 'unknown "x" variable',
      explanation: missing(4, 'index a', 'index', ['set', 5]),
    },
    {
      what: 'the server of an upstream',
      given: inHttp('upstream u {\nleast_conn\nserver 127.0.0.1;\n}'),
      message: 'invalid number of arguments in "least_conn" directive',
      explanation: missing(4, 'least_conn', 'least_conn', ['server', 5]),
    },
    {
      what: 'an upstream',
      given: inHttp('index a\nupstream u {\nserver 127.0.0.1;\n}\nserver { location / { proxy_pass http://u; } }'),
      message: 'directive "index" is not terminated by ";"',
      explanation: missing(3, 'index a', 'index', ['upstream', 4]),
    },
    {
      what: 'an error after it is left',
      given: inHttp('index a\nlog_format main a;\naccess_log /a main;\naccess_log /b other;'),
      message: NO_FORMAT,
      explanation: missing(3, 'index a', 'index', ['log_format', 4]),
    },
    {
      what: 'the first of two that would do',
      given: inHttp('index a\nlog_format main a;\nserver_names_hash_max_size 512;\nindex b\nlog_format main b;\naccess_log /a main;'),
      message: NO_FORMAT,
      explanation: missing(3, 'index a', 'index', ['log_format', 4]),
    },
    {
      what: 'in an included file, an error in the main one',
      given: { [main]: inHttp('include a.conf;\naccess_log /a main;'), 'a.conf': 'index a\nlog_format main a;\n' },
      message: NO_FORMAT,
      explanation: missing(1, 'index a', 'index', ['log_format', 2], 'a.conf'),
    },
    {
      what: 'in an included file, an error without a place',
      given: { [main]: inHttp('server {\ninclude a.conf;\nadd_header A $x;\n}'), 'a.conf': 'index a\nset $x 1;\n' },
      message: 'unknown "x" variable',
      explanation: missing(1, 'index a', 'index', ['set', 2], 'a.conf'),
    },
    {
      what: 'in the main file, an error in an included one',
      given: { [main]: inHttp('index a\nlog_format main a;\ninclude a.conf;'), 'a.conf': 'access_log /a main;\n' },
      message: NO_FORMAT,
      explanation: missing(3, 'index a', 'index', ['log_format', 4], main),
    },
    {
      what: 'both in an included file',
      given: { [main]: inHttp('include a.conf;'), 'a.conf': TLS },
      message: NO_CERTIFICATE,
      explanation: missing(3, 'server_name a', 'server_name', ['ssl_certificate', 4]),
    },
    {
      what: 'an include',
      given: { [main]: inHttp('index a\ninclude a.conf;\naccess_log /a main;'), 'a.conf': 'log_format main a;\n' },
      message: NO_FORMAT,
      explanation: missing(3, 'index a', 'index', ['include', 4]),
    },
  ])('is explained: $what', ({ given, message, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error?.message).toBe(message)
    expect(answer.explanation).toEqual(explanation)
    expect(answer).not.toHaveProperty('silentSemicolons')
  })

  it.each([
    {
      given: 'client_max_body_size 1m\n...\nlog_format main a;',
      message: 'invalid number of arguments in "client_max_body_size" directive',
    },
    { given: 'access_log off;\nindex a\n...\nlog_format main a;\naccess_log /a main;', message: NO_FORMAT },
  ])('is not put after a line that stands for left-out settings: $message', ({ given, message }) => {
    const { error, explanation } = answerOf(inHttp(given), nginx)
    expect(error?.message).toBe(message)
    expect(explanation).toEqual({ kind: 'omitted', text: '...', line: inHttp(given).split('\n').indexOf('...') + 1, file: main })
  })

  it('is explained in a server, and the one that is not the cause stays an advice', () => {
    const answer = answerOf(inHttp(`server {\nindex a\nroot /b;\nlisten 443 ssl;\nserver_name a\n${PAIR}\n}`), nginx)
    expect(answer.error?.message).toBe(NO_CERTIFICATE)
    expect(answer.explanation).toEqual(missing(7, 'server_name a', 'server_name', ['ssl_certificate', 8]))
    expect(answer.silentSemicolons?.map(({ line }) => line)).toEqual([4])
  })

  it('is explained for the first of two servers with the same mistake', () => {
    const answer = answerOf(inHttp(`${TLS}\n${TLS.replace('443', '8443')}`), nginx)
    expect(answer.error).toEqual({ message: NO_CERTIFICATE, file: main, line: 3 })
    expect(answer.explanation).toEqual(missing(5, 'server_name a', 'server_name', ['ssl_certificate', 6]))
  })

  it('is not the cause of an error that stays with the ";"', () => {
    const answer = answerOf(inHttp('access_log /a main;\nindex a\nlog_format main a;'), nginx)
    expect(answer.error?.message).toBe(NO_FORMAT)
    expect(answer).not.toHaveProperty('explanation')
    expect(answer.silentSemicolons?.map(({ line }) => line)).toEqual([4])
  })

  it('leaves an error elsewhere its own explanation', () => {
    const answer = answerOf(inHttp('server {\nindex a.html\nroot /a;\n}\nserver { access_log /a main; }'), nginx)
    expect(answer.explanation).toMatchObject({ kind: 'undefined-name', name: 'main' })
    expect(answer.silentSemicolons?.map(({ line }) => line)).toEqual([4])
  })

  it.each<{ what: string; given: string | Files; kind: string }>([
    {
      what: 'the directive it swallows is there already',
      given: inHttp('server {\nindex a\nroot /b;\nroot /c;\nlisten 443 ssl;\n}'),
      kind: 'no-certificate',
    },
    { what: 'the directive it swallows is wrong', given: inHttp('server {\nindex a\nroot;\nlisten 443 ssl;\n}'), kind: 'no-certificate' },
    {
      what: 'the directive it swallows asks for another zone',
      given: inHttp('server {\nindex a\nlimit_req zone=two;\nlimit_req zone=one;\n}'),
      kind: 'undefined-name',
    },
    {
      what: 'the directive it swallows makes an error in its server',
      given: inHttp('server {\nserver_name a\nlisten 443 ssl;\n}\nserver { listen 8443 ssl; }'),
      kind: 'no-certificate',
    },
    {
      what: 'the certificate it swallows has no key, in another server',
      given: inHttp('server {\nlisten 443 ssl;\nindex a\nroot /c;\n}\nserver {\nserver_name b\nssl_certificate /c.pem;\nlisten 80;\n}'),
      kind: 'no-certificate',
    },
    {
      what: 'the file it swallows has an error',
      given: { [main]: inHttp('index a\ninclude a.conf;\naccess_log /a main;'), 'a.conf': 'gzip maybe;\n' },
      kind: 'undefined-name',
    },
    {
      what: 'nothing includes its file',
      given: { [main]: inHttp('access_log /a main;'), 'a.conf': 'index a\nlog_format main a;\n' },
      kind: 'undefined-name',
    },
  ])('is not taken for the cause where $what', ({ given, kind }) => {
    expect(answerOf(given, nginx).explanation?.kind).toBe(kind)
  })
})

it('explains the one after the line of the error, past a list', () => {
  const answer = answerOf(inHttp(`server {\nlisten 443 ssl;\nindex a\nindex b;\nserver_name a\n${PAIR}\n}`), '1.30')
  expect(answer.error?.line).toBe(3)
  expect(answer.explanation).toEqual(missing(7, 'server_name a', 'server_name', ['ssl_certificate', 8]))
})

it('reads bytes, and gives their text', () => {
  const bytes = new TextEncoder().encode(inHttp('index "あ"\nlog_format main a;\naccess_log /a main;'))
  for (const given of [bytes, [...bytes]])
    expect(answerOf({ [main]: given }, '1.30').explanation).toEqual(missing(3, 'index "あ"', 'index', ['log_format', 4]))
})

it('keeps to a number of checks, the nearest line before the error first', () => {
  const others = 'server {\nindex a\nroot /b;\n}\n'.repeat(30)
  const spy = vi.fn<typeof check>(check)
  const text = inHttp(`${others}index a\nlog_format main a;\naccess_log /a main;`)
  const answer = checked({ check: spy, parse, directives }, { [main]: text }, main, '1.30')
  expect(answer.explanation).toMatchObject({ kind: 'missing-semicolon', line: 123 })
  expect(spy.mock.calls.length).toBeLessThanOrEqual(45)
})
