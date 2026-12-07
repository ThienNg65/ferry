// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cancelSharedElementFlip,
  captureSharedElement,
  clearPendingSharedElementFlip,
  computeFlipTransform,
  consumeSharedElementFlip,
  playSharedElementFlip,
  siteIconFlipKey
} from '../sharedElementFlip'
import { FERRY_MOTION_TOKENS } from '../motionTokens'

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({})
  } as DOMRect
}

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

function createFakeElement(rect: DOMRect) {
  const el = document.createElement('div')
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect)
  const animations: Array<{ cancel: ReturnType<typeof vi.fn>; onfinish: (() => void) | null; oncancel: (() => void) | null }> = []
  const animate = vi.fn(() => {
    const anim = {
      cancel: vi.fn(),
      onfinish: null as (() => void) | null,
      oncancel: null as (() => void) | null
    }
    animations.push(anim)
    return anim as unknown as Animation
  })
  el.animate = animate as unknown as typeof el.animate
  return { el, animate, animations }
}

describe('sharedElementFlip', () => {
  beforeEach(() => {
    mockReducedMotion(false)
    clearPendingSharedElementFlip()
  })

  afterEach(() => {
    clearPendingSharedElementFlip()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('computes inverted translate3d and scale deltas from source to target rect', () => {
    const result = computeFlipTransform(
      { left: 20, top: 100, width: 28, height: 28 },
      { left: 320, top: 64, width: 36, height: 36 }
    )
    expect(result).not.toBeNull()
    expect(result?.dx).toBe(-300)
    expect(result?.dy).toBe(36)
    expect(result?.scaleX).toBeCloseTo(28 / 36)
    expect(result?.scaleY).toBeCloseTo(28 / 36)
    expect(result?.transform).toBe(`translate3d(-300px, 36px, 0) scale(${28 / 36}, ${28 / 36})`)
  })

  it('returns null for zero-size, non-finite, or negligible-delta rects', () => {
    const valid = { left: 10, top: 10, width: 36, height: 36 }
    expect(computeFlipTransform({ left: 0, top: 0, width: 0, height: 28 }, valid)).toBeNull()
    expect(computeFlipTransform(valid, { left: 0, top: 0, width: 36, height: 0 })).toBeNull()
    expect(computeFlipTransform({ left: Number.NaN, top: 0, width: 28, height: 28 }, valid)).toBeNull()
    expect(computeFlipTransform({ left: 10.2, top: 10.1, width: 36, height: 36 }, valid)).toBeNull()
  })

  it('plays WAAPI FLIP with canonical timing and cancels mid-flight animation on rapid re-trigger', () => {
    const { el, animate, animations } = createFakeElement(makeRect(300, 80, 36, 36))

    const first = playSharedElementFlip(el, { left: 20, top: 120, width: 28, height: 28 })
    expect(first).not.toBeNull()
    expect(animate).toHaveBeenCalledTimes(1)
    expect(animate).toHaveBeenLastCalledWith(
      [
        {
          transform: `translate3d(-280px, 40px, 0) scale(${28 / 36}, ${28 / 36})`,
          transformOrigin: 'top left'
        },
        {
          transform: 'translate3d(0, 0, 0) scale(1, 1)',
          transformOrigin: 'top left'
        }
      ],
      {
        duration: FERRY_MOTION_TOKENS.duration.panel,
        easing: FERRY_MOTION_TOKENS.ease.emphasized
      }
    )

    playSharedElementFlip(el, { left: 20, top: 180, width: 28, height: 28 })
    expect(animations[0].cancel).toHaveBeenCalledTimes(1)
    expect(animate).toHaveBeenCalledTimes(2)

    cancelSharedElementFlip(el)
    expect(animations[1].cancel).toHaveBeenCalledTimes(1)
  })

  it('consumes captured pointer source once, expires stale captures, and clears on mismatch', () => {
    vi.useFakeTimers()
    const key = siteIconFlipKey('site-1')
    const source = createFakeElement(makeRect(24, 140, 28, 28))
    const target = createFakeElement(makeRect(320, 72, 36, 36))

    captureSharedElement(key, source.el)
    expect(consumeSharedElementFlip(key, target.el)).not.toBeNull()
    expect(target.animate).toHaveBeenCalledTimes(1)

    expect(consumeSharedElementFlip(key, target.el)).toBeNull()
    expect(target.animate).toHaveBeenCalledTimes(1)

    captureSharedElement(key, source.el)
    expect(consumeSharedElementFlip(siteIconFlipKey('site-2'), target.el)).toBeNull()
    expect(consumeSharedElementFlip(key, target.el)).toBeNull()

    captureSharedElement(key, source.el)
    vi.advanceTimersByTime(400)
    expect(consumeSharedElementFlip(key, target.el)).toBeNull()
  })

  it('no-ops capture and playback when prefers-reduced-motion is enabled', () => {
    mockReducedMotion(true)
    const source = createFakeElement(makeRect(24, 140, 28, 28))
    const target = createFakeElement(makeRect(320, 72, 36, 36))

    captureSharedElement(siteIconFlipKey('site-1'), source.el)
    expect(consumeSharedElementFlip(siteIconFlipKey('site-1'), target.el)).toBeNull()
    expect(playSharedElementFlip(target.el, { left: 24, top: 140, width: 28, height: 28 })).toBeNull()
    expect(target.animate).not.toHaveBeenCalled()
  })
})
