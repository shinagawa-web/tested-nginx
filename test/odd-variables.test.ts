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
const REFUSED = [
  ...READ,
  'location /a/ {\nalias /x/@;\n}',
  'add_header X @;',
  'try_files /@ =404;',
  'if ($uri = @) {\nreturn 403;\n}',
  tls('/a/@.pem'),
]
const inStream = (body: string) => `events {}\nstream {\n${body}\n}\n`
const PROTOCOLS = [
  { protocol: 'http', inside: inHttp },
  { protocol: 'stream', inside: inStream },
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

  it.each(REFUSED)('takes no number in braces and no name that starts with 0: %s', (body) => {
    const used = body.split('\n').findIndex((line) => line.includes('@'))
    const directive = /\w+/.exec(body.split('\n')[used])?.[0]
    for (const { written, name } of [
      { written: '${1}', name: '1' },
      { written: '${9}', name: '9' },
      { written: '${12}', name: '12' },
      { written: '${1a}', name: '1a' },
      { written: '${0a}', name: '0a' },
      { written: '$0a', name: '0a' },
      { written: '$00', name: '00' },
    ]) {
      const isCapture = /^[1-9]$/.test(name)
      const answer = answerOf(at(`rewrite ^/(a) /b;\n${body}`, written), nginx)
      expect(answer).toMatchObject({ error: unknown(name), refused: true })
      expect(answer.explanation).toEqual({
        kind: 'unknown-variable',
        written,
        directive,
        line: 8 + used,
        file: null,
        cause: isCapture ? 'braces' : 'zero',
        suggestion: isCapture ? `$${name}` : null,
      })
    }
  })

  it.each(REFUSED)('gives no error once ${1} is written as suggested: %s', (body) => {
    const { explanation } = answerOf(at(body, '${1}'), nginx)
    const suggestion = explanation?.kind === 'unknown-variable' ? explanation.suggestion : null
    expect(suggestion).toBe('$1')
    expect(answerOf(at(body, suggestion ?? ''), nginx).error).toBeNull()
  })

  it.each(REFUSED)('reads $1a and $10 as $1 and text: %s', (body) => {
    for (const written of ['$1a', '$10']) expect(answerOf(at(body, written), nginx).error).toBeNull()
  })

  it('takes no ${1} and no $0a as a value of map', () => {
    const map = (value: string) => inHttp(`map $uri $x {\n~(a) ${value};\n}`)
    expect(answerOf(map('${1}'), nginx).error).toEqual(unknown('1'))
    expect(answerOf(map('$0a'), nginx).error).toEqual(unknown('0a'))
    expect(answerOf(map('$1'), nginx).error).toBeNull()
  })

  describe.each(PROTOCOLS)('in $protocol', ({ inside }) => {
    it.each([
      { format: '"$1"', written: '$1', cause: 'in-log-format' },
      { format: '"${1}"', written: '${1}', cause: 'in-log-format' },
      { format: '"$12"', written: '$12', cause: 'in-log-format' },
      { format: '"${12}"', written: '${12}', cause: 'in-log-format' },
      { format: '"$1x"', written: '$1x', cause: 'in-log-format' },
      { format: 'escape=json "$2"', written: '$2', cause: 'in-log-format' },
      { format: '"$1 $nope"', written: '$1', cause: 'in-log-format' },
      { format: '"$nope $1"', written: '$nope', cause: 'undefined' },
      { format: '"$0"', written: '$0', cause: 'zero' },
      { format: '"$0a"', written: '$0a', cause: 'zero' },
      { format: '"${0a}"', written: '${0a}', cause: 'zero' },
    ])('takes no number in log_format: $format', ({ format, written, cause }) => {
      const answer = answerOf(inside(`log_format m ${format};`), nginx)
      expect(answer).toMatchObject({ error: unknown(written.replace(/[${}]/g, '')), refused: true })
      expect(answer.explanation).toEqual({
        kind: 'unknown-variable',
        written,
        directive: 'log_format',
        line: 3,
        file: null,
        cause,
        suggestion: null,
      })
    })
  })

  it('takes $1 but no ${1} in a return of stream', () => {
    const answer = (value: string) => answerOf(inStream(`server {\nlisten 1;\nreturn ${value};\n}`), nginx)
    expect(answer('${1}')).toMatchObject({ error: unknown('1'), explanation: { cause: 'braces', directive: 'return', line: 5 } })
    expect(answer('$1').error).toBeNull()
  })

  it.each([
    { what: '$0a that is set', text: inServer('set $0a b;\nreturn 200 $0a;') },
    { what: '${1} that is set', text: inServer('set $1 b;\nreturn 200 ${1};') },
    { what: '$1 in log_format that is set', text: inHttp('log_format m "$1";\nserver {\nset $1 b;\n}') },
    { what: '$1 in log_format that a map defines', text: inHttp('map $uri $1 {\na b;\n}\nlog_format m "$1";') },
    { what: '$0a in a regular expression', text: inServer('if ($uri ~ "a$0a") {\nreturn 403;\n}') },
    { what: '${1} in a regular expression', text: inServer('location ~ ^(a)${1} {\n}') },
  ])('accepts $what', ({ text }) => {
    expect(answerOf(text, nginx).error).toBeNull()
  })

  it.each([
    { what: 'two in a server', text: inServer('return 200 ${2};\nroot /$0a;'), name: '2' },
    { what: 'log_format before a server', text: inHttp('log_format m "$1";\nserver {\nreturn 200 ${2};\n}'), name: '1' },
    { what: 'an undefined one before', text: inServer('return 200 $nope;\nroot /${1};'), name: 'nope' },
    { what: 'an undefined one after', text: inServer('return 200 ${1};\nroot /$nope;'), name: '1' },
    { what: 'a certificate after', text: inServer(`return 200 \${2};\n${tls('/a/${1}.pem')}`), name: '2' },
    { what: 'an if with braces after', text: inServer('return 200 ${2};\nif (${1}) {\nreturn 403;\n}\nroot /$nope;'), name: '2' },
    { what: 'an if with braces before', text: inServer('if (${1}) {\nreturn 403;\n}\nreturn 200 ${2};'), name: '{1}' },
  ])('names the first that is read: $what', ({ text, name }) => {
    expect(answerOf(text, nginx)).toMatchObject({ error: unknown(name), refused: true })
  })

  it.each([
    { body: 'return 200 $1${1};', written: '${1}', cause: 'braces' },
    { body: 'if ($uri = $1${1}) {\nreturn 403;\n}', written: '${1}', cause: 'braces' },
    { body: 'if ($1 = ${1}) {\nreturn 403;\n}', written: '$1', cause: 'in-if' },
  ])('tells which one is refused: $body', ({ body, written, cause }) => {
    expect(answerOf(inServer(body), nginx)).toMatchObject({ error: unknown('1'), explanation: { written, cause, line: 7 } })
  })

  it.each([
    { variable: '$1a', name: '1a', cause: 'zero' },
    { variable: '$10', name: '10', cause: 'zero' },
    { variable: '$0a', name: '0a', cause: 'zero' },
    { variable: '${1}', name: '{1}', cause: 'in-if' },
    { variable: '${9}', name: '{9}', cause: 'in-if' },
  ])('takes no $variable as the variable of an if', ({ variable, name, cause }) => {
    for (const test of [variable, `${variable} = a`]) {
      const answer = answerOf(inServer(`return 200 $1a;\nif (${test}) {\nreturn 403;\n}`), nginx)
      expect(answer).toMatchObject({ error: unknown(name), refused: true })
      expect(answer.explanation).toEqual({
        kind: 'unknown-variable',
        written: variable,
        directive: 'if',
        line: 8,
        file: null,
        cause,
        suggestion: null,
      })
    }
  })

  it('takes no ${12} as the variable of an if', () => {
    for (const test of ['${12}', '${12} = a'])
      expect(answerOf(inServer(`if (${test}) {\nreturn 403;\n}`), nginx)).toMatchObject({ error: unknown('{12}'), refused: true })
  })

  it('finds ${1} of an if in an included file and in bytes', () => {
    const files = { [main]: inServer('include a.conf;'), 'a.conf': bytes('# あ\nif (${1}) {\nreturn 403;\n}\n') }
    expect(answerOf(files, nginx)).toMatchObject({
      error: unknown('{1}'),
      explanation: { file: 'a.conf', line: 2, written: '${1}', cause: 'in-if' },
    })
  })

  it('finds ${1} in an included file and in bytes', () => {
    const files = { [main]: inHttp('include a.conf;'), 'a.conf': bytes('server {\n# あ\nrewrite ^/(あ) /b/${1} last;\n}\n') }
    expect(answerOf(files, nginx)).toMatchObject({
      error: unknown('1'),
      explanation: { file: 'a.conf', line: 3, written: '${1}', cause: 'braces', suggestion: '$1' },
    })
  })

  it('gives an error that is raised while reading before ${1} and before $1 in log_format', () => {
    expect(answerOf(inServer('return 200 ${1};\ngzip maybe;'), nginx).error).toMatchObject({ line: 8 })
    expect(answerOf(inHttp('log_format m "$1";\ngzip maybe;'), nginx).error).toMatchObject({ line: 4 })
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
