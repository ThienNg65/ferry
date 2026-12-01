import { describe, expect, it } from 'vitest'
import { buildRailMarks, railMarkClass, railPositionToIndex, RAIL_PIN_CLASS } from './logRail'
import type { ParsedTailLine } from './tailLineCache'

const line = (i: number, level: ParsedTailLine['level']): ParsedTailLine => ({
  originalIndex: i,
  sequence: i,
  text: `l${i}`,
  level
})

describe('buildRailMarks', () => {
  it('lights the bucket containing errors, warnings, matches and pins', () => {
    const items = [line(0, 'info'), line(1, 'error'), line(2, 'warn'), line(3, 'info')]
    const marks = buildRailMarks(items, new Set([3]), new Set([0]), 4)
    expect(marks.map((m) => m.error)).toEqual([false, true, false, false])
    expect(marks.map((m) => m.warn)).toEqual([false, false, true, false])
    expect(marks.map((m) => m.match)).toEqual([false, false, false, true])
    expect(marks.map((m) => m.pinned)).toEqual([true, false, false, false])
  })

  it('merges many lines into fewer buckets and handles empty or non-finite input', () => {
    const items = Array.from({ length: 10 }, (_, i) => line(i, i === 9 ? 'error' : 'info'))
    const marks = buildRailMarks(items, new Set(), new Set(), 2)
    expect(marks.map((m) => m.error)).toEqual([false, true])
    expect(buildRailMarks([], new Set(), new Set(), 3)).toHaveLength(3)
    expect(buildRailMarks(items, new Set(), new Set(), Number.NaN)).toHaveLength(1)
    expect(buildRailMarks(items, new Set(), new Set(), Number.POSITIVE_INFINITY)).toHaveLength(1)
  })
})

describe('railPositionToIndex', () => {
  it('clamps to the valid range and guards non-finite inputs', () => {
    expect(railPositionToIndex(0.5, 10)).toBe(5)
    expect(railPositionToIndex(1.2, 10)).toBe(9)
    expect(railPositionToIndex(-1, 10)).toBe(0)
    expect(railPositionToIndex(0.5, 0)).toBe(0)
    expect(railPositionToIndex(Number.NaN, 10)).toBe(0)
    expect(railPositionToIndex(0.5, Number.NaN)).toBe(0)
  })
})

describe('railMarkClass', () => {
  const cell = { error: false, warn: false, match: false, pinned: false }
  it('uses semantic colours and lets errors win over warnings', () => {
    expect(railMarkClass({ ...cell, error: true, warn: true })).toBe('bg-error')
    expect(railMarkClass({ ...cell, warn: true })).toBe('bg-warning')
    expect(railMarkClass(cell)).toBeNull()
    expect(RAIL_PIN_CLASS).toBe('bg-info')
  })
})
