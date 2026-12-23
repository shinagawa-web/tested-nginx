import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkView } from '../src/check-view'
import { checkByEngine } from '../src/engine-node'
import type { AllowExplanation } from '../src/explain-allow'

const main = 'nginx.conf'

const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const inHttp = (...lines: string[]) => `events {}\nhttp {\n${lines.join('\n')}\n}\n`
const inServer = (...lines: string[]) => inHttp('server {', ...lines, '}')

const open = (line: number, more: Partial<AllowExplanation> = {}): AllowExplanation => ({
  kind: 'allow',
  file: main,
  line,
  allow: '10.0.0.1',
  block: 'location',
  isDenied: false,
  add: 'deny all;',
  fixed: null,
  ...more,
})
const onOneLine = (fixed: string | null) => ({ add: null, fixed })

const reported: [text: string, found: AllowExplanation[]][] = [
  [
    inServer('location /a { allow 10.0.0.1; }', 'location /b { allow 10.0.0.1; deny all; }'),
    [open(4, onOneLine('location /a { allow 10.0.0.1; deny all; }'))],
  ],
  [
    inServer('deny all;', 'location /a { allow 10.0.0.1; }'),
    [open(5, { isDenied: true, ...onOneLine('location /a { allow 10.0.0.1; deny all; }') })],
  ],
  [inServer('location /a {', 'allow 10.0.0.1;', '}'), [open(5)]],
  [inServer('location /a {', 'allow "10.0.0.1"; # あ', '}'), [open(5)]],
  [inServer('location /a {', 'allow 192.168.0.0/16;', 'allow 10.0.0.1;', 'root /a;', '}'), [open(6)]],
  [inServer('location /a {', 'allow 192.168.0.0/16; allow 10.0.0.1;', '}'), [open(5)]],
  [inServer('location /a {', 'allow', '10.0.0.1;', '}'), [open(5, onOneLine(null))]],
  [inServer('allow 10.0.0.1;', 'location /a { deny all; }'), [open(4, { block: 'server' })]],
  [inHttp('deny all;', 'server {', 'allow 10.0.0.1;', '}'), [open(5, { block: 'server', isDenied: true })]],
  [inHttp('allow 10.0.0.1;', 'server { listen 81; }'), [open(3, { block: 'http' })]],
  [inServer('location /a {', 'deny all;', 'location /a/b {', 'allow 10.0.0.1;', '}', '}'), [open(7, { isDenied: true })]],
  [inServer('location /a {', 'allow 10.0.0.1;', 'location /a/b { deny all; }', '}'), [open(5)]],
  [inServer('satisfy any;', 'location /a {', 'satisfy all;', 'allow 10.0.0.1;', '}'), [open(7)]],
  [inServer('location /a {', 'allow 10.0.0.1;', 'if ($arg_a) { return 403; }', '}'), [open(5)]],
  [inServer('include a.conf;', 'location /a {', 'include fastcgi_params;', 'allow 10.0.0.1;', '}'), [open(7)]],
]

const quiet = [
  inServer('location /a { allow 10.0.0.1; deny all; }'),
  inServer('location /a { deny 10.0.0.2; allow 10.0.0.1; }'),
  inServer('deny all;', 'location /a { allow all; }'),
  inServer('location /a { allow 10.0.0.1; allow "all"; }'),
  inServer('location /a { allow 0.0.0.0/0; }'),
  inServer('allow 10.0.0.1;', 'deny all;', 'location /a { root /a; }'),
  inServer('location /a { satisfy any; allow 10.0.0.1; auth_basic a; auth_basic_user_file a; }'),
  inServer('satisfy ANY;', 'location /a { allow 10.0.0.1; }'),
  inServer('location /a { allow 10.0.0.1; include a.conf; }'),
  inServer('location /a { allow 10.0.0.1; return 204; }'),
  inServer('return 204;', 'allow 10.0.0.1;', 'location /a { allow 10.0.0.1; }'),
  inServer('location /a { limit_except GET { allow 10.0.0.1; } }'),
  `events {}\nstream { server { listen 81; allow 10.0.0.1; proxy_pass 127.0.0.1:82; } }`,
]

describe.each(['1.18', '1.30'])('an allow without a deny, on nginx %s', (nginx) => {
  it.each(reported)('is reported: %s', (text, found) => {
    for (const given of [text, new TextEncoder().encode(text)]) {
      const answer = answerOf({ [main]: given }, nginx)
      expect(answer.error).toBeNull()
      expect(answer.allows).toEqual(found)
      expect(checkView(answer).allows).toEqual(found)
    }
  })

  it.each(quiet)('is left alone: %s', (text) => {
    const answer = answerOf(text, nginx)
    expect(answer.error).toBeNull()
    expect(answer).not.toHaveProperty('allows')
  })

  it('is reported once in a file that two locations include, unless a deny follows there', () => {
    const files = (...rest: string[]) => ({
      [main]: inServer(...['/a', '/b'].map((path) => `location ${path} { include a.conf; ${rest.join(' ')} }`)),
      'a.conf': 'allow 10.0.0.1;\n',
    })
    expect(answerOf(files(), nginx).allows).toEqual([open(1, { file: 'a.conf' })])
    expect(answerOf(files('deny all;'), nginx)).not.toHaveProperty('allows')
  })

  it('is reported next to an unrelated error', () => {
    const answer = answerOf(inServer('gzip maybe;', 'location /a {', 'allow 10.0.0.1;', '}'), nginx)
    expect(answer.error?.message).toContain('gzip')
    expect(answer.allows).toEqual([open(6)])
  })
})
