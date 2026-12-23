import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'

const main = 'nginx.conf'
const inServer = (body: string) => `events {}\nhttp {\nserver {\n${body}\n}\n}\n`
const said = (given: string | Files, nginx: string) => {
  const { error, explanation } = checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
  return { message: error?.message, explanation }
}
const wrong = (directive: string) => `"${directive}" directive invalid value`
const count = (directive: string) => `invalid number of arguments in "${directive}" directive`
const value = (cause: string, directive: string, ...fixed: string[]) => ({ kind: 'value', cause, directive, line: 4, file: main, fixed })

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each([
    ['client_max_body_size 10MB;', 'size', 'client_max_body_size 10m;'],
    ['client_max_body_size 10mb;', 'size', 'client_max_body_size 10m;'],
    ['client_max_body_size 10MiB;', 'size', 'client_max_body_size 10m;'],
    ['client_max_body_size 1GB;', 'size', 'client_max_body_size 1g;'],
    ['client_max_body_size "10 MB";', 'size', 'client_max_body_size "10m";'],
    ["client_max_body_size '10MB';", 'size', "client_max_body_size '10m';"],
    ['client_body_buffer_size 512KB;', 'size-no-g', 'client_body_buffer_size 512k;'],
    ['client_body_buffer_size 1GB;', 'size-no-g', 'client_body_buffer_size 1024m;'],
    ['client_body_buffer_size 1g;', 'size-no-g', 'client_body_buffer_size 1024m;'],
    ['proxy_buffers 8 16KB;', 'size-no-g', 'proxy_buffers 8 16k;'],
    ['proxy_read_timeout 60sec;', 'time', 'proxy_read_timeout 60s;'],
    ['proxy_read_timeout 60S;', 'time', 'proxy_read_timeout 60s;'],
    ['proxy_read_timeout 5min;', 'time', 'proxy_read_timeout 5m;'],
    ['proxy_read_timeout 1hour;', 'time', 'proxy_read_timeout 1h;'],
    ['proxy_read_timeout 500msec;', 'time', 'proxy_read_timeout 500ms;'],
    ['keepalive_timeout 60 seconds;', 'time', 'keepalive_timeout 60s;'],
    ['expires 30 days;', 'time', 'expires 30d;'],
    ['expires +2weeks;', 'time', 'expires +2w;'],
    ['expires 1 month;', 'time', 'expires 1M;'],
    ['expires modified 1year;', 'time', 'expires modified 1y;'],
  ])('explains the unit in %s', (given, cause, fixed) => {
    const [name] = given.split(' ')
    expect(said(inServer(given), nginx)).toEqual({ message: wrong(name), explanation: value(cause, name, fixed) })
  })

  it.each([
    ['client_max_body_size 10 M;', 'size', 'client_max_body_size 10m;'],
    ['proxy_buffers 8 16 k;', 'size-no-g', 'proxy_buffers 8 16k;'],
    ['proxy_read_timeout 60 s;', 'time', 'proxy_read_timeout 60s;'],
    ['proxy_read_timeout 5 minutes;', 'time', 'proxy_read_timeout 5m;'],
    ['expires modified 30 days;', 'time', 'expires modified 30d;'],
  ])('explains the space in %s', (given, cause, fixed) => {
    const [name] = given.split(' ')
    expect(said(inServer(given), nginx)).toEqual({ message: count(name), explanation: value(cause, name, fixed) })
  })

  it.each([
    ['proxy_cache_valid 200 10min;', 'time', 'proxy_cache_valid 200 10m;'],
    ['proxy_cache_valid 200 302 10 m;', 'time', 'proxy_cache_valid 200 302 10m;'],
    ['open_file_cache max=1000 inactive=60min;', 'time', 'open_file_cache max=1000 inactive=60m;'],
    ['resolver 1.1.1.1 valid=30sec;', 'time', 'resolver 1.1.1.1 valid=30s;'],
    ['ssl_session_cache shared:SSL:10MB;', 'size-no-g', 'ssl_session_cache shared:SSL:10m;'],
    ['access_log /a combined buffer=32KB flush=5min;', 'size-no-g', 'access_log /a combined buffer=32k flush=5m;'],
  ])('explains the unit inside the values of %s', (given, cause, fixed) => {
    expect(said(inServer(given), nginx).explanation).toEqual(value(cause, given.split(' ')[0], fixed))
  })

  it('explains the units of a cache path', () => {
    const given = 'events {}\nhttp {\n\nproxy_cache_path /c keys_zone=a:10M max_size=10GB inactive=60min;\n}\n'
    const fixed = 'proxy_cache_path /c keys_zone=a:10M max_size=10g inactive=60m;'
    expect(said(given, nginx).explanation).toEqual(value('size', 'proxy_cache_path', fixed))
  })

  it.each([
    ['proxy_read_timeout 5M;', 'time'],
    ['proxy_read_timeout 5 M;', 'time'],
    ['expires 5 M;', 'time'],
    ['proxy_read_timeout 1month;', 'time'],
    ['proxy_read_timeout 10MB;', 'time'],
    ['client_max_body_size 10TB;', 'size'],
    ['client_max_body_size 10sec;', 'size'],
    ['client_max_body_size 10min;', 'size'],
  ])('gives no line for %s', (given, cause) => {
    expect(said(inServer(given), nginx).explanation).toEqual(value(cause, given.split(' ')[0]))
  })

  it.each(['proxy_read_timeout 1.5m;', 'client_max_body_size $a;', 'client_max_body_size big;', 'client_max_body_size 1x2m;'])(
    'explains nothing for %s',
    (given) => {
      expect(said(inServer(given), nginx)).toEqual({ message: wrong(given.split(' ')[0]), explanation: undefined })
    },
  )

  it.each(['root /var/www/my site;', 'client_max_body_size 10 20;', 'client_max_body_size 10 M b;'])('counts the values of %s', (given) => {
    expect(said(inServer(given), nginx).explanation).toMatchObject({ kind: 'value-count' })
  })

  it('leaves a missing semicolon', () => {
    const { explanation } = said(inServer('client_max_body_size 10m\nroot /a;'), nginx)
    expect(explanation).toMatchObject({ kind: 'missing-semicolon', text: 'client_max_body_size 10m' })
  })

  it('names the included file, in nested blocks', () => {
    const files = { [main]: inServer('include a.conf;'), 'a.conf': 'location / {\nif ($uri) {\nexpires 30days;\n}\n}\n' }
    expect(said(files, nginx).explanation).toEqual({ ...value('time', 'expires', 'expires 30d;'), line: 3, file: 'a.conf' })
  })

  it('reads bytes and CRLF', () => {
    const given = inServer('expires # あ\r\n30 days;').replaceAll('\n', '\r\n')
    const files = { [main]: [...new TextEncoder().encode(given)] }
    expect(said(files, nginx).explanation).toEqual(value('time', 'expires', 'expires 30d;'))
  })

  it.each([
    'client_max_body_size 1m; proxy_read_timeout 60sec; proxy_send_timeout x;',
    'proxy_read_timeout 60sec; proxy_send_timeout 60sec;',
  ])('finds the directive in the line %s', (given) => {
    expect(said(inServer(given), nginx).explanation).toEqual(value('time', 'proxy_read_timeout', 'proxy_read_timeout 60s;'))
  })
})
