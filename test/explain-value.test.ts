import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'

const main = 'nginx.conf'
const inServer = (body: string) => `events {}\nhttp {\nserver {\n${body}\n}\n}\n`
const inLocation = (body: string) => inServer(`location / {\n${body}\n}`)
const explained = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx }).explanation
const value = (cause: string, directive: string, fixed: string[], line = 4) => ({
  kind: 'value',
  cause,
  directive,
  line,
  file: main,
  fixed,
})

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each([
    ['error_page 500, 502 /x;', 'error_page 500 502 /x;'],
    ['error_page 500,502, 503 /x;', 'error_page 500 502 503 /x;'],
    ['error_page 500, 502 "/a,b";', 'error_page 500 502 "/a,b";'],
    ['error_page 500, 502 /a,b;', 'error_page 500 502 /a,b;'],
    ['ssl_protocols TLSv1.2, TLSv1.3;', 'ssl_protocols TLSv1.2 TLSv1.3;'],
    ['ssl_protocols TLSv1.2,\nTLSv1.3;', 'ssl_protocols TLSv1.2 TLSv1.3;'],
    ['proxy_next_upstream error , timeout;', 'proxy_next_upstream error timeout;'],
    ['listen 443 ssl, default_server;', 'listen 443 ssl default_server;'],
    ['return 301, /x;', 'return 301 /x;'],
  ])('explains the commas in %s', (given, fixed) => {
    expect(explained(inServer(given), nginx)).toEqual(value('comma', given.split(' ')[0], [fixed]))
  })

  it.each(['limit_except GET, POST {', 'limit_except GET,POST {'])('explains the commas in %s', (given) => {
    expect(explained(inLocation(`${given}\ndeny all;\n}`), nginx)).toEqual(value('comma', 'limit_except', ['limit_except GET POST {'], 5))
  })

  it.each([
    ['allow 1.1.1.1 2.2.2.2;', 'allow 1.1.1.1;', 'allow 2.2.2.2;'],
    ['allow 1.1.1.1,2.2.2.2;', 'allow 1.1.1.1;', 'allow 2.2.2.2;'],
    ['deny 1.1.1.1, 2.2.2.0/24, ::1;', 'deny 1.1.1.1;', 'deny 2.2.2.0/24;', 'deny ::1;'],
    ['deny 1.1.1.1,\n"2.2.2.2";', 'deny 1.1.1.1;', 'deny "2.2.2.2";'],
  ])('splits %s', (given, ...fixed) => {
    expect(explained(inServer(given), nginx)).toEqual(value('one-address', given.split(' ')[0], fixed))
  })

  it.each(['include a.conf b/*.conf;', 'include a.conf, b/*.conf;'])('splits %s', (given) => {
    expect(explained(inServer(given), nginx)).toEqual(value('one-path', 'include', ['include a.conf;', 'include b/*.conf;']))
  })

  it.each([
    ['set a = b;', 'set $a b;'],
    ['set $a = b;', 'set $a b;'],
    ['set $a=b;', 'set $a b;'],
    ['set $a = "b, c = d";', 'set $a "b, c = d";'],
    ['root = /a;', 'root /a;'],
    ['gzip = on;', 'gzip on;'],
    ['listen = 80;', 'listen 80;'],
    ['proxy_set_header Host = $host;', 'proxy_set_header Host $host;'],
    ['add_header A = b;', 'add_header A b;'],
  ])('explains the = in %s', (given, fixed) => {
    expect(explained(inServer(given), nginx)).toEqual(value('equals', given.split(' ')[0], [fixed]))
  })

  it('explains a = outside of every block', () => {
    expect(explained('worker_processes = 4;\nevents {}\n', nginx)).toEqual(value('equals', 'worker_processes', ['worker_processes 4;'], 1))
  })

  it.each([
    'root /var/www/my site;',
    'root /a, /b;',
    'root = /a b;',
    'location = ~ /a {}',
    'allow 10.0.0.0 255.255.255.0;',
    'allow from 1.1.1.1;',
  ])('counts the values of %s', (given) => {
    expect(explained(inServer(given), nginx)).toMatchObject({ kind: 'value-count' })
  })

  it.each(['add_header A b, c;', 'add_header A "b, c" d;', 'allow 1.1.1.1 deny 2.2.2.2;', 'error_page 404 = /x y;'])(
    'explains nothing for %s',
    (given) => {
      expect(explained(inServer(given), nginx)).toBeUndefined()
    },
  )

  it('leaves a missing semicolon', () => {
    expect(explained(inServer('allow 1.1.1.1\nallow 2.2.2.2;'), nginx)).toMatchObject({ kind: 'missing-semicolon', text: 'allow 1.1.1.1' })
  })

  it.each([
    'location ~ ^/a{2,3}$ {\nerror_page 500, 502 /x;\n}',
    'location ~ "^/a{2,3}$" {\nerror_page 500, 502 /x;\n}',
    'if ($uri) {\nadd_header A "b, c" d;\n}',
  ])('leaves the regular expression or the quotes in %j', (given) => {
    expect(JSON.stringify(explained(inServer(given), nginx) ?? '')).not.toMatch(/\{2 3\}|b c/)
  })

  it('names the included file, with bytes and CRLF', () => {
    const own = 'location / {\r\n# あ\r\nif ($uri) {\r\nset $a = "あ";\r\n}\r\n}\r\n'
    const files = { [main]: inServer('include a.conf;'), 'a.conf': [...new TextEncoder().encode(own)] }
    expect(explained(files, nginx)).toEqual({ ...value('equals', 'set', ['set $a "あ";']), file: 'a.conf' })
  })
})
