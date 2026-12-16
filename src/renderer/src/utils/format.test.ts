import { describe, expect, it } from 'vitest'
import { formatCount, formatDateTime, formatShortDate, formatSpeed } from './format'

describe('formatShortDate', () => {
  it('uses one fixed-width "yyyy-MM-dd HH:mm" format for every year', () => {
    expect(formatShortDate(new Date(2026, 10, 10, 14, 32).toISOString())).toBe('2026-11-10 14:32')
    expect(formatShortDate(new Date(2025, 3, 3, 9, 5).toISOString())).toBe('2025-04-03 09:05')
  })

  it('returns an empty string for null', () => {
    expect(formatShortDate(null)).toBe('')
  })
})

describe('formatDateTime and formatSpeed', () => {
  it('formats a timestamp and returns an empty string for null', () => {
    expect(formatDateTime(new Date(2026, 10, 10, 14, 32).getTime())).toContain('2026')
    expect(formatDateTime(null)).toBe('')
  })

  it('formats a speed with the shared byte formatter', () => {
    expect(formatSpeed(1536)).toBe('1.5 KB/s')
  })
})

describe('formatCount', () => {
  it('keeps small numbers exact and compacts large ones', () => {
    expect(formatCount(0)).toBe('0')
    expect(formatCount(999)).toBe('999')
    expect(formatCount(1234)).toBe('1.2K')
    expect(formatCount(1_500_000)).toBe('1.5M')
  })
})
