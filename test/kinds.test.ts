import { describe, expect, it } from 'vitest'
import { changes, kindOf } from '../src/data'

const byId = (id: string) => changes.find((c) => c.id === id)!

describe('kindOf', () => {
  it('calls a start test that starts again after an earlier break a change, not an addition', () => {
    const c = byId('proxy-ssl-certificate-empty-accepted')
    expect(c.temporary).toBe(true)
    expect(kindOf(c)).toBe('changed')
  })

  it('calls a start test that stops starting only until a later fix a change, not a removal', () => {
    const c = byId('proxy-ssl-certificate-empty-refused')
    expect(c.temporary).toBe(true)
    expect(kindOf(c)).toBe('changed')
  })

  it('calls a start test that stops starting for good a removal', () => {
    const c = byId('ssl-directive-removed')
    expect(c.temporary).toBeUndefined()
    expect(kindOf(c)).toBe('removed')
  })

  it('calls a start test that never started before an addition', () => {
    const c = byId('ssl-certificate-cache')
    expect(c.temporary).toBeUndefined()
    expect(kindOf(c)).toBe('added')
  })
})
