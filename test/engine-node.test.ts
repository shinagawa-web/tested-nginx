// The engine calls of the config check (#207), through src/engine-node.ts as the fake worker makes them.
import { expect, it } from 'vitest'
import versions from '../data/versions.json'
import { check, version } from '../src/engine-node'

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
