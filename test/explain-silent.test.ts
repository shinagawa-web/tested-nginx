import { directives, type Files, parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it, vi } from 'vitest'
import { checkView } from '../src/check-view'
import { checked } from '../src/checked'
import { check, checkByEngine } from '../src/engine-node'
import type { SilentSemicolon } from '../src/explain-silent'

const main = 'nginx.conf'
const answerOf = (given: string | Files, nginx = '1.30') =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)
const silent = (line: number, text: string, directive: string, next: [name: string, line: number], file = main): SilentSemicolon => ({
  kind: 'silent-semicolon',
  file,
  line,
  text,
  fixed: `${text};`,
  directive,
  next: { name: next[0], line: next[1] },
})

describe.each(['1.18', '1.30'])('a missing ";" that nginx %s accepts', (nginx) => {
  it.each<{ what: string; text: string; found: SilentSemicolon[] }>([
    { what: 'index', text: inServer('index a\nroot /b;'), found: [silent(4, 'index a', 'index', ['root', 5])] },
    {
      what: 'try_files',
      text: inServer('try_files $uri /x\nroot /b;'),
      found: [silent(4, 'try_files $uri /x', 'try_files', ['root', 5])],
    },
    {
      what: 'gzip_types',
      text: inServer('gzip_types text/css\n  text/xml\nroot /b;'),
      found: [silent(5, 'text/xml', 'gzip_types', ['root', 6])],
    },
    {
      what: 'log_format',
      text: inHttp("log_format m '$host'\n  '$status'\naccess_log /a m;"),
      found: [silent(4, "'$status'", 'log_format', ['access_log', 5])],
    },
    {
      what: 'sub_filter_types',
      text: inServer('sub_filter_types text/css\nroot /b;'),
      found: [silent(4, 'sub_filter_types text/css', 'sub_filter_types', ['root', 5])],
    },
    {
      what: 'valid_referers',
      text: inServer('valid_referers a.test\nroot /b;'),
      found: [silent(4, 'valid_referers a.test', 'valid_referers', ['root', 5])],
    },
    { what: 'return', text: inServer('return 200\nbreak;'), found: [silent(4, 'return 200', 'return', ['break', 5])] },
    { what: 'server_name', text: inServer('server_name a\nroot /b;'), found: [silent(4, 'server_name a', 'server_name', ['root', 5])] },
    {
      what: 'three in a row',
      text: inServer('index a\nroot /b\nautoindex on;'),
      found: [silent(4, 'index a', 'index', ['root', 5]), silent(5, 'root /b', 'index', ['autoindex', 6])],
    },
    {
      what: 'a directive with no value in a row',
      text: inServer('location / {\nindex a\ninternal\nroot /b;\n}'),
      found: [silent(5, 'index a', 'index', ['internal', 6]), silent(6, 'internal', 'index', ['root', 7])],
    },
    {
      what: 'a name in a list, and a real one after it',
      text: inServer('server_name a\nautoindex\nb\nroot /b;'),
      found: [silent(6, 'b', 'server_name', ['root', 7])],
    },
    {
      what: 'two servers',
      text: inHttp('server {\nindex a\nroot /b;\n}\nserver {\nlisten 81;\nserver_name c\nroot /d;\n}'),
      found: [silent(4, 'index a', 'index', ['root', 5]), silent(9, 'server_name c', 'server_name', ['root', 10])],
    },
    { what: 'CRLF', text: inServer('index a\r\nroot /b;\r'), found: [silent(4, 'index a', 'index', ['root', 5])] },
    {
      what: 'comments between the lines',
      text: inServer('  index a # one; two\n\n# more\n\troot /b;'),
      found: [silent(4, 'index a', 'index', ['root', 7])],
    },
    {
      what: 'a directive of a module',
      text: inServer('index a\nlua_code_cache off;'),
      found: [silent(4, 'index a', 'index', ['lua_code_cache', 5])],
    },
  ])('is reported: $what', ({ text, found }) => {
    const answer = answerOf(text, nginx)
    expect(answer.error).toBeNull()
    expect(answer.silentSemicolons).toEqual(found)
    expect(checkView(answer).silentSemicolons).toEqual(found)
  })

  it.each([
    { what: 'types, one on each line', text: inServer('gzip_types\ntext/css\ntext/xml;') },
    { what: 'a server name that ends the list', text: inServer('server_name\na.test\nserver;') },
    { what: 'server names, one on each line', text: inServer('server_name\napi\nroot\nindex\nstatic\nb.test;') },
    { what: 'index files', text: inServer('index\nindex.html\nindex.php;') },
    { what: 'an index file with the name of a directive', text: inServer('index\nindex.html\nindex;') },
    { what: 'a format', text: inHttp("log_format main\n'$host'\n'root /b';") },
    { what: 'the last part of try_files', text: inServer('try_files $uri\n/index.html;') },
    { what: 'cases of proxy_next_upstream', text: inServer('proxy_next_upstream error\ntimeout;') },
    { what: 'the flag of rewrite', text: inServer('rewrite ^/a /b\nbreak;') },
    { what: 'methods of limit_except', text: inServer('location / {\nlimit_except GET\nPOST {\ndeny all;\n}\n}') },
    { what: 'referers', text: inServer('valid_referers none\nblocked\nserver_names;') },
    { what: 'a second directive with no value it needs', text: inServer('return 200\nroot;') },
    { what: 'a second directive that cannot be there', text: inServer('index a\nworker_processes 1;') },
    { what: 'a second directive that is there already', text: inServer('index a\nroot /b;\nroot /c;') },
    { what: 'types', text: inServer('types {\ntext/css css\nindex js;\n}') },
    { what: 'a map', text: inHttp('map $host $a {\nindex\nroot;\n}') },
    { what: 'a line that is no directive', text: inServer('foo_bar\nroot /b;') },
    { what: 'a prompt of the shell', text: `root@host:~# cat nginx.conf\nuser a;\n${inServer('')}` },
    { what: 'all on one line', text: inServer('index a root /b;') },
    { what: 'a quoted value', text: inServer('index a\n"root" /b;') },
    { what: 'Lua', text: inServer('content_by_lua_block {\nindex a\nroot /b;\n}') },
  ])('is not seen in $what', ({ text }) => {
    const answer = answerOf(text, nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('silentSemicolons')
    expect(checkView(answer).silentSemicolons).toEqual([])
  })

  it.each([
    { what: 'after it', body: 'index a\nroot /b;\ngzip maybe;' },
    {
      what: 'that nginx finds after it has read everything',
      body: 'index a\nroot /b;\nlisten 443 ssl;\nssl_certificate /c;\nssl_certificate /d;',
    },
  ])('is reported in a configuration refused for a mistake $what', ({ body }) => {
    const answer = answerOf(inServer(body), nginx)
    const { why, silentSemicolons } = checkView(answer)
    expect(checkView(answer).state).toBe('refused')
    expect(why.explanation).toBeNull()
    expect(silentSemicolons).toEqual([silent(4, 'index a', 'index', ['root', 5])])
  })

  it('is not reported after the mistake where nginx stops reading', () => {
    expect(answerOf(inServer('gzip maybe;\nindex a\nroot /b;'), nginx)).not.toHaveProperty('silentSemicolons')
  })

  it.each([
    { what: 'one', body: 'root /a\nindex b;', next: 'index' },
    { what: 'three in a row', body: 'root /a\ngzip on\nsendfile on\nindex b;', next: 'gzip' },
  ])('is left to the explanation of the error that nginx gives: $what', ({ body, next }) => {
    const answer = answerOf(inServer(body), nginx)
    expect(answer.explanation).toMatchObject({ kind: 'missing-semicolon', line: 4, next: { name: next } })
    expect(answer).not.toHaveProperty('silentSemicolons')
  })

  it('is reported next to the explanation of another one', () => {
    const answer = answerOf(inServer('index a\nroot /b;\ngzip on\nsendfile on;'), nginx)
    expect(answer.explanation).toMatchObject({ kind: 'missing-semicolon', line: 6 })
    expect(answer.silentSemicolons).toEqual([silent(4, 'index a', 'index', ['root', 5])])
  })
})

it('names the included file', () => {
  const files = { [main]: inServer('include a.conf;'), 'a.conf': 'index a\nroot /b;\n' }
  expect(answerOf(files).silentSemicolons).toEqual([silent(1, 'index a', 'index', ['root', 2], 'a.conf')])
})

it.each([
  { what: 'types', inside: 'types {\ninclude a.conf;\n}', included: 'text/css css\nindex js;\n' },
  { what: 'no block, as nothing includes it', inside: 'root /c;', included: 'index a\nroot /b;\n' },
])('does not take the lines of a file for directives in $what', ({ inside, included }) => {
  const answer = answerOf({ [main]: inServer(inside), 'a.conf': included })
  expect(answer.error).toBeNull()
  expect(answer).not.toHaveProperty('silentSemicolons')
})

it('reads bytes, and gives their text', () => {
  const bytes = new TextEncoder().encode(inServer('# あ\nindex "あ"\nroot /b;'))
  for (const given of [bytes, [...bytes]])
    expect(answerOf({ [main]: given }).silentSemicolons).toEqual([silent(5, 'index "あ"', 'index', ['root', 6])])
})

describe('the checks it takes', () => {
  const asked = (text: string) => {
    const spy = vi.fn<typeof check>(check)
    const answer = checked({ check: spy, parse, directives }, { [main]: text }, main, '1.30')
    return { found: answer.silentSemicolons?.length ?? 0, checks: spy.mock.calls.length }
  }

  it.each([
    { what: 'no gap', text: inServer('index a\nb;\nroot /b;'), found: 0, checks: 1 },
    { what: 'one gap', text: inServer('index a\nroot /b;'), found: 1, checks: 3 },
    {
      what: 'more gaps than it tries',
      text: inHttp('server {\nindex a\nroot /b;\n}\n'.repeat(30)),
      found: 10,
      checks: 21,
    },
  ])('$what', ({ text, found, checks }) => {
    expect(asked(text)).toEqual({ found, checks })
  })

  it("keeps the engine's answer when a check of the changed text breaks", () => {
    let calls = 0
    const once: typeof check = (...a) => {
      if (calls++ > 0) throw new Error('RuntimeError: unreachable')
      return check(...a)
    }
    const answer = checked({ check: once, parse, directives }, { [main]: inServer('index a\nroot /b;') }, main, '1.30')
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('silentSemicolons')
  })
})
