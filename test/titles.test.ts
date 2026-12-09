import { describe, expect, it } from 'vitest'
import { changes, versionInTitle } from '../src/data'

const titled = changes.filter((c) => c.title != null)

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
