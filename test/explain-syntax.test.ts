import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)
const bytes = (text: string) => new TextEncoder().encode(text)
const CIPHERS = 'ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:CHACHA2$'

type Case = [body: string, cause: string, line: number, value: string, fixed: string | null]

const cases: Case[] = [
  ['add_header A "b;', 'open-quote', 4, '"', 'add_header A "b";'],
  ["add_header A 'b;", 'open-quote', 4, "'", "add_header A 'b';"],
  ['add_header A "b;\nroot /x;\nadd_header B "c d";\nindex z;', 'open-quote', 4, '"', 'add_header A "b";'],
  ["add_header A 'b;\nadd_header B 'c d';", 'open-quote', 4, "'", "add_header A 'b';"],
  ['add_header A "b;\nset $b "";', 'open-quote', 4, '"', 'add_header A "b";'],
  ['add_header A "b;\nadd_header B " c";', 'open-quote', 4, '"', 'add_header A "b";'],
  ['add_header A "b c;', 'open-quote', 4, '"', 'add_header A "b c";'],
  ['add_header A "a #b;', 'open-quote', 4, '"', 'add_header A "a #b";'],
  ['add_header A "b; # c', 'open-quote', 4, '"', 'add_header A "b"; # c'],
  ['location / { add_header A "b; }', 'open-quote', 4, '"', 'location / { add_header A "b"; }'],
  ['add_header A "a\\"b;', 'open-quote', 4, '"', 'add_header A "a\\"b";'],
  ['add_header A "\u65e5\u672c;', 'open-quote', 4, '"', 'add_header A "\u65e5\u672c";'],
  ['root "/a\nindex "b";', 'open-quote', 4, '"', 'root "/a";'],
  ['location / {\nroot "/a\n}', 'open-quote', 5, '"', 'root "/a";'],
  ['return 200 "a\n  b\n  c;', 'open-quote', 4, '"', null],
  ['root "/a\nindex b;', 'open-quote', 4, '"', null],
  [`ssl_ciphers "${CIPHERS}\nroot /a;`, 'cut-line', 4, '"', null],
  [`ssl_ciphers "${CIPHERS}\nadd_header A "b";`, 'cut-line', 4, '"', null],
  [`ssl_ciphers ${CIPHERS}\nroot /a;`, 'cut-line', 4, '$', null],
  ['root /a;;', 'extra-semicolon', 4, ';', 'root /a;'],
  ['root /a;; # b', 'extra-semicolon', 4, ';', 'root /a; # b'],
  ['location / { };', 'extra-semicolon', 4, ';', null],
  ['location / {\n};', 'extra-semicolon', 5, ';', null],
  ['root /a;\n;', 'extra-semicolon', 5, ';', null],
  ['server_name {{ host }};', 'template', 4, '{{ host }}', null],
  ['server_name {{host}};', 'template', 4, '{{host}}', null],
  ['server_name {host};', 'template', 4, '{host}', null],
  ['server_name {a} www.{a};', 'template', 4, '{a}', null],
  ['root /a/{{x}}/b;', 'template', 4, '{{x}}', null],
  ['location {{ path }} { }', 'template', 4, '{{ path }}', null],
  ['location / { proxy_pass http://{{ a }}:{{ b }}/; }', 'template', 4, '{{ a }}', null],
  ['{{ body }}\nroot /a;', 'template', 4, '{{ body }}', null],
  ['{% if a %}\nroot /a;\n{% endif %}', 'template', 4, '{% if a %}', null],
  ['rewrite ^/([a-z]{2})/$ /x break;', 'regex-brace', 4, '^/([a-z]{2})/$', 'rewrite "^/([a-z]{2})/$" /x break;'],
  ['location ~ ^/[0-9]{4}$ { }', 'regex-brace', 4, '^/[0-9]{4}$', 'location ~ "^/[0-9]{4}$" { }'],
  ['location ~ ^/a{2,}/(\\d{1,3})$ {\nroot /a;\n}', 'regex-brace', 4, '^/a{2,}/(\\d{1,3})$', 'location ~ "^/a{2,}/(\\d{1,3})$" {'],
  ['location ~ ^/"a{2}$ { }', 'regex-brace', 4, '^/"a{2}$', "location ~ '^/\"a{2}$' { }"],
  ['if ($uri ~ ^/[0-9]{4}$) { return 404; }', 'regex-brace', 4, '^/[0-9]{4}$', 'if ($uri ~ "^/[0-9]{4}$") { return 404; }'],
  ['server_name ~^a{2}$ ~^b{3}$;', 'regex-brace', 4, '~^a{2}$', 'server_name "~^a{2}$" "~^b{3}$";'],
  ['gzip_disable ""msie6"";', 'after-quote', 4, 'msie6""', 'gzip_disable "msie6";'],
  ['add_header A "b"c;', 'after-quote', 4, 'c', null],
  ["add_header A 'it's';", 'after-quote', 4, "s'", 'add_header A "it\'s";'],
  ['rewrite "a"$ /x;', 'after-quote', 4, '$', 'rewrite "a$" /x;'],
  ['add_header A "b"";', 'after-quote', 4, '"', 'add_header A "b";'],
  ['root "/a"}', 'after-quote', 4, '}', 'root "/a";}'],
]

const said = ([, cause, line, value, fixed]: Case, file = main) => ({ kind: 'syntax', cause, line, file, value, fixed })
const LOG = ["log_format m '$uri '", "'$host '", "'$args';"]

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each(cases)('explains %j as %s', (...one) => {
    const [body] = one
    for (const given of [inServer(body), bytes(inServer(body))]) expect(answerOf({ [main]: given }, nginx).explanation).toEqual(said(one))
  })

  it.each(cases)('explains %j in an included file', (...one) => {
    const files = { [main]: inHttp('include a.conf;'), 'a.conf': `\n\nserver {\n${one[0]}\n}\n` }
    expect(answerOf(files, nginx).explanation).toEqual(said(one, 'a.conf'))
  })

  it.each(cases.filter(([, , , , fixed]) => fixed !== null))('takes %j once the line is changed', (...[body, , line, , fixed]) => {
    const lines = inServer(body).split('\n')
    lines[line - 1] = fixed ?? ''
    expect(answerOf(lines.join('\n'), nginx).explanation?.kind).not.toBe('syntax')
  })

  it('explains a map entry', () => {
    expect(answerOf(inHttp('map $uri $a {\n~^/[0-9]{3}$ 1;\n}'), nginx).explanation).toEqual(
      said(['', 'regex-brace', 4, '~^/[0-9]{3}$', '"~^/[0-9]{3}$" 1;']),
    )
  })

  it('explains the quote that is not closed on one of the lines of a log_format', () => {
    const [first, , last] = LOG
    expect(answerOf(inHttp([first, "'$host ", last].join('\n')), nginx).explanation).toEqual(said(['', 'open-quote', 4, "'", "'$host'"]))
  })

  it('takes an apostrophe in quoted Lua for what it is', () => {
    const body = "location / {\ncontent_by_lua '\nlocal a = 1;\n-- it's\n';\n}"
    expect(answerOf(inServer(body), nginx).explanation).toEqual(said(['', 'after-quote', 7, 's', null]))
  })

  it.each<{ what: string; before: string }>([
    { what: 'quotes in comments', before: '# it\'s "b\n# don\'t "c"d ;; {{ x }}' },
    { what: 'a quoted value on three lines', before: 'return 200 "a\n  b;;\n  {{ c }}";' },
    { what: '"#" in quotes', before: 'add_header A "a; #b";' },
    { what: 'a Lua block', before: 'content_by_lua_block {\nngx.say("it\'s {{x}} ;; {2}")\n}' },
    { what: 'a regular expression in quotes', before: 'location ~ "^/[0-9]{4}$" { }' },
    { what: '"${...}"', before: 'server_name ${DOMAIN};' },
    { what: 'a quote inside a word', before: 'add_header A b";' },
  ])('is not led astray by $what', ({ before }) => {
    const line = 4 + before.split('\n').length
    expect(answerOf(inServer(`${before}\nroot /a;;`), nginx).explanation).toEqual(said(['', 'extra-semicolon', line, ';', 'root /a;']))
    const { explanation } = answerOf(inServer(`${before}\nlocation /b {\nroot /a\n}`), nginx)
    expect(explanation).toMatchObject({ kind: 'missing-semicolon', line: line + 1, fixed: 'root /a;' })
  })

  it.each([
    { body: 'add_header A "b"\nroot /a;', fixed: 'add_header A "b";' },
    { body: 'add_header A "b c"\n', fixed: 'add_header A "b c";' },
    { body: 'location / { internal }', fixed: 'location / { internal; }' },
    { body: 'location ~ "^/a{2}$" { root /a }', fixed: 'location ~ "^/a{2}$" { root /a; }' },
    { body: 'server_name a\nroot /a', fixed: 'server_name a;' },
    { body: 'ssl_ciphers HIGH$\nroot /a;', fixed: 'ssl_ciphers HIGH$;' },
  ])('leaves the missing ";" of $body alone', ({ body, fixed }) => {
    expect(answerOf(inServer(body), nginx).explanation).toMatchObject({ kind: 'missing-semicolon', fixed })
  })

  it.each<{ body: string; cause: string }>([
    { body: 'add_header A "b;\nadd_header B \'c;', cause: 'open-quote' },
    { body: 'add_header A "b;\nroot /a;;', cause: 'open-quote' },
    { body: 'root /a;;\nadd_header A "b;', cause: 'extra-semicolon' },
    { body: 'root /a;;\nserver_name {{ a }};', cause: 'extra-semicolon' },
    { body: 'server_name {{ a }};\nadd_header A "b;', cause: 'template' },
    { body: 'server_name {{ a }};\nroot /a;;', cause: 'template' },
    { body: 'rewrite ^/a{2}$ /x;\nserver_name {{ a }};', cause: 'regex-brace' },
    { body: 'add_header A "b"c;\nadd_header B "c;', cause: 'after-quote' },
  ])('explains the first of the two slips of $body', ({ body, cause }) => {
    expect(answerOf(inServer(body), nginx).explanation).toMatchObject({ kind: 'syntax', cause, line: 4 })
  })

  it.each([`"/etc/nginx/a.conf":`, `add_header A 'b': c;`, `location /a {"A"}:5000;`])('gives no line to write for %j', (body) => {
    expect(answerOf(inServer(body), nginx).explanation).toMatchObject({ kind: 'syntax', cause: 'after-quote', fixed: null })
  })

  it('does not take a ";" with text after it for one too many', () => {
    expect(answerOf(inServer("; Start a new pool named 'www'."), nginx).explanation?.kind).not.toBe('syntax')
  })

  it.each(['root /a{2};', 'location /a{2} { }', 'root /a;;;', 'location / {internal}'])('says nothing false about %j', (body) => {
    expect(answerOf(inServer(body), nginx).explanation?.kind).not.toBe('syntax')
  })
})
