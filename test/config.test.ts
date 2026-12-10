import { version } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { type Directive, readConfig, splitFiles } from '../src/config'
import { parse } from '../src/engine-node'
import { matches } from '../src/match'

const read = (conf: string) => readConfig(conf, parse)
type Shape = string | [string, Shape[]]
const shape = (list: Directive[]): Shape[] =>
  list.map((d) => (d.block ? [[d.name, ...d.args].join(' '), shape(d.block)] : [d.name, ...d.args].join(' ')))
const uses = (directive: string) => ({ type: 'uses', directive }) as const

const DUMP = `nginx: the configuration file /etc/nginx/nginx.conf syntax is ok
nginx: configuration file /etc/nginx/nginx.conf test is successful
# configuration file /etc/nginx/nginx.conf:
include /etc/nginx/modules-enabled/*.conf;
http {
    http2 on;
    include /etc/nginx/mime.types;
    include conf.d/*.conf;
}

# configuration file /etc/nginx/mime.types:
types {
    text/html html;
}

# configuration file /etc/nginx/conf.d/a.conf:
server {
    listen 443 ssl;
    include snippets/proxy.conf;
}

# configuration file /etc/nginx/conf.d/b.conf:
server {
    include snippets/proxy.conf;
}

# configuration file /etc/nginx/snippets/proxy.conf:
proxy_intercept_errors on;
`

it('runs the pinned engine', () => {
  expect(version()).toEqual({ engine: '0.11.0', nginx: '1.30.6' })
})

describe('nginx -T output', () => {
  it('puts every file where its include is', () => {
    const c = read(DUMP)
    expect(c.errors).toEqual([])
    expect(c.missing).toEqual(['/etc/nginx/modules-enabled/*.conf'])
    expect(shape(c.directives)).toEqual([
      'include /etc/nginx/modules-enabled/*.conf',
      [
        'http',
        [
          'http2 on',
          'include /etc/nginx/mime.types',
          ['types', ['text/html html']],
          'include conf.d/*.conf',
          ['server', ['listen 443 ssl', 'include snippets/proxy.conf', 'proxy_intercept_errors on']],
          ['server', ['include snippets/proxy.conf', 'proxy_intercept_errors on']],
        ],
      ],
    ])
    expect(matches({ type: 'http2' }, c.directives)).toBe(true)
  })
  it('counts lines from the start of each file', () => {
    expect(read(`${DUMP}}\n`).errors).toEqual([{ message: 'unexpected "}"', file: '/etc/nginx/snippets/proxy.conf', line: 2 }])
    const broken = read('# configuration file /a/nginx.conf:\nhttp {\n}\n# configuration file /a/x.conf:\nlisten 80;\n}\n')
    expect(broken.errors).toEqual([{ message: 'unexpected "}"', file: '/a/x.conf', line: 2 }])
  })
  it('keeps the other files when one has an error', () => {
    const c = read('# configuration file /a/nginx.conf:\nhttp {\n# configuration file /a/x.conf:\nproxy_pass http://b;\n')
    expect(c.errors).toHaveLength(1)
    expect(matches(uses('proxy_pass'), c.directives)).toBe(true)
  })
  it('keeps text before the first file name', () => {
    expect(splitFiles('listen 80;\n# configuration file /a/x.conf:\nlisten 81;').map((f) => f.path)).toEqual(['nginx.conf', '/a/x.conf'])
  })
})

describe('files chosen from a folder', () => {
  it('finds an absolute include by the end of its path', () => {
    const c = read(
      '# configuration file nginx/nginx.conf:\nhttp { http2 on; include /etc/nginx/conf.d/*.conf; }\n# configuration file nginx/conf.d/a.conf:\nserver { listen 443 ssl; }',
    )
    expect(c.missing).toEqual([])
    expect(matches({ type: 'http2' }, c.directives)).toBe(true)
  })
  it('does not take files of another directory for a wildcard, and still reads them', () => {
    const c = read(
      '# configuration file nginx/nginx.conf:\ninclude modules-enabled/*.conf;\n# configuration file nginx/other/a.conf:\nproxy_pass http://b;',
    )
    expect(c.missing).toEqual(['modules-enabled/*.conf'])
    expect(matches(uses('proxy_pass'), c.directives)).toBe(true)
  })
  it('follows wildcard classes', () => {
    const files = ['a', 'b', 'c'].map((n) => `# configuration file x/${n}.conf:\n${n} 1;\n`).join('')
    expect(shape(read(`# configuration file nginx.conf:\nh { include x/[ab].conf; }\n${files}`).directives)).toEqual([
      ['h', ['include x/[ab].conf', 'a 1', 'b 1']],
      'c 1',
    ])
    expect(shape(read(`# configuration file nginx.conf:\nh { include x/[!ab].conf; }\n${files}`).directives)).toEqual([
      ['h', ['include x/[!ab].conf', 'c 1']],
      'a 1',
      'b 1',
    ])
  })
  it('reads each file of an include loop once', () => {
    const c = read('# configuration file a.conf:\ninclude b.conf;\na 1;\n# configuration file b.conf:\ninclude a.conf;\nb 1;\n')
    expect(shape(c.directives)).toEqual(['include b.conf', 'include a.conf', 'b 1', 'a 1'])
    expect(shape(read('include nginx.conf;\na 1;').directives)).toEqual(['include nginx.conf', 'a 1'])
  })
})

describe('comments and nginx -T status lines', () => {
  it('are not read as directives', () => {
    const c = read('nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nlisten 80; # web\n# all\n')
    expect(c.errors).toEqual([])
    expect(shape(c.directives)).toEqual(['listen 80'])
  })
  it('alone give an empty config', () => {
    expect(read('nginx: configuration file /etc/nginx/nginx.conf test is successful\n# all\n')).toEqual({
      directives: [],
      errors: [],
      missing: [],
    })
  })
})

describe('an include whose file was not given', () => {
  it('names the file and reads the rest', () => {
    const c = read('http {\n    include mime.types;\n    include conf.d/*.conf;\n    server { proxy_pass http://b; }\n}')
    expect(c.errors).toEqual([])
    expect(c.missing).toEqual(['mime.types', 'conf.d/*.conf'])
    expect(matches(uses('proxy_pass'), c.directives)).toBe(true)
  })
  it('reports an include that swallowed the next line', () => {
    expect(read('include mime.types\nlisten 80;').errors).toEqual([{ message: 'invalid "include" directive', file: null, line: 1 }])
  })
  it('leaves the word include in arguments alone', () => {
    expect(read('add_header X "a; include b";\ninclude_x on;').directives.map((d) => [d.name, ...d.args])).toEqual([
      ['add_header', 'X', 'a; include b'],
      ['include_x', 'on'],
    ])
  })
})

describe('configs that are not a whole nginx.conf of nginx 1.30', () => {
  it.each([
    ['a bare server', 'server { listen 80; location / { proxy_pass http://b; } }'],
    ['a bare location', 'location / { proxy_pass http://b; }'],
    ['a bare directive', 'proxy_pass http://b;'],
    ['third-party directives', 'server { more_set_headers "X: y"; brotli on; naxsi { a b; } proxy_pass http://b; }'],
    ['a removed directive', 'server { ssl on; spdy_headers_comp 1; proxy_pass http://b; }'],
    ['a directive the engine does not know yet', 'server { added_in_a_later_version on; proxy_pass http://b; }'],
    ['Lua with braces and quotes', "location / { access_by_lua_block {\n local s = '}' -- it's {\n } proxy_pass http://b; }"],
    ['Windows line ends', 'server {\r\n    proxy_pass http://b;\r\n}\r\n'],
    ['a byte order mark', '﻿proxy_pass http://b;'],
  ])('%s', (_, conf) => {
    const c = read(conf)
    expect(c.errors).toEqual([])
    expect(matches(uses('proxy_pass'), c.directives)).toBe(true)
  })
  it('finds the removed directive itself', () => {
    expect(matches({ type: 'usesWith', directive: 'ssl', args: 'on' }, read('server { ssl on; }').directives)).toBe(true)
  })
  it('does not take Lua code for directives', () => {
    const c = read('location / { content_by_lua_block { local a = 1; proxy_pass = 2; } }')
    expect(matches(uses('proxy_pass'), c.directives)).toBe(false)
  })
})

describe('a syntax error', () => {
  it.each([
    ['a block left open', 'http {\n    server {\n        listen 80;\n', 'unexpected end of file, expecting ";" or "}"', 3],
    ['a closing brace too many', 'http {\n}\n}\n', 'unexpected "}"', 3],
    ['a missing semicolon', 'server {\n    listen 80\n}\n', 'unexpected "}"', 3],
    ['a template placeholder', 'server {\n    listen {{ port }};\n}\n', 'unexpected "{"', 2],
  ])('%s is reported with its line, and no file name when none was pasted', (_, conf, message, line) => {
    expect(read(conf).errors).toEqual([{ message, file: null, line }])
    expect(read(`# configuration file /a/nginx.conf:\n${conf}`).errors).toEqual([{ message, file: '/a/nginx.conf', line }])
  })
})
