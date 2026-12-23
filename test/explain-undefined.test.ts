import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { UndefinedExplanation } from '../src/explain-undefined'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })

const REQ = 'limit_req_zone $binary_remote_addr zone=one:10m rate=1r/s;'
const CONN = 'limit_conn_zone $binary_remote_addr zone=one:10m;'
const MAIN = `log_format main '$remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent "$http_referer" "$http_user_agent" "$http_x_forwarded_for"';`
const unknownFormat = (name: string) => `unknown log format "${name}"`
const zeroSize = (name: string) => `zero size shared memory zone "${name}"`

type More = Partial<UndefinedExplanation>
const undefinedName = (
  what: UndefinedExplanation['what'],
  directive: string,
  name: string,
  line: number,
  define: string,
  more: More = {},
): UndefinedExplanation => ({
  kind: 'undefined-name',
  what,
  name,
  directive,
  define,
  at: { line, file: null },
  later: null,
  similar: null,
  included: false,
  alone: false,
  ...more,
})
const format = (name: string, line: number, more: More = {}) =>
  undefinedName('log-format', 'access_log', name, line, MAIN.replace('main', name), { alone: true, ...more })
const cache = (directive: string, name: string, line: number, more: More = {}) =>
  undefinedName('cache-zone', directive, name, line, `${directive}_path /var/cache/nginx keys_zone=${name}:10m;`, more)
const req = (name: string, line: number, more: More = {}) =>
  undefinedName('limit-req', 'limit_req', name, line, `limit_req_zone $binary_remote_addr zone=${name}:10m rate=10r/s;`, more)
const conn = (name: string, line: number, more: More = {}) =>
  undefinedName('limit-conn', 'limit_conn', name, line, `limit_conn_zone $binary_remote_addr zone=${name}:10m;`, more)

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each<{ what: string; given: string | Files; line: number; file?: string; explanation: UndefinedExplanation }>([
    { what: 'no log_format', given: inHttp('access_log /a main;'), line: 3, explanation: format('main', 3) },
    { what: 'a name in quotes', given: inHttp('access_log /a "main";'), line: 3, explanation: format('main', 3) },
    { what: 'if= after the name', given: inHttp('access_log /a x if=$host;'), line: 3, explanation: format('x', 3, { alone: false }) },
    { what: 'buffer= after it', given: inHttp('access_log /a x buffer=1k;'), line: 3, explanation: format('x', 3, { alone: false }) },
    {
      what: 'two uses',
      given: inHttp('server {\naccess_log /a main;\naccess_log /b main;\n}'),
      line: 4,
      explanation: format('main', 4),
    },
    {
      what: 'a log_format that comes later',
      given: inHttp('access_log /a main;\nlog_format main a;'),
      line: 3,
      explanation: format('main', 3, { later: { line: 4, file: null } }),
    },
    {
      what: 'a similar name, used twice',
      given: inHttp('log_format main a;\naccess_log /a mian;\naccess_log /b "mian";'),
      line: 4,
      explanation: format('mian', 4, { similar: 'main' }),
    },
    {
      what: 'a name similar to combined',
      given: inHttp('access_log /a combind;'),
      line: 3,
      explanation: format('combind', 3, { similar: 'combined' }),
    },
    {
      what: 'a similar name that comes later',
      given: inHttp('access_log /a mian;\nlog_format main a;'),
      line: 3,
      explanation: format('mian', 3),
    },
    {
      what: 'a log level',
      given: inHttp('log_format main a;\naccess_log /a warn;'),
      line: 4,
      explanation: format('warn', 4, { what: 'log-level' }),
    },
    {
      what: 'a log level with more after it',
      given: inHttp('access_log /a error buffer=1k;'),
      line: 3,
      explanation: format('error', 3, { what: 'log-level', alone: false }),
    },
    {
      what: 'an included file',
      given: { [main]: inHttp('include a.conf;'), 'a.conf': 'server {\naccess_log /a main;\n}\n' },
      line: 2,
      file: 'a.conf',
      explanation: format('main', 2, { at: { line: 2, file: 'a.conf' }, included: true }),
    },
    {
      what: 'an included file, with the log_format after the include',
      given: { [main]: inHttp('include a.conf;\nlog_format main a;'), 'a.conf': 'access_log /a main;\n' },
      line: 1,
      file: 'a.conf',
      explanation: format('main', 1, { at: { line: 1, file: 'a.conf' }, later: { line: 4, file: null }, included: true }),
    },
    {
      what: 'an included file with the log_format later in it',
      given: { [main]: inHttp('include a.conf;'), 'a.conf': 'access_log /a main;\nlog_format main a;\n' },
      line: 1,
      file: 'a.conf',
      explanation: format('main', 1, { at: { line: 1, file: 'a.conf' }, later: { line: 2, file: 'a.conf' } }),
    },
    { what: 'everything on one line', given: 'events {} http { server { access_log /a main; } }', line: 1, explanation: format('main', 1) },
  ])('explains an unknown log format: $what', ({ given, line, file = main, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ message: unknownFormat(explanation.name), file, line })
    expect(answer.explanation).toEqual(explanation)
  })

  it.each(['proxy_cache', 'fastcgi_cache', 'uwsgi_cache', 'scgi_cache'])('explains %s without a zone', (directive) => {
    const answer = answerOf(inHttp(`server {\nlocation / {\n${directive} a;\n}\n}`), nginx)
    expect(answer.error).toEqual({ message: `"${directive}" zone "a" is unknown`, file: main, line: 8 })
    expect(answer.explanation).toEqual(cache(directive, 'a', 5))
  })

  it.each<{ what: string; body: string; explanation: UndefinedExplanation }>([
    {
      what: 'a similar name defined after its use',
      body: 'proxy_cache stattic;\nserver { }\nproxy_cache_path /p keys_zone=static:10m;',
      explanation: cache('proxy_cache', 'stattic', 3, { similar: 'static' }),
    },
    {
      what: 'the usual path in use',
      body: 'proxy_cache_path /var/cache/nginx/ keys_zone=static:10m;\nserver { proxy_cache b; }',
      explanation: cache('proxy_cache', 'b', 4, { define: 'proxy_cache_path /var/cache/nginx-b keys_zone=b:10m;' }),
    },
  ])('explains an unknown cache zone: $what', ({ body, explanation }) => {
    const answer = answerOf(inHttp(body), nginx)
    expect(answer.error?.message).toBe(`"proxy_cache" zone "${explanation.name}" is unknown`)
    expect(answer.explanation).toEqual(explanation)
  })

  it.each<{ what: string; given: string | Files; explanation: UndefinedExplanation }>([
    { what: 'limit_req', given: inHttp('server {\nlimit_req zone=one burst=5;\n}'), explanation: req('one', 4) },
    { what: 'limit_req in quotes', given: inHttp('limit_req burst=5 "zone=one";'), explanation: req('one', 3) },
    { what: 'limit_conn', given: inHttp('limit_conn addr 1;'), explanation: conn('addr', 3) },
    { what: 'a cache in http without a server', given: inHttp('proxy_cache a;'), explanation: cache('proxy_cache', 'a', 3) },
    { what: 'two uses', given: inHttp('server { limit_req zone=one; }\nserver { limit_req zone=one; }'), explanation: req('one', 3) },
    {
      what: 'the name in other case, used twice',
      given: inHttp(`server { limit_req zone=One; }\nserver { limit_req "zone=One" burst=5; }\n${REQ}`),
      explanation: req('One', 3, { similar: 'one' }),
    },
    { what: 'a similar name of the other kind', given: inHttp(`${CONN}\nlimit_req zone=onee;`), explanation: req('onee', 4) },
    {
      what: 'an included file',
      given: { [main]: inHttp('include a.conf;'), 'a.conf': 'server {\nlimit_conn addr 1;\n}\n' },
      explanation: conn('addr', 1, { at: { line: 2, file: 'a.conf' } }),
    },
    { what: 'everything on one line', given: 'events {} http { limit_req zone=one; }', explanation: req('one', 1) },
  ])('explains a zone without a size: $what', ({ given, explanation }) => {
    const answer = answerOf(given, nginx)
    expect(answer.error).toEqual({ message: zeroSize(explanation.name), file: null, line: null })
    expect(answer.explanation).toEqual(explanation)
  })

  it.each([
    ['a zone of limit_conn_zone for limit_req', `${CONN}\nlimit_req zone=one;`, zeroSize('one')],
    ['a zone of limit_req_zone for limit_conn', `${REQ}\nlimit_conn one 1;`, zeroSize('one')],
    ['a misspelled limit_req_zone', `${REQ.replace('zone ', 'zon ')}\nlimit_req zone=one;`, zeroSize('one')],
    ['a misspelled log_format', 'log_formt main a;\naccess_log /a main;', unknownFormat('main')],
    ['a variable for a name', 'access_log /a $status;', unknownFormat('$status')],
    ['buffer= without a name', 'access_log /a buffer=1k;', unknownFormat('buffer=1k')],
    ['a zone of an upstream', 'upstream u { zone one; server 127.0.0.1; }', zeroSize('one')],
  ])('explains nothing: %s', (_, body, message) => {
    const answer = answerOf(inHttp(body), nginx)
    expect(answer.error?.message).toBe(message)
    expect(answer).not.toHaveProperty('explanation')
  })

  it('leaves a log_format after a missing ";" to the explanation of that', () => {
    const answer = answerOf(inHttp('index a\nlog_format main a;\naccess_log /a main;'), nginx)
    expect(answer.explanation).toMatchObject({ kind: 'missing-semicolon', line: 3, next: { name: 'log_format' } })
  })

  it('explains nothing in stream', () => {
    const answer = answerOf('events {}\nstream {\naccess_log /a main;\n}\n', nginx)
    expect(answer.error?.message).toBe(unknownFormat('main'))
    expect(answer).not.toHaveProperty('explanation')
  })

  it.each([
    ['a zone after its use', `limit_req zone=one;\n${REQ}`],
    ['a log_format in other case', 'log_format Main a;\naccess_log /a main;'],
    ['combined', 'access_log /a combined;'],
  ])('takes %s', (_, body) => {
    expect(answerOf(inHttp(body), nginx).error).toBeNull()
  })
})
