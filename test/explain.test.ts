import { directives, type Files, parse } from '@shinagawa-web/twinx-engine'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseToml } from 'smol-toml'
import { describe, expect, it, vi } from 'vitest'
import { checkView } from '../src/check-view'
import { checked } from '../src/checked'
import { filesOf } from '../src/config-check'
import { dumpOf, folderSamples, pasteFile, pasteSamples } from '../src/config-samples'
import { check, checkByEngine } from '../src/engine-node'
import type { Explanation } from '../src/explain'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inServer = (body: string) => `events {}\nhttp {\nserver {\n${body}\n}\n}\n`
const missing = (
  line: number,
  text: string,
  directive: string,
  next: [name: string, line: number] | null,
  fixed = `${text};`,
): Explanation => ({ kind: 'missing-semicolon', line, text, fixed, directive, next: next && { name: next[0], line: next[1] } })
const args = (name: string) => `invalid number of arguments in "${name}" directive`

describe.each(['1.18', '1.30'])('a missing ";" at nginx %s', (nginx) => {
  it.each<{ what: string; body: string; error: [number, string]; explanation: Explanation }>([
    {
      what: 'listen',
      body: 'listen 80\nserver_name a;',
      error: [5, 'invalid parameter "server_name"'],
      explanation: missing(4, 'listen 80', 'listen', ['server_name', 5]),
    },
    { what: 'root', body: 'root /a\nindex b;', error: [5, args('root')], explanation: missing(4, 'root /a', 'root', ['index', 5]) },
    { what: 'gzip', body: 'gzip on\nsendfile on;', error: [5, args('gzip')], explanation: missing(4, 'gzip on', 'gzip', ['sendfile', 5]) },
    {
      what: 'proxy_pass',
      body: 'location / {\nproxy_pass http://127.0.0.1\nproxy_set_header A b;\n}',
      error: [6, args('proxy_pass')],
      explanation: missing(5, 'proxy_pass http://127.0.0.1', 'proxy_pass', ['proxy_set_header', 6]),
    },
    {
      what: 'return',
      body: 'return 301 /a\nroot /b;',
      error: [5, args('return')],
      explanation: missing(4, 'return 301 /a', 'return', ['root', 5]),
    },
    {
      what: 'add_header',
      body: 'add_header A b\nroot /c;',
      error: [5, args('add_header')],
      explanation: missing(4, 'add_header A b', 'add_header', ['root', 5]),
    },
    { what: 'a "}" after it', body: 'root /a', error: [5, 'unexpected "}"'], explanation: missing(4, 'root /a', 'root', null) },
    {
      what: 'a block after it',
      body: 'root /a\nlocation / {\n}',
      error: [5, 'directive "root" is not terminated by ";"'],
      explanation: missing(4, 'root /a', 'root', ['location', 5]),
    },
    {
      what: 'a comment after the value, then blank lines and a comment',
      body: '  root /a # the files; all\n\n# more\n\tindex b;',
      error: [7, args('root')],
      explanation: missing(4, 'root /a', 'root', ['index', 7]),
    },
    {
      what: 'a comment before the "}"',
      body: 'root /a # x\n# y',
      error: [6, 'unexpected "}"'],
      explanation: missing(4, 'root /a', 'root', null),
    },
    { what: 'CRLF', body: 'root /a\r\nindex b;\r', error: [5, args('root')], explanation: missing(4, 'root /a', 'root', ['index', 5]) },
    {
      what: 'a directive over several lines',
      body: 'add_header A\n  "b c"\nroot /c;',
      error: [6, args('add_header')],
      explanation: missing(5, '"b c"', 'add_header', ['root', 6]),
    },
    {
      what: 'a line with more on it before',
      body: 'index b; root /a\ngzip on;',
      error: [5, args('root')],
      explanation: missing(4, 'index b; root /a', 'root', ['gzip', 5]),
    },
    {
      what: 'the "}" on the same line',
      body: 'location / { root /a } # x',
      error: [4, 'unexpected "}"'],
      explanation: missing(4, 'root /a', 'root', null, 'location / { root /a; } # x'),
    },
    {
      what: 'three in a row: the first',
      body: 'root /a\ngzip on\nsendfile on\nindex b;',
      error: [7, args('root')],
      explanation: missing(4, 'root /a', 'root', ['gzip', 5]),
    },
    {
      what: 'the flag of rewrite, which is a directive too',
      body: 'rewrite ^/a /b\nbreak\nlocation / {\n}',
      error: [6, 'directive "rewrite" is not terminated by ";"'],
      explanation: missing(5, 'break', 'rewrite', ['location', 6]),
    },
    {
      what: 'a directive of a module after it',
      body: 'root /a\ncontent_by_lua_block {\nngx.say("}")\n}',
      error: [5, 'directive "root" is not terminated by ";"'],
      explanation: missing(4, 'root /a', 'root', ['content_by_lua_block', 5]),
    },
  ])('is explained: $what', ({ body, error, explanation }) => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.error).toEqual({ file: main, line: error[0], message: error[1] })
    expect(answer.explanation).toEqual(explanation)
    expect(checkView(answer).why.explanation).toEqual(explanation)
  })

  it.each([
    { what: 'the end of the file', text: 'user nginx', explanation: missing(1, 'user nginx', 'user', null) },
    {
      what: 'the end of the file, in open blocks',
      text: 'events {}\nhttp {\nserver {\nroot /a\n',
      explanation: missing(4, 'root /a', 'root', null),
    },
    { what: 'an events block', text: 'error_log /a\nevents {}\n', explanation: missing(1, 'error_log /a', 'error_log', ['events', 2]) },
    {
      what: 'a main file with no events block',
      text: 'user nginx\nworker_processes 1;\n',
      explanation: missing(1, 'user nginx', 'user', ['worker_processes', 2]),
    },
  ])('is explained before $what', ({ text, explanation }) => {
    expect(answerOf(text, nginx).explanation).toEqual(explanation)
  })

  it.each([
    { what: 'the first of two', body: 'root /a\nindex b;\nlisten 80\nserver_name c;' },
    { what: 'another mistake after it', body: 'root /a\nindex b;\nno_args\n;\ngzip maybe;' },
    { what: 'an error nginx finds after it has read everything', body: 'listen 443 ssl;\nroot /a\nindex b;', line: 5 },
    { what: 'a "}" missing too', body: 'root /a\nindex b;\nlocation / {' },
  ])('is explained with two mistakes in the text: $what', ({ body, line = 4 }) => {
    expect(answerOf(inServer(body), nginx).explanation).toEqual(missing(line, 'root /a', 'root', ['index', line + 1]))
  })

  it.each([
    { what: 'a loaded module', load: 'load_module modules/ngx_http_brotli_filter_module.so;' },
    { what: 'a module that is not loaded', load: '' },
  ])('is explained after a directive of $what', ({ load }) => {
    expect(answerOf(`${load}\n${inServer('brotli on;\nroot /a\nindex b;')}`, nginx).explanation).toEqual(
      missing(6, 'root /a', 'root', ['index', 7]),
    )
  })

  it.each([
    { what: 'a log_format over lines', body: "}\nlog_format m '$remote_addr'\n  '$status';\nserver {\nlisten 80 bogus;" },
    { what: 'server names over lines', body: 'server_name a\n  b;\ngzip maybe;' },
    { what: 'types over lines', body: 'gzip_types text/css\n  text/xml;\ngzip maybe;' },
    { what: 'a cache path over lines, itself wrong', body: '}\nproxy_cache_path /a\n  levels=1:2\n  bogus=1;\nserver {' },
    { what: 'a value that is the name of a directive', body: 'listen 443 ssl\n  http2\n  bogus;' },
    { what: 'gzip of access_log', body: 'access_log /a combined\n  gzip\n  buffer=zz;' },
    { what: 'the flag of rewrite', body: 'rewrite ^/a /b\n  break\n  bogus;' },
    { what: 'a quoted value', body: 'root /a\n  "index";' },
    { what: 'a word that is no directive', body: 'root /a\n  bogus b;' },
    { what: 'too many values on one line', body: 'root /a index b;' },
    { what: 'a directive with no value', body: 'root\n}' },
    { what: 'a location with no "{"', body: 'location /\nroot /a;\n}' },
    { what: 'a server name that ends at the next ";"', body: 'server_name a\nroot /b;\ngzip maybe;' },
    { what: 'a second mistake in the directive read as a value', body: 'root /a\ngzip maybe;' },
  ])('is not taken for the cause of another error: $what', ({ body }) => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.error).not.toBeNull()
    expect(answer).not.toHaveProperty('explanation')
    expect(checkView(answer).why.explanation).toBeNull()
  })

  it('has no explanation when nginx accepts the text', () => {
    const answer = answerOf(inServer('server_name a\nroot /b;'), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('explanation')
  })
})

it('takes the names of the chosen version: http2 is a directive from 1.25.1', () => {
  const text = inServer('listen 443\nhttp2 on;')
  expect(answerOf(text, '1.24')).not.toHaveProperty('explanation')
  expect(answerOf(text, '1.30').explanation).toEqual(missing(4, 'listen 443', 'listen', ['http2', 5]))
})

it('explains the error of an included file, by the lines of that file', () => {
  const files = { [main]: 'events {}\nhttp {\ninclude a.conf;\n}\n', 'a.conf': 'server {\nroot /a\nindex b;\n}\n' }
  const answer = answerOf(files)
  expect(answer.error).toEqual({ file: 'a.conf', line: 3, message: args('root') })
  expect(answer.explanation).toEqual(missing(2, 'root /a', 'root', ['index', 3]))
  expect(answerOf({ ...files, 'a.conf': 'server {}\ngzip on' }).explanation).toEqual(missing(2, 'gzip on', 'gzip', null))
})

it('reads bytes, and gives their text', () => {
  const bytes = new TextEncoder().encode(inServer('# あ\nadd_header A "あ"\nroot /c;'))
  for (const given of [bytes, [...bytes]])
    expect(answerOf({ [main]: given }).explanation).toEqual(missing(5, 'add_header A "あ"', 'add_header', ['root', 6]))
})

describe('the checks it takes', () => {
  const asked = (text: string) => {
    const spy = vi.fn<typeof check>(check)
    const names = vi.fn<typeof directives>(directives)
    const answer = checked({ check: spy, parse, directives: names }, { [main]: text }, main, '1.30')
    return { explained: answer.explanation !== undefined, checks: spy.mock.calls.length, names: names.mock.calls.length }
  }
  it.each([
    { what: 'no error', body: 'listen 80;\nserver_name a\nb\nindex c;', explained: false, checks: 3, names: 1 },
    { what: 'an error on one line', body: 'listen 80 bogus;', explained: false, checks: 1, names: 0 },
    { what: 'a missing ";"', body: 'root /a\nindex b;', explained: true, checks: 3, names: 2 },
    { what: 'more places than it tries', body: `root /a${'\ngzip'.repeat(30)};`, explained: false, checks: 13, names: 2 },
  ])('$what', ({ body, explained, checks, names }) => {
    expect(asked(inServer(body))).toEqual({ explained, checks, names })
  })

  it("keeps the engine's answer when a check of the changed text breaks", () => {
    let calls = 0
    const once: typeof check = (...a) => {
      if (calls++ > 0) throw new Error('RuntimeError: unreachable')
      return check(...a)
    }
    const answer = checked({ check: once, parse, directives }, { [main]: inServer('root /a\nindex b;') }, main, '1.30')
    expect(answer.error?.message).toBe(args('root'))
    expect(answer).not.toHaveProperty('explanation')
  })
})

describe('the configurations of tests/ and of the samples', () => {
  const folder = fileURLToPath(new URL('../tests', import.meta.url))
  const cases = readdirSync(folder)
    .filter((name) => name.endsWith('.toml'))
    .flatMap((name) => {
      const read = parseToml(readFileSync(join(folder, name), 'utf8')) as { cases: Record<string, { config?: string }> }
      return Object.entries(read.cases).flatMap(([id, { config }]) => (config ? [{ name: `${name} ${id}`, config }] : []))
    })
  const samples = [
    ...folderSamples().map((name) => ({ name, config: dumpOf(name) })),
    ...pasteSamples().map((name) => ({ name, config: pasteFile(name) })),
  ]

  it.each(['1.18', '1.24', '1.30'])('explains only the ones with these mistakes at %s', (nginx) => {
    let refused = 0
    const explained: Record<string, string> = {}
    for (const { name, config } of [...cases, ...samples]) {
      const read = filesOf(config)
      if (!read) continue
      const answer = checkByEngine({ ...read, nginx })
      if (answer.error) refused++
      if (answer.explanation) explained[name] = answer.explanation.kind
    }
    expect(refused).toBeGreaterThan(0)
    expect(explained).toEqual({
      '03-unclosed-block': 'missing-brace',
      '05-listen-ssl-without-certificate': 'no-certificate',
      '13-directive-in-wrong-place': 'wrong-place',
      'd-nginx-T-with-error.txt': 'missing-semicolon',
      ...(nginx === '1.30'
        ? { '04-ssl-on-old-style': 'ssl-on', 'ssl-directive-removed.toml test': 'ssl-on' }
        : {
            'listen-quic.toml test': 'invalid-parameter',
            'upstream-keepalive-local.toml test': 'value-count',
            'upstream-resolver.toml test': 'wrong-place',
            'upstream-server-resolve.toml test': 'invalid-parameter',
          }),
    })
  })

  it('explains the right line when one ";" is taken out', () => {
    let explained = 0
    let refused = 0
    for (const config of new Set(cases.map((c) => c.config))) {
      if (answerOf(config).error) continue
      const lines = config.split('\n')
      lines.forEach((line, i) => {
        if (!line.endsWith(';')) return
        const { error, explanation } = answerOf(lines.with(i, line.slice(0, -1)).join('\n'))
        if (error) refused++
        if (!explanation) return
        explained++
        expect(explanation).toMatchObject({ line: i + 1, text: line.slice(0, -1).trim(), fixed: line.trim() })
      })
    }
    expect(explained).toBeGreaterThan(refused * 0.95)
  })
})
