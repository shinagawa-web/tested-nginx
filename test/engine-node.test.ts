// The engine calls of the config check (#207), through src/engine-node.ts as the fake worker makes them.
import { type Files, type Message, directives, parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it, vi } from 'vitest'
import versions from '../data/versions.json'
import { checked } from '../src/checked'
import { filesOf } from '../src/config-check'
import { check, version } from '../src/engine-node'

const whole = (server: string) => ({ 'nginx.conf': `events {}\nhttp {\n${server}\n}\n` })
// The start log is not pinned: the page does not show it.
const none = { advice: [], start: expect.any(Array) as Message[], conflicts: [], ignored: [], notes: [], warnings: [], wrapped: false }
// What src/checked.ts adds to the engine's answer, for a text with no load_module and no geoip directive.
const noTree = { loaded: [], geoip: [], variables: [] }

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

it('refuses an unknown directive with an error, and a note for it', () => {
  expect(check(whole('server { no_such_directive on; }'), 'nginx.conf', '1.30')).toEqual({
    ...none,
    error: { file: 'nginx.conf', line: 3, message: 'unknown directive "no_such_directive"' },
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
    return { answer: checked({ check: asked, parse, directives }, read.files, read.main, nginx), asked: asked.mock.calls.length }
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
      expect(checked({ check, parse, directives }, { 'nginx.conf': main }, 'nginx.conf', '1.30').error).toEqual(
        at(2, '"server" directive is not allowed here'),
      )
  })
})

describe('what the tree of the configuration adds to the answer', () => {
  const main = 'nginx.conf'
  const files = whole('include a.conf;\ngeoip_country g.dat;')

  it('has every load_module and geoip directive, with an include that was not given read as empty', () => {
    const given = { ...files, [main]: `load_module x/a.so;\ninclude m.conf;\n${files[main]}`, 'm.conf': '\nload_module b.so;' }
    const answer = checked({ check, parse, directives }, given, main, '1.30')
    expect(answer).toMatchObject({
      error: null,
      loaded: ['x/a.so', 'b.so'],
      geoip: [{ name: 'geoip_country', file: main, line: 6 }],
      variables: [],
    })
    // The paths of load_module as written, not from /etc/nginx as the engine gives them.
    expect(answer.notes.map((n) => n.message)).toEqual([
      'include "a.conf" not read: file "a.conf" was not given',
      'not checked: file "g.dat" in "geoip_country" was not given',
      'not checked: file "x/a.so" in "load_module" was not given',
      'not checked: file "b.so" in "load_module" was not given',
    ])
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
      directives,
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
  const answerOf = (files: Record<string, string>) => checked({ check, parse, directives }, files, main, '1.30')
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
    const conf = 'log_format m $nope;'
    expect(answerOf(http(conf)).error).toMatchObject({ file: null, line: null })
    expect(answerOf(http(`${conf}\nbrotli yes;`)).error).toEqual(at(5, flag('brotli')))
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

  it("adds nothing to the engine's notes when the module is not loaded", () => {
    const files = whole('brotli yes;\nbrotli_types text/html;')
    expect(answerOf(files)).toMatchObject({ error: null, notes: check(files, main, '1.30').notes, warnings: [], refused: true, ...noTree })
  })
})

// The engine stops at a variable it does not know, so src/checked.ts defines those of a loaded module and asks again.
describe('the variables that a loaded module defines', () => {
  const main = 'nginx.conf'
  const load = (...files: string[]) => files.map((f) => `load_module modules/${f};`).join(' ')
  const GEOIP2 = 'ngx_http_geoip2_module.so'
  const VTS = 'ngx_http_vts_module.so'
  // nginx reads everything before it looks for the variables, and gives no place for one it does not know.
  const unknown = (name: string) => ({ file: null, line: null, message: `unknown "${name}" variable` })
  const yes = (line: number, file = main) => ({
    file,
    line,
    message: 'invalid value "yes" in "gzip" directive, it must be "on" or "off"',
  })
  const answerOf = (files: Parameters<typeof check>[0]) => checked({ check, parse, directives }, files, main, '1.30')
  const conf = (modules: string, blocks: string) => answerOf({ [main]: `${modules}\nevents {}\n${blocks}` })
  const geoip2 = 'geoip2 /a { $C default=x country iso_code; auto_reload 5m; }\n'

  it.each([
    { what: 'geoip2, in return', modules: load(GEOIP2), inside: `${geoip2}server { return 200 $c; }` },
    { what: 'geoip2, in log_format', modules: load(GEOIP2), inside: `${geoip2}log_format m $c;` },
    { what: 'geoip2, in map', modules: load(GEOIP2), inside: `${geoip2}map $c $d { a b; }` },
    { what: 'js_var', modules: load('ngx_http_js_module.so'), inside: 'js_var $c;\nserver { return 200 $c; }' },
    {
      what: 'js_var in a location',
      modules: load('ngx_http_js_module.so'),
      inside: 'server { location / { js_var $c; } }\nlog_format m $c;',
    },
    { what: 'brotli', modules: load('ngx_http_brotli_filter_module.so'), inside: '\nlog_format m $brotli_ratio;' },
  ])('are known, and the rest is checked: $what', ({ modules, inside }) => {
    const answer = conf(modules, `http {\n${inside}\n}`)
    expect(answer).toMatchObject({ error: null, variables: [], warnings: [], conflicts: [], advice: [], ignored: [] })
    // Nothing of the added definition: every note is one of the text without the variable's use.
    expect(answer.notes).toEqual(conf(modules, `http {\n${inside.split('\n')[0]}\n}`).notes)
    expect(conf(modules, `http {\n${inside}\ngzip yes;\n}`).error).toEqual(yes(6))
    expect(conf('', `http {\n${inside}\n}`).error?.message).toMatch(/^unknown "(c|brotli_ratio)" variable$/)
  })

  it('are known in stream', () => {
    const js = load('ngx_stream_js_module.so')
    for (const d of ['js_set $v a.b;', 'js_var $v;'])
      expect(conf(js, `stream {\n${d}\nserver { listen 1; return $v; }\n}`)).toMatchObject({ error: null, variables: [] })
    const own = 'stream {\ngeoip2 /a { $c country; }\nmap $c $d { a b; }\n}'
    expect(conf(load('ngx_stream_geoip2_module.so'), own).error).toBeNull()
  })

  it.each([
    { what: 'defined in http, used in stream', http: geoip2, stream: 'server { listen 1; return $c; }', error: unknown('c') },
    { what: 'defined in stream, used in http', http: 'log_format m $c;', stream: geoip2, error: unknown('c') },
    { what: 'used in a map of stream', http: geoip2, stream: 'map $c $d { a b; }', error: unknown('c') },
  ])('are apart for http and stream: $what', ({ http, stream, error }) => {
    const modules = load(GEOIP2, 'ngx_stream_geoip2_module.so')
    expect(conf(modules, `http {\n${http.trim()}\n}\nstream {\n${stream}\n}`)).toMatchObject({ error, variables: [] })
  })

  it('need the module file of their own block', () => {
    expect(conf(load('ngx_stream_geoip2_module.so'), `http {\n${geoip2}log_format m $c;\n}`).error).toEqual(unknown('c'))
  })

  it('may be any when a module this site does not know is loaded, each listed once', () => {
    const inside = 'log_format a $Vts_x;\nlog_format b $vts_x$vts_y;\nmap $vts_z $d { a b; }\ngzip on;'
    // No place for what a map uses.
    const variables = [
      { name: 'vts_z', file: null, line: null },
      { name: 'vts_x', file: main, line: 4 },
      { name: 'vts_y', file: main, line: 5 },
    ]
    expect(conf(load(VTS), `http {\n${inside}\n}`)).toMatchObject({ error: null, variables })
    // Another error leads: the variables are listed once it is fixed.
    expect(conf(load(VTS), `http {\n${inside.replace('on', 'yes')}\n}`)).toMatchObject({ error: yes(7), variables: [] })
    const both = 'http {\nlog_format a $x;\n}\nstream {\nlog_format a $x;\n}'
    expect(conf(load(VTS), both)).toMatchObject({ error: null, variables: [{ name: 'x', file: main, line: 4 }] })
    // The variables of a module this site knows are not listed.
    expect(conf(load(VTS, GEOIP2), `http {\n${geoip2}map $c $d { a b; }\n}\nstream {}`)).toMatchObject({ error: null, variables: [] })
  })

  it('leave a misspelled one refused', () => {
    expect(conf(load('ngx_http_js_module.so'), 'http {\njs_var $v;\nlog_format m $v$urii;\n}')).toMatchObject({
      error: unknown('urii'),
      refused: true,
      variables: [],
    })
  })

  // A map would make nginx refuse these two as duplicates.
  it('leave map_hash_bucket_size and map_hash_max_size as they are', () => {
    const inside = 'map_hash_bucket_size 128;\nmap_hash_max_size 4096;\nlog_format m $x;'
    for (const block of ['http', 'stream']) expect(conf(load(VTS), `${block} {\n${inside}\n}`).error).toBeNull()
  })

  it.each([
    { what: 'http{', open: 'http{' },
    { what: 'the "{" on another line', open: 'http\n\n{' },
    { what: 'comments with "http {"', open: '# http {\nhttp # http {\n{ # {' },
    { what: 'after another block on its line', open: 'stream { log_format http "http {"; } http {' },
    { what: 'a quoted name', open: '"http" {' },
    { what: 'an apostrophe in Lua above', open: 'stream {\nserver { listen 1; content_by_lua_block {\n-- don\'t "\n} }\n}\nhttp {' },
  ])('find the block, and move no line: $what', ({ open }) => {
    const text = `${load(VTS)}\nevents {}\n${open}\nlog_format m $x;\n`
    const line = text.split('\n').length
    expect(conf(load(VTS), `${open}\nlog_format m $x;\n}`)).toMatchObject({ error: null, variables: [{ name: 'x', line: line - 1 }] })
    expect(conf(load(VTS), `${open}\nlog_format m $x;\ngzip yes;\n}`).error).toEqual(yes(line))
  })

  it('are known in a file of bytes, which keeps its other bytes', () => {
    const text = (gzip: string) => `${load(VTS)}\nevents {}\n# あ\nhttp {\nlog_format m "あ$x";\ngzip ${gzip};\n}`
    const forms = (s: string) => [new TextEncoder().encode(s), [...new TextEncoder().encode(s)], s]
    for (const file of forms(text('on')))
      expect(answerOf({ [main]: file })).toMatchObject({ error: null, variables: [{ name: 'x', file: main, line: 5 }] })
    for (const file of forms(text('yes'))) expect(answerOf({ [main]: file }).error).toEqual(yes(6))
  })

  it('are known in included files, with http in one too', () => {
    const files = {
      [main]: `${load(GEOIP2)}\nevents {}\ninclude h.conf;\n`,
      'h.conf': '# a\nhttp {\ninclude g.conf;\ninclude s.conf;\n}\n',
      'g.conf': geoip2,
    }
    expect(answerOf({ ...files, 's.conf': 'log_format m $c;\n' }).error).toBeNull()
    expect(answerOf({ ...files, 's.conf': 'log_format m $c;\ngzip yes;\n' }).error).toEqual(yes(2, 's.conf'))
  })

  it('leave the missing events block as the error', () => {
    const noEvents = { file: null, line: null, message: 'no "events" section in configuration' }
    const answer = answerOf({ [main]: `${load(VTS)}\nhttp {\nlog_format m $x;\n}\n` })
    expect(answer).toMatchObject({ error: noEvents, refused: true, variables: [{ name: 'x', file: main, line: 3 }] })
    expect(answerOf({ [main]: `${load(VTS)}\nlog_format m $x;\n` }).error?.message).toBe('"log_format" directive is not allowed here')
  })

  it('leave the order of the brotli errors as it is', () => {
    const modules = load(GEOIP2, 'ngx_http_brotli_filter_module.so')
    const brotli = { file: main, message: 'invalid value "yes" in "brotli" directive, it must be "on" or "off"' }
    expect(conf(modules, `http {\n${geoip2}log_format m $c;\nbrotli yes;\ngzip yes;\n}`).error).toEqual({ ...brotli, line: 6 })
    expect(conf(modules, `http {\n${geoip2}log_format m $c;\ngzip yes;\nbrotli yes;\n}`).error).toEqual(yes(6))
  })

  // Each is 50 checks, which take some seconds on the machines of the CI.
  it.each([
    { n: 49, error: null },
    { n: 50, error: unknown('x49') },
  ])('are followed up to a number of checks, then the error stays: $n', { timeout: 20_000 }, ({ n, error }) => {
    const formats = Array.from({ length: n }, (_, i) => `log_format m${i} $x${i};\n`).join('')
    expect(conf(load(VTS), `http {\n${formats}}`).error).toEqual(error)
  })

  it("keep the engine's error when parse gives no tree", () => {
    const broken = () => ({ error: { message: 'something else', file: null, line: null } })
    const files = { [main]: `${load(VTS)}\nevents {}\nhttp {\nlog_format m $x;\n}` }
    expect(checked({ check, parse: broken, directives }, files, main, '1.30')).toMatchObject({ error: unknown('x'), variables: [] })
  })
})

// Real nginx gives the line of the ";" or "{" that ends the values of a directive: 4142 configurations were run on 1.30.9.
// The lines here follow from that; these texts themselves were not run.
describe('the lines of what nginx says, for a directive over several lines', () => {
  const main = 'nginx.conf'
  const answerOf = (files: Files) => checked({ check, parse, directives }, files, main, '1.30')
  const flag = (name: string) => `invalid value "yes" in "${name}" directive, it must be "on" or "off"`
  const FILTER = 'load_module modules/ngx_http_brotli_filter_module.so;'

  // The body starts at line 3.
  it.each([
    { what: 'the ";" after the value', body: 'gzip\n  yes;', line: 4, message: flag('gzip') },
    { what: 'the ";" on its own line', body: 'gzip\n  yes\n;', line: 5, message: flag('gzip') },
    { what: 'a ";" in a comment and in quotes', body: 'log_format m # a;\n  "b;\n"\n  $status; gzip yes;', line: 6, message: flag('gzip') },
    { what: 'CRLF', body: 'gzip\r\n  yes\r\n;', line: 5, message: flag('gzip') },
    { what: 'the "{" of a block', body: 'server {\nlocation /a {}\nlocation\n/a\n{\n}\n}', line: 7, message: 'duplicate location "/a"' },
    { what: 'one line', body: 'gzip yes;\nlog_format m\na;', line: 3, message: flag('gzip') },
    // More than one directive on the line.
    { what: 'another one after it', body: 'gzip yes; log_format m a\nb;', line: 3, message: flag('gzip') },
    { what: 'another one before it', body: 'sendfile on; gzip\nyes;', line: 4, message: flag('gzip') },
    { what: 'a block opened before it', body: 'server { location / { proxy_pass\nfoo; } }', line: 4, message: 'invalid URL prefix' },
    {
      what: 'the block around it',
      body: 'server { listen 443\nssl; }',
      line: 3,
      message: 'no "ssl_certificate" is defined for the "listen ... ssl" directive',
    },
    // Not of a directive.
    { what: 'a "}" too many', body: '}\n} gzip\non;', line: 4, message: 'unexpected "}"' },
    { what: 'a "}" in place of the ";"', body: 'server {\nlisten\n80\n}', line: 6, message: 'unexpected "}"' },
    { what: 'the "}" of a block', body: 'upstream\nu {\n} log_format m\na;', line: 5, message: 'no servers are inside upstream' },
    {
      what: 'a parameter that is too long',
      body: `log_format m '${'x'.repeat(5000)}\n';`,
      line: 3,
      message: `too long parameter, probably missing terminating "'" character`,
    },
  ])('are those of nginx: $what', ({ body, line, message }) => {
    expect(answerOf(whole(body)).error).toEqual({ file: main, line, message })
  })

  it('are given for the end of the file as they were', () => {
    expect(answerOf({ [main]: 'events {}\nhttp { gzip\non;' }).error).toEqual({
      file: main,
      line: 3,
      message: 'unexpected end of file, expecting "}"',
    })
  })

  it('are given for warnings, each by its own directive', () => {
    const twice = (type: string, line: number) => ({ file: main, line, message: `duplicate MIME type "${type}"` })
    const { error, warnings } = answerOf(whole('gzip_types text/html; charset_types a/b\na/b;'))
    expect(error).toBeNull()
    expect(warnings).toEqual([twice('text/html', 3), twice('a/b', 4)])
  })

  it('are given for the brotli directives, and past the directives of modules', () => {
    const text = (inside: string) => ({ [main]: `${FILTER}\nevents {}\nhttp {\n${inside}\n}\n` })
    expect(answerOf(text('brotli\nyes;')).error).toEqual({ file: main, line: 5, message: flag('brotli') })
    expect(answerOf(text('brotli_types\ntext/html\n;')).warnings).toEqual([
      { file: main, line: 6, message: 'duplicate MIME type "text/html"' },
    ])
    expect(answerOf(text('more_set_headers\n"A: b"; gzip\nyes;')).error).toEqual({ file: main, line: 6, message: flag('gzip') })
    // Which error comes first is still told by where the directives start.
    expect(answerOf(text('brotli\nyes; gzip yes;')).error).toEqual({ file: main, line: 5, message: flag('brotli') })
  })

  it('are given in an included file and in bytes', () => {
    const error = { file: 'a.conf', line: 3, message: flag('gzip') }
    const text = '# あ\ngzip\nyes;\n'
    const files = whole('include a.conf;')
    expect(answerOf({ ...files, 'a.conf': text }).error).toEqual(error)
    expect(answerOf({ ...files, 'a.conf': new TextEncoder().encode(text) }).error).toEqual(error)
    expect(answerOf({ ...files, 'a.conf': [...new TextEncoder().encode(text)] }).error).toEqual(error)
  })

  it('are not given for an error the page cannot judge, nor for notes', () => {
    expect(answerOf(whole('server { location ~\n"(?C1)a" { } }')).error).toMatchObject({ line: 3 })
    expect(answerOf(whole('foo_bar\n1;')).notes).toMatchObject([{ line: 3 }])
  })
})
