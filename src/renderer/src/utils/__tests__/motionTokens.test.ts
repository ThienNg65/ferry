// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FERRY_INTERACTION_LIMITS,
  FERRY_MOTION_TOKENS,
  animateInterruptible,
  cancelActiveAnimation,
  getDirectionalSlideX,
  getDirectoryDepth,
  getDirectoryTransitionOffsetY,
  prefersReducedMotion
} from '../motionTokens'

function mockReducedMotion(matches: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? matches : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  )
}

describe('motionTokens', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('exposes canonical durations with exits faster than standard entrances', () => {
    expect(FERRY_MOTION_TOKENS.duration).toEqual({
      instant: 100,
      fast: 120,
      exit: 140,
      standard: 170,
      panel: 210,
      considered: 360,
      spring: 440
    })
    expect(FERRY_MOTION_TOKENS.duration.exit).toBeLessThan(FERRY_MOTION_TOKENS.duration.standard)
  })

  it('exposes CSS cubic-bezier curves and critically damped linear() spring curve', () => {
    expect(FERRY_MOTION_TOKENS.ease.emphasized).toBe('cubic-bezier(0.16, 1, 0.3, 1)')
    expect(FERRY_MOTION_TOKENS.ease.standard).toBe('cubic-bezier(0.22, 1, 0.36, 1)')
    expect(FERRY_MOTION_TOKENS.ease.out).toBe('cubic-bezier(0.2, 0.8, 0.2, 1)')
    expect(FERRY_MOTION_TOKENS.ease.exit).toBe('cubic-bezier(0.7, 0, 0.84, 0)')
    expect(FERRY_MOTION_TOKENS.ease.inOut).toBe('cubic-bezier(0.65, 0, 0.35, 1)')
    expect(FERRY_MOTION_TOKENS.ease.spring.startsWith('linear(0,')).toBe(true)
    expect(FERRY_MOTION_TOKENS.ease.spring.endsWith(', 1)')).toBe(true)
  })

  it('detects prefers-reduced-motion media query safely', () => {
    mockReducedMotion(false)
    expect(prefersReducedMotion()).toBe(false)

    mockReducedMotion(true)
    expect(prefersReducedMotion()).toBe(true)
  })

  it('computes normalized depth and directional vertical offset for directory navigation', () => {
    expect(getDirectoryDepth('/')).toBe(0)
    expect(getDirectoryDepth('C:\\')).toBe(0)
    expect(getDirectoryDepth('/var/log/')).toBe(2)
    expect(getDirectoryDepth('C:\\Users\\ferry\\logs')).toBe(3)

    expect(getDirectoryTransitionOffsetY('/var', '/var/log')).toBe(6)
    expect(getDirectoryTransitionOffsetY('/var/log', '/var')).toBe(-6)
    expect(getDirectoryTransitionOffsetY('/var/log', '/var/tmp')).toBe(6)
    expect(getDirectoryTransitionOffsetY('C:\\Users\\ferry', 'C:\\Users')).toBe(-6)
    expect(getDirectoryTransitionOffsetY('C:\\', 'C:\\Users')).toBe(6)
  })

  it('exposes interaction safety limits and directional horizontal slide offsets', () => {
    expect(FERRY_INTERACTION_LIMITS.maxFlipListItems).toBe(60)
    expect(FERRY_INTERACTION_LIMITS.magneticMaxPx).toBe(3)
    expect(FERRY_INTERACTION_LIMITS.undoWindowMs).toBe(5000)
    expect(FERRY_INTERACTION_LIMITS.dragThresholdPx).toBe(4)
    expect(getDirectionalSlideX('forward')).toBe(12)
    expect(getDirectionalSlideX('back')).toBe(-12)
    expect(getDirectionalSlideX('back', 8)).toBe(-8)
  })

  it('cancels prior animation immediately when animateInterruptible is called mid-flight', () => {
    mockReducedMotion(false)
    const el = document.createElement('div')
    const cancelFirst = vi.fn()
    const cancelSecond = vi.fn()
    const animateMock = vi
      .fn()
      .mockReturnValueOnce({ cancel: cancelFirst, onfinish: null, oncancel: null } as unknown as Animation)
      .mockReturnValueOnce({ cancel: cancelSecond, onfinish: null, oncancel: null } as unknown as Animation)
    el.animate = animateMock

    animateInterruptible(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 170 })
    animateInterruptible(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 140 })

    expect(cancelFirst).toHaveBeenCalledTimes(1)
    expect(cancelSecond).not.toHaveBeenCalled()

    cancelActiveAnimation(el)
    expect(cancelSecond).toHaveBeenCalledTimes(1)
  })

  it('skips WAAPI animation under prefers-reduced-motion', () => {
    mockReducedMotion(true)
    const el = document.createElement('div')
    const animateMock = vi.fn()
    el.animate = animateMock

    const anim = animateInterruptible(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 170 })
    expect(anim).toBeNull()
    expect(animateMock).not.toHaveBeenCalled()
  })
})
