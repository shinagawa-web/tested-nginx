import { directives, type Files, parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it, vi } from 'vitest'
import { checkView } from '../src/check-view'
import { checked } from '../src/checked'
import { check, checkByEngine } from '../src/engine-node'
import type { SilentCharacters } from '../src/explain-silent-characters'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)
const N = '\u00a0'
const DOUBLE = ['\u201c', '\u201d']
const SINGLE = ['\u2018', '\u2019']

const quote = (line: number, directive: string, fixed: string | null, found = DOUBLE, file = main): SilentCharacters => ({
  kind: 'silent-characters',
  what: 'quote',
  file,
  line,
  found,
  directive,
  fixed,
})
const space = (line: number, directive: string, fixed: string | null, found = [N], file = main): SilentCharacters => ({
  ...quote(line, directive, fixed, found, file),
  what: 'space',
})

describe.each(['1.18', '1.30'])('characters that nginx %s takes as part of a value', (nginx) => {
  it.each<{ what: string; text: string; found: SilentCharacters[] }>([
    {
      what: 'single quotes',
      text: inServer('proxy_set_header Connection \u2018upgrade\u2019;'),
      found: [quote(4, 'proxy_set_header', "proxy_set_header Connection 'upgrade';", SINGLE)],
    },
    {
      what: 'quotes around a URL',
      text: inServer('return 301 \u201chttp://a/\u201d;'),
      found: [quote(4, 'return', 'return 301 "http://a/";')],
    },
    {
      what: 'quotes around a path',
      text: inServer('location \u201c/d\u201d { }'),
      found: [quote(4, 'location', 'location "/d" { }')],
    },
    { what: 'U+00A0 after a path', text: inServer(`location /e${N}{ }`), found: [space(4, 'location', 'location /e { }')] },
    { what: 'U+00A0 after a value', text: inServer(`add_header E e${N};`), found: [space(4, 'add_header', 'add_header E e ;')] },
    {
      what: 'quotes around a value with spaces',
      text: inServer('gzip_disable \u201cMSIE [1-6]\\.(?!.*SV1)\u201d;'),
      found: [quote(4, 'gzip_disable', 'gzip_disable "MSIE [1-6]\\.(?!.*SV1)";')],
    },
    {
      what: 'quotes before another value',
      text: inServer('add_header Strict-Transport-Security \u201cmax-age=15768000\u201d always;'),
      found: [quote(4, 'add_header', 'add_header Strict-Transport-Security "max-age=15768000" always;')],
    },
    {
      what: 'three U+00A0 before a value',
      text: inServer(`fastcgi_param SCRIPT_FILENAME${N}${N}${N} $document_root$fastcgi_script_name;`),
      found: [space(4, 'fastcgi_param', 'fastcgi_param SCRIPT_FILENAME    $document_root$fastcgi_script_name;')],
    },
    { what: 'a character of no width', text: inServer('root /a\u200b;'), found: [space(4, 'root', 'root /a;', ['\u200b'])] },
    {
      what: 'the value an if compares with',
      text: inServer('if ($uri = \u201c/a\u201d) { return 404; }'),
      found: [quote(4, 'if', 'if ($uri = "/a") { return 404; }')],
    },
    {
      what: 'quotes and U+00A0 on one line',
      text: inServer(`add_header A${N} \u201cb\u201d;`),
      found: [quote(4, 'add_header', 'add_header A  "b";')],
    },
    {
      what: 'the entries of a map',
      text: inHttp(`map $host $a {\n\u201ca\u201d 1;\nb \u201c2\u201d;\n"\u201cc\u201d" 3;\n}`),
      found: [quote(4, 'map', '"a" 1;'), quote(5, 'map', 'b "2";')],
    },
    {
      what: 'several lines, in order',
      text: inServer(`root /a${N};\nlocation \u201c/d\u201d {\nindex b${N};\n}`),
      found: [space(4, 'root', 'root /a ;'), quote(5, 'location', 'location "/d" {'), space(6, 'index', 'index b ;')],
    },
    {
      what: 'quotes that close on a later line',
      text: inServer('index \u201ca\nb\u201d;'),
      found: [quote(4, 'index', null)],
    },
    {
      what: 'a line whose change gives a new error',
      text: inServer('location /d { }\nlocation \u201c/d\u201d { }'),
      found: [quote(5, 'location', null)],
    },
    {
      what: 'text after a Lua block',
      text: inServer(`root \u201c/a\u201d;\ncontent_by_lua_block {\nx = \u201ca\u201d ${N} -- 'tis\n}`),
      found: [quote(4, 'root', 'root "/a";')],
    },
  ])('are reported: $what', ({ text, found }) => {
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.silentCharacters).toEqual(found)
      expect(checkView(answer).silentCharacters).toEqual(found)
    }
  })

  it.each([
    { what: 'an apostrophe', body: 'add_header A it\u2019s;' },
    { what: 'curly quotes in straight ones', body: `add_header A "\u201cb\u201d ${N}";\nadd_header B '\u201cb\u201d';` },
    { what: 'a curly quote in the middle of a word', body: 'add_header A b\u201cc\u201d;' },
    { what: 'a curly quote that is not closed', body: 'add_header A \u201cb;' },
    { what: 'a comment', body: `root /a; # \u201cb\u201d ${N}` },
    { what: 'quotes that close in another statement', body: 'root \u201c/a;\nindex b\u201d;' },
  ])('are not seen in $what', ({ body }) => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('silentCharacters')
  })

  it.each([
    { what: 'a file nginx opens', body: 'access_log \u201c/a\u201d;' },
    { what: 'a host nginx looks up', body: `location / { proxy_pass http://b${N}; }` },
    { what: 'a file nginx includes', body: 'include \u201ca.conf\u201d;' },
  ])('are left out where nginx -t gives an error this page cannot: $what', ({ body }) => {
    expect(answerOf(inServer(body), nginx)).not.toHaveProperty('silentCharacters')
  })

  it('are reported before and after an unrelated error', () => {
    const answer = answerOf(inServer(`root \u201c/a\u201d;\ngzip maybe;\nindex b${N};`), nginx)
    expect(answer.error?.line).toBe(5)
    expect(answer.silentCharacters).toEqual([quote(4, 'root', 'root "/a";'), space(6, 'index', 'index b ;')])
  })

  it('are left out after an error when they give an error themselves', () => {
    expect(answerOf(inServer('gzip maybe;\nsendfile \u201con\u201d;'), nginx)).not.toHaveProperty('silentCharacters')
  })

  it('are reported only before the place where the text does not parse', () => {
    const answer = answerOf(inServer('root \u201c/a\u201d;\n}\n}\n}\nserver {\nindex \u201cb\u201d;'), nginx)
    expect(answer.error).not.toBeNull()
    expect(answer.silentCharacters).toEqual([quote(4, 'root', 'root "/a";')])
  })

  it('are reported next to an error caused by such characters on another line', () => {
    const answer = answerOf(inServer(`root \u201c/a\u201d;\n${N}index b;`), nginx)
    expect(answer.explanation).toMatchObject({ kind: 'characters', what: 'space', lines: [5] })
    expect(answer.silentCharacters).toEqual([quote(4, 'root', 'root "/a";')])
  })

  it('are left to the explanation of the error that names them', () => {
    const answer = answerOf(inServer('root \u201c/a\u201d;\nadd_header A \u201cb c d\u201d;'), nginx)
    expect(answer.explanation).toMatchObject({ kind: 'characters', what: 'quote', lines: [4, 5] })
    expect(answer).not.toHaveProperty('silentCharacters')
  })

  it('are reported in an included file, and not in one that nothing includes', () => {
    const files = { [main]: inServer('include a.conf;'), 'a.conf': 'root \u201c/a\u201d;\n', 'b.conf': 'root \u201c/b\u201d;\n' }
    expect(answerOf(files, nginx).silentCharacters).toEqual([quote(1, 'root', 'root "/a";', DOUBLE, 'a.conf')])
  })
})

it('gives no fix past the checks it takes', () => {
  const spy = vi.fn<typeof check>(check)
  const text = inServer('add_header A \u201cb\u201d;\n'.repeat(30))
  const { silentCharacters = [] } = checked({ check: spy, parse, directives }, { [main]: text }, main, '1.30')
  expect(silentCharacters.map(({ fixed }) => fixed !== null)).toEqual(Array.from({ length: 30 }, (_, i) => i < 20))
  expect(spy).toHaveBeenCalledTimes(21)
})
