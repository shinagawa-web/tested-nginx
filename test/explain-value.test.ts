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

  it.each([
    ['ssl_ciphers A:\nB;', 'ssl_ciphers', 4, 5],
    ['ssl_ciphers\nA:\n  B:\n  C;', 'ssl_ciphers', 5, 7],
    ['location ~* .(ogg|jpg\n|gif)$ {}', 'location', 4, 5],
    ['location ~* .(ogg|\njpg)$ {}', 'location', 4, 5],
    ['fastcgi_param SCRIPT_FILENAME /usr/share/\nhtml$fastcgi_script_name;', 'fastcgi_param', 4, 5],
    ['root /var/www\n/html;', 'root', 4, 5],
    ['proxy_read_timeout 60sec; root /var/\nwww;', 'root', 4, 5],
  ])('explains the line break in %j', (given, directive, line, last) => {
    expect(explained(inServer(given), nginx)).toEqual({ ...value('line-break', directive, [], line), last })
  })

  it('explains a line break with CRLF in bytes', () => {
    const given = inServer('# あ\nssl_ciphers A:\nB;').replaceAll('\n', '\r\n')
    const files = { [main]: [...new TextEncoder().encode(given)] }
    expect(explained(files, nginx)).toEqual({ ...value('line-break', 'ssl_ciphers', [], 5), last: 6 })
  })

  it.each(['root /var/www/\nindex a;', 'ssl_ciphers A:\nssl_protocols TLSv1.2;'])('takes %j for a missing semicolon', (given) => {
    expect(explained(inServer(given), nginx)).toMatchObject({ kind: 'missing-semicolon', line: 4 })
  })

  it.each(['root /var/www\nmy;', 'root "/var/"\n"www";', 'root /var/\n# a\nwww;', 'root /var/\nwww b;'])('does not join %j', (given) => {
    expect(explained(inServer(given), nginx)).toBeUndefined()
  })

  it.each([
    ['gzip true;', 'true', 'gzip on;'],
    ['gzip "YES";', 'YES', 'gzip on;'],
    ['autoindex 1;', '1', 'autoindex on;'],
    ['server_tokens no;', 'no', 'server_tokens off;'],
    ['proxy_buffering 0;', '0', 'proxy_buffering off;'],
    ['expires none;', 'none', 'expires off;'],
  ])('explains the value of %s', (given, own, fixed) => {
    expect(explained(inServer(given), nginx)).toEqual({ ...value('not-value', given.split(' ')[0], [fixed]), value: own })
  })

  it.each(['no', '0', 'none'])('explains proxy_redirect %s', (own) => {
    const fixed = ['proxy_redirect off;']
    expect(explained(inLocation(`proxy_redirect ${own};`), nginx)).toEqual({
      ...value('not-value', 'proxy_redirect', fixed, 5),
      value: own,
    })
  })

  it('says that limit_req has no off', () => {
    const noOff = value('no-off', 'limit_req', [])
    expect(explained(inServer('limit_req off;'), nginx)).toEqual({ ...noOff, inLocation: false })
    expect(explained(inLocation('limit_req off;'), nginx)).toEqual({ ...noOff, line: 5, inLocation: true })
  })

  it.each(['gzip maybe;', 'proxy_redirect true;', 'client_max_body_size none;', 'proxy_read_timeout off;'])(
    'explains nothing for the value of %s',
    (given) => {
      expect(explained(inServer(given), nginx)).toBeUndefined()
    },
  )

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

  it.each(['include a last;', 'add_header A b, c;', 'add_header A "b, c" d;', 'allow 1.1.1.1 deny 2.2.2.2;', 'error_page 404 = /x y;'])(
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

it.each(['1.24', '1.30'])('explains proxy_redirect false at nginx %s', (nginx) => {
  const fixed = ['proxy_redirect off;']
  expect(explained(inLocation('proxy_redirect false;'), nginx)).toEqual({
    ...value('not-value', 'proxy_redirect', fixed, 5),
    value: 'false',
  })
})
