import { describe, expect, it } from 'vitest'
import { clampLocalPaneWidth, COLUMN_HIDE, computeLocalPanePercent } from './paneColumns'

describe('clampLocalPaneWidth', () => {
  it('keeps both panes at least 320px', () => {
    expect(clampLocalPaneWidth(10, 1000)).toBeCloseTo(32)
    expect(clampLocalPaneWidth(90, 1000)).toBeCloseTo(68)
    expect(clampLocalPaneWidth(50, 1000)).toBe(50)
  })
  it('never inverts on a very narrow viewport', () => {
    expect(clampLocalPaneWidth(10, 500)).toBe(50)
  })
})

describe('computeLocalPanePercent', () => {
  it('computes percentage relative to the panes container rather than window width', () => {
    // Window 1280px with 460px right dock leaves 820px for panes; dragging to 410px is 50%.
    expect(computeLocalPanePercent(410, 0, 820)).toBeCloseTo(50)
    // Offset container (e.g. left sidebar): 100px left + 410px into 820px container = 50%.
    expect(computeLocalPanePercent(510, 100, 820)).toBeCloseTo(50)
  })
  it('clamps to MIN_PANE_PX of the actual container width', () => {
    expect(computeLocalPanePercent(100, 0, 800)).toBeCloseTo(40)
    expect(computeLocalPanePercent(750, 0, 800)).toBeCloseTo(60)
  })
  it('falls back to 50% when container width is invalid', () => {
    expect(computeLocalPanePercent(200, 0, 0)).toBe(50)
  })
})

describe('COLUMN_HIDE', () => {
  it('hides remote columns as the pane narrows: access, then modified, then size', () => {
    const hidesBelow = (cls: string): number => Number(cls.match(/max-\[(\d+)px\]/)![1])
    const { permissions, modified, size } = COLUMN_HIDE.remote
    expect(hidesBelow(permissions)).toBeGreaterThan(hidesBelow(modified))
    expect(hidesBelow(modified)).toBeGreaterThan(hidesBelow(size))
  })
})
