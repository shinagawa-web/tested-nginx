// The engine calls of the config check (#207), through src/engine-node.ts as the fake worker makes them.
import { describe, expect, it } from 'vitest'
import versions from '../data/versions.json'
import { checked } from '../src/checked'
import { filesOf } from '../src/config-check'
import { check, engineParse, version } from '../src/engine-node'

const whole = (server: string) => ({ 'nginx.conf': `events {}\nhttp {\n${server}\n}\n` })
const none = { advice: [], conflicts: [], ignored: [], notes: [], warnings: [], wrapped: false }

it('reads the nginx minors of data/versions.json', () => {
  expect(version().versions.map((v) => v.minor)).toEqual(versions)
})

// ssl was deprecated in 1.15.0 and removed in 1.25.1; the engine reads 1.25 as 1.25.5.
it('follows the chosen nginx version: ssl on is deprecated in 1.24 and gone in 1.25', () => {
  const files = whole('server { listen 443 ssl; ssl on; ssl_certificate a.crt; ssl_certificate_key a.key; }')
  const at = { file: 'nginx.conf', line: 3 }
  expect(check(files, 'nginx.conf', '1.24')).toEqual({
    ...none,
    error: null,
    notes: [
      { ...at, message: `"ssl on" is accepted by nginx; twinx's server does not run it` },
      { ...at, message: 'not checked: file "a.crt" in "ssl_certificate" was not given' },
      { ...at, message: 'not checked: file "a.key" in "ssl_certificate_key" was not given' },
    ],
    warnings: [{ ...at, message: 'the "ssl" directive is deprecated, use the "listen ... ssl" directive instead' }],
    refused: false,
  })
  expect(check(files, 'nginx.conf', '1.25')).toEqual({ ...none, error: { ...at, message: 'unknown directive "ssl"' }, refused: true })
})

it('refuses an unknown directive with a note, not an error', () => {
  expect(check(whole('server { no_such_directive on; }'), 'nginx.conf', '1.30')).toEqual({
    ...none,
    error: null,
    notes: [{ file: 'nginx.conf', line: 3, message: 'unknown directive "no_such_directive", perhaps from a third-party module' }],
    refused: true,
  })
})

// What the worker answers to a check (src/checked.ts), with the real engine.
describe('the top-level names of a check', () => {
  const checkOf = (text: string) => {
    const read = filesOf(text)
    if (!read) throw new Error('nothing to check')
    return checked({ check, parse: engineParse }, read.files, read.main, '1.30')
  }
  const names = (text: string) => checkOf(text).topLevel

  it('names the top-level directives of the text, in order', () => {
    expect(names('location / {}')).toEqual(['location'])
    expect(names('server {}')).toEqual(['server'])
    expect(names('events {} http {}')).toEqual(['events', 'http'])
  })

  it('names nothing for a syntax error, and the check still answers', () => {
    const text = 'http { server {'
    expect(checkOf(text)).toEqual({ ...check({ 'nginx.conf': text }, 'nginx.conf', '1.30'), topLevel: [] })
    expect(checkOf(text).error).toMatchObject({ message: 'unexpected end of file, expecting "}"' })
  })

  it('names only the directives of the main file of nginx -T output, not those of its includes', () => {
    const dump = [
      'nginx: the configuration file /etc/nginx/nginx.conf syntax is ok',
      'nginx: configuration file /etc/nginx/nginx.conf test is successful',
      '# configuration file /etc/nginx/nginx.conf:',
      'user nginx;',
      'events {}',
      'include /etc/nginx/modules.conf;',
      'http { include /etc/nginx/conf.d/*.conf; }',
      '',
      '# configuration file /etc/nginx/modules.conf:',
      'worker_rlimit_nofile 1024;',
      '',
      '# configuration file /etc/nginx/conf.d/site.conf:',
      'server { listen 80; location / {} }',
      '',
    ].join('\n')
    expect(names(dump)).toEqual(['user', 'events', 'http'])
  })

  it('names the directives of a fragment whose include was not given', () => {
    expect(names('include snippets/ssl.conf;\nlocation / {}')).toEqual(['location'])
  })
})
