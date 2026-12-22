// The engine calls of the config check (#207), through src/engine-node.ts as the fake worker makes them.
import { parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it, vi } from 'vitest'
import versions from '../data/versions.json'
import { checked } from '../src/checked'
import { filesOf } from '../src/config-check'
import { check, version } from '../src/engine-node'

const whole = (server: string) => ({ 'nginx.conf': `events {}\nhttp {\n${server}\n}\n` })
const none = { advice: [], conflicts: [], ignored: [], notes: [], warnings: [], wrapped: false }
// What src/checked.ts adds to the engine's answer, for a text with no load_module and no geoip directive.
const noTree = { loaded: [], geoip: [] }

it('reads the nginx minors of data/versions.json', () => {
  expect(version().versions.map((v) => v.minor)).toEqual(versions)
})

// ssl was deprecated in 1.15.0 and removed in 1.25.1; the engine reads 1.25 as 1.25.5.
it('follows the chosen nginx version: ssl on is deprecated in 1.24 and gone in 1.25', () => {
  const files = whole('server { listen 443 ssl; ssl on; ssl_certificate a.crt; ssl_certificate_key a.key; }')
  const at = { file: 'nginx.conf', line: 3 }
  expect(check(files, 'nginx.conf', '1.24')).toEqual({
    ...none,
    error: null,
    notes: [
      { ...at, message: `"ssl on" is accepted by nginx; twinx's server does not run it` },
      { ...at, message: 'not checked: file "a.crt" in "ssl_certificate" was not given' },
      { ...at, message: 'not checked: file "a.key" in "ssl_certificate_key" was not given' },
    ],
    warnings: [{ ...at, message: 'the "ssl" directive is deprecated, use the "listen ... ssl" directive instead' }],
    refused: false,
  })
  expect(check(files, 'nginx.conf', '1.25')).toEqual({ ...none, error: { ...at, message: 'unknown directive "ssl"' }, refused: true })
})

it('refuses an unknown directive with a note, not an error', () => {
  expect(check(whole('server { no_such_directive on; }'), 'nginx.conf', '1.30')).toEqual({
    ...none,
    error: null,
    notes: [{ file: 'nginx.conf', line: 3, message: 'unknown directive "no_such_directive", perhaps from a third-party module' }],
    refused: true,
  })
})

// What the worker answers to a check (src/checked.ts), with the real engine: the text is judged as a whole
// nginx.conf, so a fragment is refused with nginx's error.
describe('a check of the text as pasted', () => {
  const checkOf = (text: string, nginx = '1.30') => {
    const read = filesOf(text)
    if (!read) throw new Error('nothing to check')
    const asked = vi.fn<typeof check>(check)
    return { answer: checked({ check: asked, parse }, read.files, read.main, nginx), asked: asked.mock.calls.length }
  }
  const at = (line: number, message: string) => ({ file: 'nginx.conf', line, message })
  const noEvents = { file: null, line: null, message: 'no "events" section in configuration' }

  it.each([
    { what: 'server only', text: 'server {\nlisten 80;\n}\n', line: 1, name: 'server' },
    { what: 'location only', text: 'location / {\n}\n', line: 1, name: 'location' },
    { what: 'upstream only', text: 'upstream a {\nserver 127.0.0.1:80;\n}\n', line: 1, name: 'upstream' },
    { what: 'a comment before and after, with no newline at the end', text: '# a\n\nserver {\n}\n# b', line: 3, name: 'server' },
  ])('refuses a fragment at its first directive: $what', ({ text, line, name }) => {
    for (const nginx of ['1.24', '1.30'])
      expect(checkOf(text, nginx).answer).toEqual({
        ...none,
        ...noTree,
        error: at(line, `"${name}" directive is not allowed here`),
        refused: true,
      })
  })

  it("has the engine's own words for a configuration with no events block", () => {
    expect(check({ 'nginx.conf': 'http {}\n' }, 'nginx.conf', '1.30')).toEqual({ ...none, error: noEvents, refused: true })
  })

  it.each([
    { what: 'user only', text: 'user nginx;\n', notes: ['not checked: user "nginx" and group "nginx" cannot be looked up here'] },
    {
      what: 'load_module only',
      text: 'load_module modules/x.so;\n',
      loaded: ['modules/x.so'],
      notes: ['not checked: file "modules/x.so" in "load_module" was not given'],
    },
    { what: 'a comment only', text: '# a', notes: [] },
    {
      what: 'a comment at the end with no newline',
      text: 'user nginx;\n# a',
      notes: ['not checked: user "nginx" and group "nginx" cannot be looked up here'],
    },
    { what: 'an include only', text: 'include a.conf;\n', notes: ['include "a.conf" not read: file "a.conf" was not given'] },
  ])('refuses a text with nothing wrong but the missing events block: $what', ({ text, notes, loaded = [] }) => {
    expect(checkOf(text).answer).toEqual({ ...none, ...noTree, loaded, error: noEvents, notes: notes.map((m) => at(1, m)), refused: true })
  })

  it('leaves an unknown directive alone as not in stock nginx, with no error', () => {
    expect(checkOf('foo_bar 1;\n').answer).toEqual({
      ...none,
      ...noTree,
      error: null,
      notes: [at(1, 'unknown directive "foo_bar", perhaps from a third-party module')],
      refused: true,
    })
  })

  it('names the file of an included fragment in nginx -T output', () => {
    const dump = '# configuration file /etc/nginx/nginx.conf:\ninclude a.conf;\n\n# configuration file /etc/nginx/a.conf:\nserver {\n}\n'
    expect(checkOf(dump).answer.error).toEqual({ file: '/etc/nginx/a.conf', line: 1, message: '"server" directive is not allowed here' })
  })

  it.each([
    { what: 'a syntax error', text: 'server {\nlisten 80;\n', error: at(3, 'unexpected end of file, expecting "}"') },
    { what: 'a whole nginx.conf', text: 'events {}\nhttp {\nserver {\nlisten 80;\n}\n}\n', error: null },
  ])("gives the engine's answer as it is, asked once: $what", ({ text, error }) => {
    const { answer, asked } = checkOf(text)
    expect(answer).toEqual({ ...check({ 'nginx.conf': text }, 'nginx.conf', '1.30'), ...noTree })
    expect(answer.error).toEqual(error)
    expect(asked).toBe(1)
  })

  it('takes the main file as bytes too', () => {
    const bytes = new TextEncoder().encode('# a\nserver {\n}')
    for (const main of [bytes, [...bytes]])
      expect(checked({ check, parse }, { 'nginx.conf': main }, 'nginx.conf', '1.30').error).toEqual(
        at(2, '"server" directive is not allowed here'),
      )
  })
})

describe('what the tree of the configuration adds to the answer', () => {
  const main = 'nginx.conf'
  const files = whole('include a.conf;\ngeoip_country g.dat;')

  it('has every load_module and geoip directive, with an include that was not given read as empty', () => {
    const given = { ...files, [main]: `load_module x/a.so;\ninclude m.conf;\n${files[main]}`, 'm.conf': '\nload_module b.so;' }
    const answer = checked({ check, parse }, given, main, '1.30')
    expect(answer).toEqual({
      ...check(given, main, '1.30'),
      loaded: ['x/a.so', 'b.so'],
      geoip: [{ name: 'geoip_country', file: main, line: 6 }],
    })
    expect(answer.notes.map((n) => n.message)).toContain('include "a.conf" not read: file "a.conf" was not given')
  })

  it.each([
    { what: 'gives an error', broken: () => ({ error: { message: 'something else', file: null, line: null } }) },
    {
      what: 'gives the same missing file again',
      broken: () => ({ error: { message: `file "${main}" was not given`, file: null, line: null } }),
    },
    {
      what: 'throws',
      broken: () => {
        throw new Error('RuntimeError: unreachable')
      },
    },
  ])("keeps the check's answer when parse $what", ({ broken }) => {
    const order: string[] = []
    const engine = {
      check: (...args: Parameters<typeof check>) => {
        order.push('check')
        return check(...args)
      },
      parse: () => {
        order.push('parse')
        return broken()
      },
    }
    expect(checked(engine, files, main, '1.30')).toEqual({ ...check(files, main, '1.30'), ...noTree })
    expect(order).toEqual(['check', 'parse'])
  })
})

// src/brotli.ts is compared with nginx in test/brotli.test.ts; here, which error of the two is the answer's.
describe('the brotli directives in the answer', () => {
  const FILTER = 'load_module modules/ngx_http_brotli_filter_module.so;\n'
  const main = 'nginx.conf'
  const at = (line: number, message: string, file = main) => ({ file, line, message })
  const flag = (name: string) => `invalid value "yes" in "${name}" directive, it must be "on" or "off"`
  const answerOf = (files: Record<string, string>) => checked({ check, parse }, files, main, '1.30')
  const http = (inside: string) => ({ [main]: `${FILTER}events {}\nhttp {\n${inside}\n}\n` })

  it.each([
    { what: 'no other error', inside: 'brotli yes;', error: at(4, flag('brotli')) },
    { what: 'before an error of the engine', inside: 'brotli yes;\ngzip yes;', error: at(4, flag('brotli')) },
    { what: 'after an error of the engine', inside: 'gzip yes;\nbrotli yes;', error: at(4, flag('gzip')) },
    { what: 'on the same line as one', inside: 'brotli yes; gzip yes;', error: at(4, flag('gzip')) },
    { what: 'in a block before one', inside: 'server {\nbrotli yes;\n}\ngzip yes;', error: at(5, flag('brotli')) },
    { what: 'after a block with one', inside: 'server {\ngzip yes;\n}\nbrotli yes;', error: at(5, flag('gzip')) },
    { what: 'before a missing setting', inside: 'brotli yes;\nserver {\nlisten 443 ssl;\n}', error: at(4, flag('brotli')) },
    { what: 'a syntax error after it', inside: 'brotli yes;\n}', error: at(6, 'unexpected "}"') },
  ])('gives the error nginx meets first: $what', ({ inside, error }) => {
    expect(answerOf(http(inside))).toMatchObject({ error, refused: true })
  })

  it('follows the includes for the order, not the line numbers', () => {
    const inA = { 'a.conf': '\n\n\n\n\n\n\n\nbrotli yes;\n' }
    expect(answerOf({ ...http('include a.conf;\ngzip yes;'), ...inA }).error).toEqual(at(9, flag('brotli'), 'a.conf'))
    expect(answerOf({ ...http('gzip yes;\ninclude a.conf;'), ...inA }).error).toEqual(at(4, flag('gzip')))
  })

  it('comes before an error that has no place', () => {
    const conf = 'server {\nlisten 443 ssl;\nssl_certificate a.crt;\nssl_certificate_key a.key;\nssl_conf_command ChainCAFile c.pem;\n}'
    expect(answerOf(http(conf)).error).toMatchObject({ file: null, line: null })
    expect(answerOf(http(`${conf}\nbrotli yes;`)).error).toEqual(at(10, flag('brotli')))
  })

  it('comes before the missing events block', () => {
    const noEvents = { file: null, line: null, message: 'no "events" section in configuration' }
    expect(answerOf({ [main]: `${FILTER}brotli on;\n` }).error).toEqual(at(2, '"brotli" directive is not allowed here'))
    expect(answerOf({ [main]: `${FILTER}http {\nbrotli yes;\n}\n` }).error).toEqual(at(3, flag('brotli')))
    expect(answerOf({ [main]: `${FILTER}http {\nbrotli on;\n}\n` }).error).toEqual(noEvents)
    expect(answerOf({ [main]: FILTER }).error).toEqual(noEvents)
  })

  it("adds its warnings to the engine's", () => {
    const answer = answerOf(http('gzip_types text/html;\nbrotli_types text/html;'))
    expect(answer.error).toBeNull()
    expect(answer.warnings).toEqual([4, 5].map((line) => at(line, 'duplicate MIME type "text/html"')))
  })

  it("leaves the engine's answer as it is when the module is not loaded", () => {
    const files = whole('brotli yes;\nbrotli_types text/html;')
    expect(answerOf(files)).toEqual({ ...check(files, main, '1.30'), ...noTree })
  })
})
