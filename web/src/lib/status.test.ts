import { describe, expect, it } from 'vitest'
import { counts } from './status'

describe('counts', () => {
  it('is true for approved and for a missing status', () => {
    expect(counts({ status: 'approved' })).toBe(true)
    expect(counts({})).toBe(true)
  })

  it('is false for rejected and reversed', () => {
    expect(counts({ status: 'rejected' })).toBe(false)
    expect(counts({ status: 'reversed' })).toBe(false)
  })
})
