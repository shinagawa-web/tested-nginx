import { version } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { type Directive, dropTerminalLines, readConfig, splitFiles } from '../src/config'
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
  expect(version()).toEqual({
    engine: '0.15.0',
    nginx: '1.30.6',
    versions: [
      { minor: '1.18', tag: 'release-1.18.0' },
      { minor: '1.19', tag: 'release-1.19.10' },
      { minor: '1.20', tag: 'release-1.20.2' },
      { minor: '1.21', tag: 'release-1.21.6' },
      { minor: '1.22', tag: 'release-1.22.1' },
      { minor: '1.23', tag: 'release-1.23.4' },
      { minor: '1.24', tag: 'release-1.24.0' },
      { minor: '1.25', tag: 'release-1.25.5' },
      { minor: '1.26', tag: 'release-1.26.3' },
      { minor: '1.27', tag: 'release-1.27.5' },
      { minor: '1.28', tag: 'release-1.28.3' },
      { minor: '1.29', tag: 'release-1.29.8' },
      { minor: '1.30', tag: 'release-1.30.6' },
      { minor: '1.31', tag: 'release-1.31.11' },
    ],
    default: '1.30',
  })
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
    ['a block left open', 'http {\n    server {\n        listen 80;\n', 'unexpected end of file, expecting "}"', 4],
    ['a closing brace too many', 'http {\n}\n}\n', 'unexpected "}"', 3],
    ['a missing semicolon', 'server {\n    listen 80\n}\n', 'unexpected "}"', 3],
    ['a template placeholder', 'server {\n    listen {{ port }};\n}\n', 'unexpected "{"', 2],
  ])('%s is reported with its line, and no file name when none was pasted', (_, conf, message, line) => {
    expect(read(conf).errors).toEqual([{ message, file: null, line }])
    expect(read(`# configuration file /a/nginx.conf:\n${conf}`).errors).toEqual([{ message, file: '/a/nginx.conf', line }])
  })
})

describe('nginx -T output copied from a terminal', () => {
  const pasted = (conf: string) => read(dropTerminalLines(conf))
  const LOG = '2026/12/10 10:00:00 [warn] 1#1: the "listen ... http2" directive is deprecated, use the "http2" directive instead in /a:1\n'
  const PROMPTS = [
    'user@host:~$ ',
    'user@host:~$',
    'root@3f2a1b:/# ',
    '[root@host ~]# ',
    '[user@host nginx]$ ',
    'user@mac ~ % ',
    'user@host:/etc/nginx$ sudo systemctl reload nginx',
    '[root@host ~]# nginx -v',
    '/ # ',
    '/ $ ',
    '/ #',
    '/etc/nginx # ',
    '~ $ ',
    'bash-5.1$ ',
    'bash-5.1# ',
    'sh-4.4$ ',
    '$ ',
    '$',
  ]
  const COMMANDS = [
    '/ $ nginx -T',
    '/ # nginx -T',
    '/etc/nginx # nginx -T',
    '~ # nginx -T',
    '$ nginx -T',
    '$ nginx -T ',
    '$ sudo nginx -T',
    '$ sudo -u root nginx -T',
    'bash-5.1$ nginx -T',
    'bash-5.1# nginx -T',
    'sh-4.4$ nginx -T',
    '$ /usr/sbin/nginx -T',
    '/ # nginx -c /etc/nginx/nginx.conf -T',
    '$ sudo nginx -T 2>&1 | less',
    '$ docker exec web nginx -T',
    '$ sudo docker exec -it web /usr/sbin/nginx -T',
    '$ docker compose -f compose.yml exec -T web nginx -T',
    '$ docker-compose exec web nginx -T',
    '$ podman exec web nginx -T',
    '$ kubectl -n prod exec -it web -c web -- nginx -T',
    'user@host:~$ docker exec web nginx -T',
    'user@host:~$ kubectl exec web -- nginx -T',
  ]
  const DEFAULTED = 'Defaulted container "web" out of: web, init (init)\n'
  const NOT_COMMANDS = [
    '/ # ',
    '$ ',
    '/data # nginx',
    '/data # the nginx -T output',
    '/data # nginx -T;',
    '/data; # nginx -T',
    '/data/$host # nginx -T',
    '$host nginx -T',
    '$ nginx -T }',
    '$ nginx -t',
    '$ ls',
    '$ docker exec web cat nginx.conf',
    '  /data # nginx -T',
    'bash-5.1 nginx -T',
    'proxy_pass http://b; # $ nginx -T',
    'Defaulted container "web" out of: web;',
    'Defaulted container',
  ]
  const NOT_PROMPTS = [
    '}',
    'listen 80',
    'listen 80 }',
    "local s = '$ '",
    '$host',
    '$ }',
    '$ 1;',
    '$ nginx',
    '  $ ',
    '/data',
    '/data; # ',
    '/data # files',
    '/data/$host #',
    '} # $ ',
    '# ',
    '#',
    'bash-5.1',
    'a-5.1$ ',
    'a / # ',
    DEFAULTED.trimEnd(),
    'user@host',
    'user@host:~$ }',
    'user@host:~$ 1;',
    'a@b:80 x;',
  ]

  it.each([
    ['a command', 'user@host:~$ sudo nginx -T\n'],
    ['a command of root', '[root@host ~]# nginx -T\n'],
    ['a command on macOS', 'user@mac ~ % nginx -T\n'],
    ['a command and a password question', 'user@host:~$ sudo nginx -T\n[sudo] password for user: \n'],
    ['log lines', LOG + LOG],
    ['a command and log lines', `user@host:~$ sudo nginx -T\n${LOG}`],
    ['a comment', '# nginx -T\n'],
    ['a byte order mark and a command', '\uFEFFuser@host:~$ sudo nginx -T\n'],
    ['a byte order mark and a short prompt', '\uFEFF$ nginx -T\n'],
    ['the default container of kubectl', DEFAULTED],
    ['a command and the default container of kubectl', `$ kubectl exec web -- nginx -T\n${DEFAULTED}${LOG}`],
    ['a comment, a blank line and a command', '# web\n\n/ # nginx -T\n'],
    ...COMMANDS.map((c) => [c, `${c}\n`]),
  ])('is read without %s before it', (_, before) => {
    expect(pasted(before + DUMP)).toEqual(read(DUMP))
    expect(pasted((before + DUMP).replaceAll('\n', '\r\n'))).toEqual(read(DUMP))
    expect(splitFiles(dropTerminalLines(before + DUMP))[0].path).toBe('/etc/nginx/nginx.conf')
  })
  it.each(PROMPTS)('is read without the prompt %j after it', (prompt) => {
    for (const end of ['', '\n', '\n\n  \n', `\n${prompt}\n`]) {
      expect(pasted(DUMP + prompt + end)).toEqual(read(DUMP))
      expect(pasted((DUMP + prompt + end).replaceAll('\n', '\r\n'))).toEqual(read(DUMP))
    }
  })
  it.each([...NOT_PROMPTS, '# user@host:~$ ', '# end', 'gzip on;'])('keeps the last line %j', (line) => {
    for (const end of ['', '\n']) expect(splitFiles(dropTerminalLines(DUMP + line + end))).toEqual(splitFiles(DUMP + line + end))
  })
  it.each(NOT_COMMANDS)('keeps the line %j before it', (line) => {
    expect(dropTerminalLines(`${line}\n${DUMP}`).split('\n')[0]).toBe(line)
    expect(dropTerminalLines(`${line}\n${DUMP}`.replaceAll('\n', '\r\n')).split('\n')[0]).toBe(line)
  })
  it('keeps an argument that looks like a short prompt after typed config', () => {
    const conf = `root\n/data # nginx -T\n;\n# configuration file /a/nginx.conf:\nlisten 80;\n`
    expect(dropTerminalLines(conf)).toBe(conf)
    expect(shape(pasted(conf).directives)).toContain('root /data')
  })
  it.each(['/ # ', 'bash-5.1$ ', '$ '])('keeps the lines of errors with the prompt %j', (prompt) => {
    const conf = '# configuration file /a/nginx.conf:\nhttp {\n}\n}\n# configuration file /a/x.conf:\nserver {\n    listen 80;\n'
    const { errors } = read(conf)
    expect(errors).toHaveLength(2)
    const copied = `${prompt}nginx -T\n${DEFAULTED}${conf}${prompt}`
    expect(pasted(copied).errors).toEqual(errors)
    expect(pasted(copied.replaceAll('\n', '\r\n')).errors).toEqual(errors)
    expect(pasted(`${prompt}nginx -T\nlisten 80;\n}\n${DUMP}`).errors).toEqual([{ message: 'unexpected "}"', file: null, line: 3 }])
  })
  it('keeps a short prompt that is not at the end', () => {
    const conf = '# configuration file /a/nginx.conf:\n$ \n/ # \nlisten 80;\n'
    expect(dropTerminalLines(conf)).toBe(conf)
  })
  it('keeps a prompt that is not at the end', () => {
    const conf = '# configuration file /a/nginx.conf:\nuser@host:~$ \nlisten 80;\n'
    expect(dropTerminalLines(conf)).toBe(conf)
  })
  it('keeps the lines of errors', () => {
    const conf = '# configuration file /a/nginx.conf:\nhttp {\n}\n}\n# configuration file /a/x.conf:\nserver {\n    listen 80;\n'
    const { errors } = read(conf)
    expect(errors.map((e) => [e.file, e.line])).toEqual([
      ['/a/nginx.conf', 3],
      ['/a/x.conf', 3],
    ])
    expect(pasted(`user@host:~$ sudo nginx -T\n${LOG}${conf}user@host:~$ \n`).errors).toEqual(errors)
  })
  it('keeps config typed before the first file name, and its lines', () => {
    const c = pasted(`user@host:~$ sudo nginx -T\n${LOG}proxy_pass http://b;\n${DUMP}`)
    expect(c.errors).toEqual([])
    expect(matches(uses('proxy_pass'), c.directives)).toBe(true)
    expect(pasted(`user@host:~$ sudo nginx -T\nlisten 80;\n}\n${DUMP}`).errors).toEqual([
      { message: 'unexpected "}"', file: null, line: 3 },
    ])
    expect(pasted(`listen 80\n${DUMP}`).errors).toHaveLength(1)
  })
  it.each([
    'user@host:~$ cat nginx.conf\r\nlisten 80;\r\nuser@host:~$ ',
    `${LOG}listen 80;\n`,
    '$ nginx -T\r\nlisten 80;\r\n$ ',
    `${DEFAULTED}/ # `,
    '# all\n',
    '',
  ])('changes nothing when no file is named: %j', (conf) => {
    expect(dropTerminalLines(conf)).toBe(conf)
  })
})
