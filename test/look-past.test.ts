// The directives an nginx with no modules added does not have (src/look-past.ts), with the real engine: each of them is
// listed as before engine 0.15.0, which stops at the first, and the rest of the text is still checked.
import { directives, parse } from '@shinagawa-web/twinx-engine'
import { describe, expect, it, vi } from 'vitest'
import { checkView, type Note } from '../src/check-view'
import { checked } from '../src/checked'
import { check } from '../src/engine-node'
import { statementsOf } from '../src/look-past'

const main = 'nginx.conf'
const http = (inside: string, modules: string[] = []) =>
  `${modules.map((m) => `load_module modules/ngx_http_${m}_module.so;`).join(' ')}events {}\nhttp {\n${inside}\n}\n`
type Files = Parameters<typeof check>[0]
const viewOf = (files: Files, nginx = '1.30') => {
  const asked = vi.fn<typeof check>(check)
  const view = checkView(checked({ check: asked, parse, directives }, files, main, nginx))
  return { ...view, asked: asked.mock.calls.length }
}
const view = (inside: string, modules?: string[], nginx?: string) => viewOf({ [main]: http(inside, modules) }, nginx)
const names = (notes: Note[]) => notes.map((n) => `${'name' in n ? n.name : n.kind}:${n.line}`)
const GZIP = 'invalid value "yes" in "gzip" directive, it must be "on" or "off"'

describe('a directive nginx does not have', () => {
  it.each([
    { what: 'on one line with others', inside: 'root /a; foo_a 1; foo_b 2; root_x; index a;', stock: ['foo_a:3', 'foo_b:3', 'root_x:3'] },
    { what: 'over some lines', inside: 'foo_a\n1\n# ; }\n2;', stock: ['foo_a:3'] },
    { what: 'a block', inside: 'foo_a x {\nb { c "}"; }\n}', stock: ['foo_a:3'] },
    { what: 'quotes', inside: `foo_a "a;b\\"}" 'c}' d\\;e;`, stock: ['foo_a:3'] },
    { what: 'a quoted name', inside: '"foo_a" 1;', stock: ['foo_a:3'] },
    { what: '${…}', inside: 'foo_a ${b}c}d;', stock: ['foo_a:3'] },
    { what: 'a comment with one', inside: '# foo_a {\nfoo_a 1; # foo_a 1;', stock: ['foo_a:4'] },
    { what: 'CRLF', inside: 'foo_a 1;\r\nfoo_b {\r\n}\r', stock: ['foo_a:3', 'foo_b:4'] },
    {
      what: 'Lua',
      inside: `init_by_lua_block {\n-- it's }\na = "}" .. '{' .. [[ } ]] .. [=[ ]] } ]=]\n--[[ }\n" ]] t = {}\n}\nlua_shared_dict a 1m;`,
      stock: ['init_by_lua_block:3', 'lua_shared_dict:9'],
    },
    { what: 'with an entry of map of the same name', inside: 'map $uri $a { foo_a 1; }\nfoo_a 1;', stock: ['foo_a:4'] },
    { what: 'none', inside: 'map $uri $a { foo_a 1; }\ntypes { foo_b c; }', stock: [] },
  ])('is listed, and the rest is checked: $what', ({ inside, stock }) => {
    const alone = view(inside)
    expect([alone.why.error, names(alone.why.stock)]).toEqual([null, stock])
    expect(alone.state).toBe(stock.length > 0 ? 'stock' : 'accepted')
    const line = http(inside).split('\n').length - 1
    const wrong = view(`${inside}\ngzip yes;`)
    expect(wrong.why.error).toEqual({ message: GZIP, file: main, line })
    expect([wrong.state, names(wrong.why.stock)]).toEqual(['refused', stock])
  })

  it('takes few checks, however many there are', () => {
    const { asked, why } = view(Array.from({ length: 200 }, (_, i) => `foo_a${i} 1; perl_modules a;`).join('\n'))
    expect([asked, why.stock.length]).toEqual([2, 400])
  })

  it('is found in included files, one of them read twice, and in bytes', () => {
    const files = {
      [main]: http('include a.conf;\nserver {\ninclude b.conf;\n}\nserver {\nlisten 81;\ninclude b.conf;\n}'),
      'a.conf': '# あ\nfoo_a "あ";\n',
      'b.conf': 'foo_b 1;\nfoo_c 1;\n',
    }
    const bytes = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, new TextEncoder().encode(text)]))
    for (const given of [files, bytes]) {
      const v = viewOf(given)
      expect([v.state, v.why.error, names(v.why.stock)]).toEqual(['stock', null, ['foo_a:2', 'foo_b:1', 'foo_c:2', 'foo_b:1', 'foo_c:2']])
    }
  })

  it.each([
    { module: 'perl', inside: 'perl_modules a;\nperl_set $a b;', kinds: ['not-built', 'not-built'] },
    { module: 'image_filter', inside: 'server { location / { image_filter resize 1 1; } }\nimage_filter_buffer 1m;' },
    { module: 'image_filter, where it is not allowed', inside: 'image_filter resize 1 1;' },
    { module: 'xslt', inside: 'xslt_types a/b;\nserver { location / { xslt_stylesheet a; } }' },
    { module: 'geoip', inside: 'geoip_country a;\ngeoip_proxy 10.0.0.0/8;' },
  ])('is listed when the engine has no note for it: $module', ({ inside, kinds }) => {
    const v = view(inside)
    expect([v.state, v.why.error]).toEqual(['stock', null])
    expect(v.why.stock.map((n) => n.kind)).toEqual(kinds ?? inside.split('\n').map(() => 'needs-module'))
  })

  it('needs the xslt module for xml_external_entities, from 1.31', () => {
    expect(view('xml_external_entities on;', [], '1.31')).toMatchObject({ state: 'stock', why: { error: null } })
    expect(view('xml_external_entities on;', ['xslt_filter'], '1.31')).toMatchObject({ state: 'partial', why: { stock: [] } })
    expect(view('xml_external_entities on;').why.error?.message).toBe('unknown directive "xml_external_entities"')
  })

  it('is not one that another version of nginx has: the error stays, and is there once', () => {
    const v = view('foo_a 1;\nssl on;\ngzip yes;')
    expect([v.state, v.why.error?.message, names(v.why.stock)]).toEqual(['refused', 'unknown directive "ssl"', ['foo_a:3']])
  })

  it('is in features when its module is loaded, and the rest is checked', () => {
    const inside = 'js_import a from b;\nlua_shared_dict a 1m;\nsubs_filter a b;'
    const modules = ['js', 'lua', 'subs_filter']
    const v = view(inside, modules)
    expect([v.state, v.why.error, v.why.stock, names(v.why.features)]).toEqual([
      'partial',
      null,
      [],
      ['js_import:3', 'lua_shared_dict:4', 'subs_filter:5'],
    ])
    expect(view(`${inside}\ngzip yes;`, modules)).toMatchObject({ state: 'refused', why: { error: { message: GZIP, line: 6 } } })
  })

  it('is checked by the engine when it knows the loaded module', () => {
    expect(view('foo_a 1;\nimage_filter_buffer x;', ['image_filter']).why.error?.message).toContain('"image_filter_buffer"')
    const geoip = `load_module modules/ngx_http_geoip_module.so;\nevents {}\nstream {\ngeoip_country a;\n}\n`
    expect(viewOf({ [main]: geoip }).state).toBe('refused')
  })

  it('leaves a syntax error as the error', () => {
    for (const modules of [[], ['js']])
      expect(view('js_import a from b;\nserver {', modules)).toMatchObject({
        state: 'refused',
        why: { error: { message: 'unexpected end of file, expecting "}"' }, stock: [] },
      })
  })
})

describe('the variables of a directive nginx does not have', () => {
  it.each([
    { what: 'js_set', inside: 'js_set $a b.c;\nlog_format m $a;' },
    { what: 'perl_set', inside: 'perl_set $a b;\nlog_format m $a;' },
    { what: 'set_by_lua_block', inside: 'server { set_by_lua_block $a { return 1 }\nreturn 200 $A; }' },
    { what: 'one nginx has', inside: 'server { set_by_lua $uri "";\nset_by_lua $a ""; return 200 $uri$a; }' },
    { what: 'geoip', inside: 'geoip_country a;\nmap $geoip_country_code $b { RU 1; }' },
  ])('are no error of their own: $what', ({ inside }) => {
    expect(view(inside)).toMatchObject({ state: 'stock', why: { error: null } })
    expect(view(`${inside}\ngzip yes;`).why.error).toEqual({ message: GZIP, file: main, line: 5 })
  })

  it('are an error without the directive', () => {
    expect(view('log_format m $geoip_country_code;')).toMatchObject({
      state: 'refused',
      why: { error: { message: 'unknown "geoip_country_code" variable' }, stock: [] },
    })
  })
})

it("keeps the engine's own answer when the text without the directive has another tree", () => {
  const files = { [main]: http('foo_a 1;\nroot /a;') }
  // As if the change had taken more than the directive.
  const other: typeof parse = (given, ...rest) => (given[main] === files[main] ? parse(given, ...rest) : { directives: [] })
  const v = checkView(checked({ check, parse: other, directives }, files, main, '1.30'))
  expect([v.state, v.why.error?.message, v.why.stock]).toEqual(['refused', 'unknown directive "foo_a"', []])
})

it('reads the directives of a text up to what is not syntax of nginx', () => {
  const of = (text: string) => statementsOf(text).map(({ name, start, end }) => [name, text.slice(start, end)])
  expect(of('a 1; b { c; } d {')).toEqual([
    ['a', 'a 1;'],
    ['b', 'b { c; }'],
    ['c', 'c;'],
    ['d', 'd {'],
  ])
  for (const rest of ['}', ';', '{', '"a"b;', 'a }', "'a", 'x_by_lua_block { " }']) expect(of(`a 1; ${rest}`)[0]).toEqual(['a', 'a 1;'])
})
