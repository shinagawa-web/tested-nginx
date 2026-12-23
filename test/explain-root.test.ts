import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { RootExplanation } from '../src/explain-root'

const main = 'nginx.conf'

const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (...lines: string[]) => `events {}\nhttp {\n${lines.join('\n')}\n}\n`
const inServer = (...lines: string[]) => inHttp('server {', ...lines, '}')
const inLocation = (location: string, ...lines: string[]) => inServer(`location ${location} {`, ...lines, '}')

const fault = (location: string, root: string, request: string, path: string, fixed: string | null, line = 5, file = main) =>
  ({ kind: 'root', file, line, location, root, request, path, fixed }) satisfies RootExplanation

const STATIC = ['/static/x.html', '/srv/w/static/static/x.html'] as const
const FILE = ['/f.txt', '/srv/w/f.txt/f.txt'] as const

type Case = [text: string, found: RootExplanation[]]

const reported: Case[] = [
  [inLocation('/static', 'root /srv/w/static;'), [fault('/static', '/srv/w/static', ...STATIC, 'root /srv/w;')]],
  [inLocation('/static/', 'root /srv/w/static;'), [fault('/static/', '/srv/w/static', ...STATIC, 'root /srv/w;')]],
  [inLocation('^~ /static/', 'root /srv/w/static;'), [fault('/static/', '/srv/w/static', ...STATIC, 'root /srv/w;')]],
  [inLocation('/static', 'root /srv/w/static/;'), [fault('/static', '/srv/w/static/', ...STATIC, 'root /srv/w;')]],
  [inLocation('= /f.txt', 'root /srv/w/f.txt;'), [fault('/f.txt', '/srv/w/f.txt', ...FILE, 'root /srv/w;')]],
  [inLocation('=/f.txt', 'root /srv/w/f.txt;'), [fault('/f.txt', '/srv/w/f.txt', ...FILE, 'root /srv/w;')]],
  [inLocation('/static', 'root "/srv/w/static";'), [fault('/static', '/srv/w/static', ...STATIC, 'root "/srv/w";')]],
  [inLocation('"/static"', "root '/srv/w/static/';"), [fault('/static', '/srv/w/static/', ...STATIC, "root '/srv/w';")]],
  [inLocation('/static', 'root /static;'), [fault('/static', '/static', '/static/x.html', '/static/static/x.html', 'root /;')]],
  [inLocation('/a/b', 'root /srv/a/b;'), [fault('/a/b', '/srv/a/b', '/a/b/x.html', '/srv/a/b/a/b/x.html', 'root /srv;')]],
  [inLocation('/あ', 'root /srv/あ;'), [fault('/あ', '/srv/あ', '/あ/x.html', '/srv/あ/あ/x.html', 'root /srv;')]],
  [
    inLocation('/static', 'root /srv/w/static;', 'try_files $uri ${uri}/ =404;'),
    [fault('/static', '/srv/w/static', ...STATIC, 'root /srv/w;')],
  ],
  [
    inServer('location /a {', 'location /a/b {', 'root /srv/a/b;', '}', '}'),
    [fault('/a/b', '/srv/a/b', '/a/b/x.html', '/srv/a/b/a/b/x.html', 'root /srv;', 6)],
  ],
  [
    inServer('location /a { root /x/a; } location /b { root /x/b; }'),
    [
      fault('/a', '/x/a', '/a/x.html', '/x/a/a/x.html', 'location /a { root /x; } location /b { root /x/b; }', 4),
      fault('/b', '/x/b', '/b/x.html', '/x/b/b/x.html', 'location /a { root /x/a; } location /b { root /x; }', 4),
    ],
  ],
  [inLocation('/static', 'root', '/srv/w/static;'), [fault('/static', '/srv/w/static', ...STATIC, null)]],
]

const quiet = [
  inLocation('/static', 'root /srv/w;'),
  inLocation('/static', 'alias /srv/w/static;'),
  inLocation('/a/static', 'root /srv/w/static;'),
  inLocation('/static', 'root /srv/w/mystatic;'),
  inLocation('/', 'root /;'),
  inLocation('/', 'root /srv/w/;'),
  inLocation('~ /static', 'root /srv/w/static;'),
  inLocation('@static', 'root /srv/w/static;'),
  inLocation('/static', 'root /srv/w/static;', 'return 204;'),
  inLocation('/static', 'root /srv/w/static;', 'proxy_pass http://127.0.0.1;'),
  inLocation('/static', 'root /srv/w/static;', 'rewrite ^/static/(.*)$ /$1 break;'),
  inLocation('/static', 'root /srv/w/static;', 'try_files /index.html =404;'),
  inServer('root /srv/w/static;', 'location /static { }'),
]

describe.each(['1.18', '1.30'])('a root that repeats the path of its location, on nginx %s', (nginx) => {
  it.each(reported)('is reported: %s', (text, found) => {
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.roots).toEqual(found)
      expect(checkView(answer)).toMatchObject({ state: 'accepted', roots: found })
    }
  })

  it.each(quiet)('is left alone: %s', (text) => {
    const answer = answerOf(text, nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('roots')
  })

  it('is reported once in a file that two servers include', () => {
    const files = {
      [main]: inHttp('server { listen 81; include a.conf; }', 'server { listen 82; include a.conf; }'),
      'a.conf': 'location /static {\nroot /srv/w/static;\n}\n',
    }
    expect(answerOf(files, nginx).roots).toEqual([fault('/static', '/srv/w/static', ...STATIC, 'root /srv/w;', 2, 'a.conf')])
  })

  it('gives no fix for a line that another location needs as it is', () => {
    const files = {
      [main]: inServer('location /static { include root.conf; }', 'location /b { include root.conf; }'),
      'root.conf': 'root /srv/w/static;\n',
    }
    expect(answerOf(files, nginx).roots).toEqual([fault('/static', '/srv/w/static', ...STATIC, null, 1, 'root.conf')])
  })

  it('is left alone when an include in the location was not given', () => {
    expect(answerOf(inLocation('/static', 'root /srv/w/static;', 'include a.conf;'), nginx)).not.toHaveProperty('roots')
    expect(answerOf(inLocation('/static', 'root /srv/w/static;', 'include mime.types;'), nginx).roots).toHaveLength(1)
    expect(answerOf(inServer('include a.conf;', 'location /static { root /srv/w/static; }'), nginx).roots).toHaveLength(1)
  })

  it('is reported next to an unrelated error', () => {
    const answer = answerOf(inServer('gzip maybe;', 'location /static {', 'root /srv/w/static;', '}'), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.roots).toEqual([fault('/static', '/srv/w/static', ...STATIC, 'root /srv/w;', 6)])
  })

  it('names the file itself when the location is a file', () => {
    const { roots } = answerOf(inServer('location /a.xsl {\nroot /srv/a.xsl;\n}'), nginx)
    expect(roots).toMatchObject([{ request: '/a.xsl', path: '/srv/a.xsl/a.xsl', fixed: 'root /srv;' }])
  })
})
