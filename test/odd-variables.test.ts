import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`upstream b {\nserver 127.0.0.1:80;\n}\nserver {\n${body}\n}`)
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const unknown = (name: string) => ({ file: null, line: null, message: `unknown "${name}" variable` })
const bytes = (text: string) => [...new TextEncoder().encode(text)]
const tls = (certificate: string, key = '/a/b.key') => `ssl_certificate ${certificate};\nssl_certificate_key ${key};`

const READ = [
  'rewrite ^/a /b/@ last;',
  'return 200 @;',
  'set $x @;',
  'proxy_set_header X @;',
  'root /x/@;',
  'location / {\nproxy_pass http://b/@;\n}',
]
const at = (body: string, variable: string) => inServer(body.replace('@', () => variable))

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each(READ)('has no $0: %s', (body) => {
    for (const written of ['$0', '${0}']) {
      const answer = answerOf(at(body, written), nginx)
      expect(answer).toMatchObject({ error: unknown('0'), refused: true })
      expect(answer.explanation).toMatchObject({ kind: 'unknown-variable', written })
    }
  })

  it.each(READ)('has $1 to $9 without a regular expression: %s', (body) => {
    for (const written of ['$1', '$9']) expect(answerOf(at(body, written), nginx).error).toBeNull()
  })

  it.each(['if ($0) {\nreturn 403;\n}', 'if ($0 = a) {\nreturn 403;\n}'])('has no $0 in an if: %s', (body) => {
    expect(answerOf(inServer(body), nginx)).toMatchObject({ error: unknown('0'), explanation: { cause: 'zero', directive: 'if', line: 7 } })
  })

  it.each(['1', '9'])('takes no $%s directly in an if', (n) => {
    for (const test of [`$${n}`, `$${n} = a`]) {
      const answer = answerOf(inServer(`rewrite ^/(a) /$${n};\nif (${test}) {\nreturn 403;\n}`), nginx)
      expect(answer.error).toEqual(unknown(n))
      expect(answer.explanation).toEqual({
        kind: 'unknown-variable',
        written: `$${n}`,
        directive: 'if',
        line: 8,
        file: null,
        cause: 'in-if',
        suggestion: null,
      })
    }
  })

  it.each([
    { what: 'a regular expression', body: 'location ~ a$0 {\n}\nrewrite ^/a$0 /b last;\nif ($uri ~ "a$0") {\nreturn 403;\n}' },
    { what: 'a comment', body: '# $0\nroot /a;' },
    { what: 'a set of it', body: 'set $0 a;\nreturn 200 $0;' },
    { what: '$1 on the right of an if', body: 'if ($uri = $1) {\nreturn 403;\n}' },
    { what: '$1 put in a variable', body: 'set $x $1;\nif ($x) {\nreturn 403;\n}' },
  ])('accepts $what', ({ body }) => {
    expect(answerOf(inServer(body), nginx).error).toBeNull()
  })

  it('gives an error that is raised while reading before $0', () => {
    expect(answerOf(inServer('return 200 $0;\ngzip maybe;'), nginx).error).toMatchObject({ line: 8 })
    expect(answerOf(inServer('if ($1) {\nreturn 403;\n}\n...;'), nginx).error).toMatchObject({ line: 10 })
  })

  it.each([
    { rewrite: 'rewrite ^/a /b/$0 last;', cause: 'whole-match', suggestion: 'rewrite ^(/a) /b/$1 last;' },
    { rewrite: 'rewrite ^/a$ /b/$0;', cause: 'whole-match', suggestion: 'rewrite ^(/a)$ /b/$1;' },
    { rewrite: 'rewrite "^/a{2}$" "/b/${0}5" last;', cause: 'whole-match', suggestion: 'rewrite "^(/a{2})$" "/b/$15" last;' },
    { rewrite: 'rewrite /a\\$ /b$0$0;', cause: 'whole-match', suggestion: 'rewrite (/a\\$) /b$1$1;' },
    { rewrite: 'rewrite ^/(.*)$ /b/$0 last;', cause: 'whole-match', suggestion: null },
    { rewrite: 'rewrite ^/a|/c$ /b/$0 last;', cause: 'whole-match', suggestion: null },
    { rewrite: 'rewrite ^/a\n/b/$0 last;', cause: 'whole-match', suggestion: null },
    { rewrite: 'rewrite ^ /b$0 last;', cause: 'whole-match', suggestion: null },
    { rewrite: 'rewrite (/a) /b/$0 last;', cause: 'zero', suggestion: null },
    { rewrite: 'rewrite ^(/a)$ /b/$0 last;', cause: 'zero', suggestion: null },
  ])('tells how to use the whole match: $rewrite', ({ rewrite, cause, suggestion }) => {
    expect(answerOf(inServer(`${rewrite}\nreturn 200 $0;`), nginx).explanation).toEqual({
      kind: 'unknown-variable',
      written: rewrite.includes('${0}') ? '${0}' : '$0',
      directive: 'rewrite',
      line: 7,
      file: null,
      cause,
      suggestion,
    })
    expect(answerOf(inServer(suggestion ?? 'root /a;'), nginx).error).toBeNull()
  })

  it('finds $0 in an included file and in bytes', () => {
    const files = { [main]: inHttp('include a.conf;'), 'a.conf': bytes('server {\n# あ\nrewrite ^/あ /b/$0 last;\n}\n') }
    expect(answerOf(files, nginx)).toMatchObject({
      error: unknown('0'),
      explanation: { file: 'a.conf', line: 3, suggestion: 'rewrite ^(/あ) /b/$1 last;' },
    })
  })

  it.each([
    { what: 'the certificate', body: tls('$cert_path'), name: 'cert_path', directive: 'ssl_certificate', line: 7 },
    { what: 'the key', body: tls('/a/b.pem', '/a/$nope.key'), name: 'nope', directive: 'ssl_certificate_key', line: 8 },
    { what: 'braces', body: tls('/a/${nope}.pem'), name: 'nope', directive: 'ssl_certificate', line: 7 },
  ])('finds a variable that is defined nowhere in $what', ({ body, name, directive, line }) => {
    for (const given of [inServer(body), { [main]: bytes(inServer(body)) }])
      expect(answerOf(given, nginx)).toMatchObject({
        error: unknown(name),
        explanation: { kind: 'unknown-variable', cause: 'undefined', directive, line },
      })
  })

  it('finds it in a certificate of http that a server takes, and in an included file', () => {
    const http = (server: string) => inHttp(`${tls('$nope')}\nserver {\n${server}\n}`)
    expect(answerOf(http('listen 80;'), nginx).error).toEqual(unknown('nope'))
    expect(answerOf(http(tls('/a/b.pem')), nginx).error).toBeNull()
    const files = { [main]: inServer('include a.conf;'), 'a.conf': tls('$nope') }
    expect(answerOf(files, nginx)).toMatchObject({ error: unknown('nope'), explanation: { file: 'a.conf', line: 1 } })
  })

  it.each([
    { what: 'a variable of nginx', body: tls('/a/$ssl_server_name.pem', '/a/$ssl_server_name.key') },
    { what: 'one of set', body: `set $mine a;\n${tls('/a/$mine.pem')}` },
    { what: 'a header', body: tls('/a/$http_x.pem') },
    { what: 'a capture', body: tls('/a/$1.pem') },
    { what: 'no variable', body: tls('/a/b.pem') },
  ])('accepts a certificate with $what', ({ body }) => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer).toMatchObject({ error: null, refused: false, advice: [], warnings: [] })
  })

  it('leaves the variable of a certificate that a module may define', () => {
    const load = 'load_module modules/ngx_http_vts_module.so;\n'
    const answer = answerOf(`${load}${inServer(tls('$vts_a'))}`, nginx)
    expect(answer).toMatchObject({ error: null, variables: [{ name: 'vts_a', file: main, line: 8 }] })
    expect(answerOf(inServer(`set_by_lua $c "";\n${tls('$c')}`), nginx).error).toBeNull()
  })
})
