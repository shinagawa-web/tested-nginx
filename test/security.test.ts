import { describe, expect, it } from 'vitest'
import { patchOf, securityFixes, V } from '../src/data'
import { makeRender } from '../src/render'
import { fixesBetween, hasFix, type SecurityFix } from '../src/security'
import { securityRows } from '../src/upgrade'

const fix = (mainline: string, stable: string[] = []): SecurityFix => ({ cves: ['CVE-0000-1'], advisory: '', mainline, stable, text: '' })

describe('hasFix', () => {
  it('counts a mainline fix for every later minor', () => {
    const f = fix('1.29.7', ['1.28.3'])
    expect(hasFix(f, '1.30.0')).toBe(true)
    expect(hasFix(f, '1.31.10')).toBe(true)
  })

  it('needs the release itself or a later patch in the same minor', () => {
    const f = fix('1.29.7', ['1.28.3'])
    expect(hasFix(f, '1.29.6')).toBe(false)
    expect(hasFix(f, '1.29.7')).toBe(true)
    expect(hasFix(f, '1.28.2')).toBe(false)
    expect(hasFix(f, '1.28.3')).toBe(true)
    expect(hasFix(f, '1.28.10')).toBe(true)
  })

  it('does not count a backport for an older stable minor without its own release', () => {
    const f = fix('1.31.0', ['1.30.1'])
    expect(hasFix(f, '1.28.3')).toBe(false)
    expect(hasFix(f, '1.29.8')).toBe(false)
    expect(hasFix(f, '1.30.1')).toBe(true)
  })

  it('does not count a stable backport for the next mainline', () => {
    expect(hasFix(fix('1.31.9', ['1.30.7']), '1.31.0')).toBe(false)
  })

  it('leaves a minor without a backport unfixed', () => {
    const f = fix('1.31.2')
    expect(hasFix(f, '1.30.8')).toBe(false)
    expect(hasFix(f, '1.31.2')).toBe(true)
  })
})

describe('fixesBetween', () => {
  const a = fix('1.29.7', ['1.28.3'])
  const b = fix('1.31.0', ['1.30.1'])
  it('lists the fixes the old patch lacks and the new one has', () => {
    expect(fixesBetween([a, b], '1.28.2', '1.30.8')).toEqual([a, b])
    expect(fixesBetween([a, b], '1.28.3', '1.30.8')).toEqual([b])
    expect(fixesBetween([a, b], '1.30.1', '1.31.10')).toEqual([])
  })
})

describe('security data', () => {
  it('has entries with CVE ids, a mainline release and text', () => {
    expect(securityFixes.length).toBeGreaterThan(0)
    for (const f of securityFixes) {
      expect(f.cves.length).toBeGreaterThan(0)
      for (const id of f.cves) expect(id).toMatch(/^CVE-\d{4}-\d+$/)
      expect(f.mainline).toMatch(/^1\.\d*[13579]\.\d+$/)
      for (const s of f.stable) expect(s).toMatch(/^1\.\d*[02468]\.\d+$/)
      expect(f.text).not.toBe('')
      expect(f.advisory).not.toBe('')
    }
  })

  it('upgrade props give the same list as fixesBetween', () => {
    const p = makeRender('en').upgradeProps([], V[0], V[V.length - 1], '')
    for (const [x, y] of [
      ['1.28', '1.30'],
      ['1.18', '1.31'],
      ['1.30', '1.31'],
    ])
      expect(securityRows(p, x, y).length).toBe(fixesBetween(securityFixes, patchOf[x], patchOf[y]).length)
    expect(securityRows(p, '1.30', '1.28')).toEqual([])
  })
})
