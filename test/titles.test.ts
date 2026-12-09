import { describe, expect, it } from 'vitest'
import { changes, versionInTitle } from '../src/data'

const titled = changes.filter((c) => c.title != null)

describe('versionInTitle', () => {
  it.each(['nginx 1.31 rejects it', 'since 1.25.3', 'before 1.18.0 it worked'])('rejects %s', (x) => {
    expect(x).toMatch(versionInTitle)
  })

  it.each(['HTTP/1.0 requests are rejected', 'sends HTTP/1.1 to the backend', 'TLSv1.3 is used', 'HTTP/2.0 and TLSv1.2'])(
    'allows %s',
    (x) => {
      expect(x).not.toMatch(versionInTitle)
    },
  )

  it('rejects an nginx version next to a protocol version', () => {
    expect('HTTP/1.1 since 1.29').toMatch(versionInTitle)
  })
})

describe('hand-written titles', () => {
  it('has titled changes to check', () => {
    expect(titled.length).toBeGreaterThan(0)
  })

  it.each(titled.map((c) => [c.id, c] as const))('%s: has en and ja without version numbers', (_, c) => {
    for (const L of ['en', 'ja'] as const) {
      const x = c.title?.[L] ?? ''
      expect(x.trim()).not.toBe('')
      expect(x).not.toMatch(versionInTitle)
    }
  })
})
