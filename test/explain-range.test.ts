import type { Files } from '@shinagawa-web/twinx-engine'
import { describe, expect, it } from 'vitest'
import { checkByEngine } from '../src/engine-node'
import type { RangeExplanation } from '../src/explain-range'

const main = 'nginx.conf'
const inHttp = (body: string) => `events {}\nhttp {\n${body}\n}\n`
const inServer = (body: string) => inHttp(`server {\n${body}\n}`)
const answerOf = (given: string | Files, nginx: string) =>
  checkByEngine({ files: typeof given === 'string' ? { [main]: given } : given, main, nginx })
const range = (cause: RangeExplanation['cause'], directive: string, line: number, fixed: string | null = null, more = {}) => ({
  kind: 'range',
  cause,
  directive,
  line,
  file: main,
  fixed,
  ...more,
})
const LIMIT = 'limit_req_zone $uri zone=a:1m'

describe.each(['1.18', '1.30'])('at nginx %s', (nginx) => {
  it.each(['99999', '0', '65536', '127.0.0.1:99999', '[::]:0', '"99999"'])('explains the port of listen %s', (address) => {
    const { error, explanation } = answerOf(inServer(`listen ${address};`), nginx)
    expect(error?.message).toBe(`invalid port in "${address.replaceAll('"', '')}" of the "listen" directive`)
    expect(explanation).toEqual(range('port', 'listen', 4))
  })

  it.each([
    ['gzip_comp_level', '20', '1', '9'],
    ['gzip_comp_level', '0', '1', '9'],
    ['limit_req_status', '200', '400', '599'],
  ])('explains the number of %s %s', (directive, value, min, max) => {
    const { error, explanation } = answerOf(inServer(`${directive} ${value};`), nginx)
    expect(error?.message).toBe(`value must be between ${min} and ${max}`)
    expect(explanation).toEqual(range('number', directive, 4, null, { min, max }))
  })

  it.each(['200 /x', '600 /x', '404 200 /x'])('explains the status of error_page %s', (values) => {
    const { error, explanation } = answerOf(inServer(`error_page ${values};`), nginx)
    expect(error?.message).toMatch(/^value "\d+" must be between 300 and 599$/)
    expect(explanation).toEqual(range('status', 'error_page', 4))
  })

  it.each([
    ['1000', null],
    ['abc', null],
    ['abc "text"', null],
    ['$uri', null],
    ['www.a.example', null],
    ['"text"', 'return 200 "text";'],
    ["'a b'", "return 200 'a b';"],
    ['/b', 'return 302 /b;'],
    ['"/b"', 'return 302 "/b";'],
  ])('explains return %s', (values, fixed) => {
    const { error, explanation } = answerOf(inServer(`return ${values};`), nginx)
    expect(error?.message).toMatch(/^invalid return code "/)
    expect(explanation).toEqual(range('return', 'return', 4, fixed))
  })

  it.each(['5r/h', '5/s', '5r/min', '5r/S'])('explains rate=%s', (rate) => {
    const { error, explanation } = answerOf(inHttp(`${LIMIT} rate=${rate};`), nginx)
    expect(error?.message).toBe(`invalid rate "rate=${rate}"`)
    expect(explanation).toEqual(range('rate', 'limit_req_zone', 3))
  })

  it.each(['0r/s', '0.5r/s', 'r/s'])('says nothing about the unit of rate=%s', (rate) => {
    const { error, explanation } = answerOf(inHttp(`${LIMIT} rate=${rate};`), nginx)
    expect([error?.message, explanation]).toEqual([`invalid rate "rate=${rate}"`, undefined])
  })

  it.each([
    ['limit_req_zone $uri zone=a:1k rate=5r/s;', 'limit_req_zone $uri zone=a:1m rate=5r/s;'],
    ['limit_req_zone $uri "zone=a:1k" rate=5r/s;', 'limit_req_zone $uri zone=a:1m rate=5r/s;'],
    ['limit_conn_zone $uri zone=a:1k;', 'limit_conn_zone $uri zone=a:1m;'],
    ['ssl_session_cache shared:SSL:1k;', 'ssl_session_cache shared:SSL:1m;'],
    ['proxy_cache_path /tmp/a levels=1:2 keys_zone=a:1k;', 'proxy_cache_path /tmp/a levels=1:2 keys_zone=a:1m;'],
    ['fastcgi_cache_path /tmp/a keys_zone=a:1k;', 'fastcgi_cache_path /tmp/a keys_zone=a:1m;'],
  ])('explains the size in %s', (body, fixed) => {
    const { error, explanation } = answerOf(inHttp(body), nginx)
    expect(error?.message).toMatch(/^(?:zone|session cache|keys zone) ".+:1k" is too small$/)
    expect(explanation).toEqual(range('memory', body.split(' ')[0], 3, fixed))
  })

  it.each([
    ['ssl_session_cache shared:SSL;', 'shared:SSL', 'ssl_session_cache shared:SSL:10m;'],
    ['ssl_session_cache builtin:1000 "shared:SSL";', 'shared:SSL', 'ssl_session_cache builtin:1000 shared:SSL:10m;'],
    ['ssl_session_cache shared:SSL 1m;', 'shared:SSL', 'ssl_session_cache shared:SSL:1m;'],
    ['limit_req_zone $uri zone=a rate=5r/s;', 'zone=a', 'limit_req_zone $uri zone=a:10m rate=5r/s;'],
    ['proxy_cache_path /tmp/a keys_zone=a;', 'keys_zone=a', 'proxy_cache_path /tmp/a keys_zone=a:10m;'],
  ])('explains the size left out of %s', (body, value, fixed) => {
    const { error, explanation } = answerOf(inHttp(body), nginx)
    expect(error?.message).toMatch(/^invalid (?:session cache|(?:keys )?zone size) "/)
    expect(explanation).toEqual(range('no-size', body.split(' ')[0], 3, fixed, { value }))
  })

  it.each(['proxy_cache_path', 'fastcgi_cache_path'])('explains %s without a keys_zone', (directive) => {
    const { error, explanation } = answerOf(inHttp(`${directive} /tmp/a levels=1:2;`), nginx)
    expect(error?.message).toBe('"proxy_cache_path" must have "keys_zone" parameter')
    expect(explanation).toEqual(range('no-zone', directive, 3))
  })

  it('takes the keys_zone that the page shows', () => {
    const cache = 'proxy_cache_path /tmp/a levels=1:2 keys_zone=my_cache:10m;\nproxy_cache my_cache;'
    expect(answerOf(inHttp(cache), nginx).error).toBeNull()
  })

  it.each([
    ['limit_req_zone zone=a:1m $uri rate=5r/s;', 'limit_req_zone $uri zone=a:1m rate=5r/s;'],
    ['limit_req_zone zone=a:1m rate=5r/s "$uri";', 'limit_req_zone "$uri" zone=a:1m rate=5r/s;'],
    ['limit_conn_zone zone=a:1m $uri$host;', 'limit_conn_zone $uri$host zone=a:1m;'],
  ])('puts the key first in %s', (body, fixed) => {
    const { error, explanation } = answerOf(inHttp(body), nginx)
    expect(error?.message).toMatch(/^invalid parameter "\$/)
    expect(explanation).toEqual(range('key', body.split(' ')[0], 3, fixed))
  })

  it('says nothing about a second key', () => {
    expect(answerOf(inHttp('limit_req_zone $uri zone=a:1m $host;'), nginx)).not.toHaveProperty('explanation')
  })

  it.each([
    'server { listen 65535; }',
    'gzip_comp_level 9;',
    'server { error_page 300 599 /x; }',
    'server { return 404; }',
    'server { return https://a.example; }',
    `${LIMIT} rate=5r/m;`,
    'limit_req_zone $uri zone=a:32k rate=5r/s;',
    'ssl_session_cache shared:SSL:1m;',
  ])('says nothing about %s', (body) => {
    const { error, explanation } = answerOf(inHttp(body), nginx)
    expect([error, explanation]).toEqual([null, undefined])
  })

  it.each<{ what: string; given: Files; explanation: object }>([
    {
      what: 'an included file',
      given: { [main]: inServer('include a.conf;'), 'a.conf': '\nreturn /b;' },
      explanation: { ...range('return', 'return', 2, 'return 302 /b;'), file: 'a.conf' },
    },
    {
      what: 'bytes',
      given: { [main]: [...new TextEncoder().encode(inServer('# あ\nreturn "あ";'))] },
      explanation: range('return', 'return', 5, 'return 200 "あ";'),
    },
  ])('finds the value in $what', ({ given, explanation }) => {
    expect(answerOf(given, nginx).explanation).toEqual(explanation)
  })
})
