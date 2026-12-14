import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'

describe('useViewportBreakpoint', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('classifies desktop (>= 1024), tablet (768..1023), and compact (< 768) and updates on resize', async () => {
    const listeners = new Set<() => void>()
    const win = {
      innerWidth: 1280,
      addEventListener: (_event: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_event: string, fn: () => void) => listeners.delete(fn)
    }
    vi.stubGlobal('window', win)

    const { useViewportBreakpoint } = await import('../useViewportBreakpoint')
    const bp = useViewportBreakpoint()

    expect(bp.width.value).toBe(1280)
    expect(bp.tier.value).toBe('desktop')
    expect(bp.isDesktop.value).toBe(true)
    expect(bp.isTablet.value).toBe(false)
    expect(bp.isCompact.value).toBe(false)

    const setWidth = (w: number) => {
      win.innerWidth = w
      for (const fn of listeners) fn()
    }

    setWidth(1024)
    expect(bp.tier.value).toBe('desktop')

    setWidth(1023)
    expect(bp.tier.value).toBe('tablet')
    expect(bp.isTablet.value).toBe(true)

    setWidth(768)
    expect(bp.tier.value).toBe('tablet')

    setWidth(767)
    expect(bp.tier.value).toBe('compact')
    expect(bp.isCompact.value).toBe(true)

    setWidth(380)
    expect(bp.tier.value).toBe('compact')
    expect(bp.width.value).toBe(380)
  })
})
