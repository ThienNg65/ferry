// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  HIDDEN_INDICATOR_GEOMETRY,
  buildIndicatorStyle,
  computeIndicatorGeometry,
  isSameIndicatorGeometry
} from '../travelingIndicator'

describe('travelingIndicator', () => {
  it('computes horizontal bar transform with scroll, border, and inset compensation', () => {
    const geometry = computeIndicatorGeometry({
      containerRect: { left: 100, top: 10, width: 300, height: 32 },
      targetRect: { left: 150, top: 10, width: 80, height: 32 },
      scrollOffset: { left: 40, top: 0 },
      borderOffset: { left: 1, top: 0 },
      axis: 'x',
      mode: 'bar',
      inset: 8
    })

    expect(geometry.visible).toBe(true)
    expect(geometry.offset).toBe(97)
    expect(geometry.size).toBe(64)
    expect(geometry.rowChanged).toBe(false)
    expect(geometry.transform).toBe('translate3d(97px, 0, 0)')
    expect(geometry.clipPath).toBe('')
  })

  it('computes vertical bar transform with inset and scrollTop', () => {
    const geometry = computeIndicatorGeometry({
      containerRect: { left: 0, top: 50, width: 48, height: 200 },
      targetRect: { left: 6, top: 130, width: 36, height: 36 },
      scrollOffset: { left: 0, top: 12 },
      axis: 'y',
      mode: 'bar',
      inset: 6
    })

    expect(geometry.visible).toBe(true)
    expect(geometry.offset).toBe(98)
    expect(geometry.size).toBe(24)
    expect(geometry.transform).toBe('translate3d(0, 98px, 0)')
  })

  it('computes rounded clip-path insets for pill mode without scaling distortion', () => {
    const geometry = computeIndicatorGeometry({
      containerRect: { left: 20, top: 10, width: 200, height: 36 },
      targetRect: { left: 30, top: 14, width: 64, height: 28 },
      containerContentSize: { width: 320, height: 36 },
      scrollOffset: { left: 60, top: 0 },
      axis: 'x',
      mode: 'pill',
      pillRadius: '6px'
    })

    expect(geometry.visible).toBe(true)
    expect(geometry.clipPath).toBe('inset(4px 186px 4px 70px round 6px)')
    expect(geometry.contentWidth).toBe(320)
    expect(geometry.contentHeight).toBe(36)
    expect(geometry.transform).toBe('')
  })

  it('computes vertical pill clip-path insets for sidebar tablists', () => {
    const geometry = computeIndicatorGeometry({
      containerRect: { left: 0, top: 0, width: 180, height: 240 },
      targetRect: { left: 4, top: 44, width: 172, height: 32 },
      axis: 'y',
      mode: 'pill',
      pillRadius: '0.5rem'
    })

    expect(geometry.visible).toBe(true)
    expect(geometry.clipPath).toBe('inset(44px 4px 164px 4px round 0.5rem)')
  })

  it('detects flex-wrap row changes beyond the subpixel jitter threshold', () => {
    const jitter = computeIndicatorGeometry({
      containerRect: { left: 0, top: 0, width: 200, height: 32 },
      targetRect: { left: 60, top: 3.5, width: 50, height: 26 },
      axis: 'x',
      mode: 'pill',
      previousCrossOffset: 2
    })
    expect(jitter.rowChanged).toBe(false)

    const wrapped = computeIndicatorGeometry({
      containerRect: { left: 0, top: 0, width: 200, height: 64 },
      targetRect: { left: 4, top: 34, width: 50, height: 26 },
      axis: 'x',
      mode: 'pill',
      previousCrossOffset: 2
    })
    expect(wrapped.rowChanged).toBe(true)
  })

  it('returns hidden geometry for null, zero-size, inset-collapsed, non-finite, or out-of-bounds targets', () => {
    const container = { left: 0, top: 0, width: 100, height: 32 }

    expect(
      computeIndicatorGeometry({ containerRect: container, targetRect: null, axis: 'x', mode: 'bar' })
    ).toEqual(HIDDEN_INDICATOR_GEOMETRY)

    expect(
      computeIndicatorGeometry({
        containerRect: container,
        targetRect: { left: 0, top: 0, width: 0, height: 32 },
        axis: 'x',
        mode: 'bar'
      })
    ).toEqual(HIDDEN_INDICATOR_GEOMETRY)

    expect(
      computeIndicatorGeometry({
        containerRect: container,
        targetRect: { left: 10, top: 0, width: 16, height: 32 },
        axis: 'x',
        mode: 'bar',
        inset: 8
      })
    ).toEqual(HIDDEN_INDICATOR_GEOMETRY)

    expect(
      computeIndicatorGeometry({
        containerRect: { left: Number.NaN, top: 0, width: 100, height: 32 },
        targetRect: { left: 10, top: 0, width: 40, height: 32 },
        axis: 'x',
        mode: 'bar'
      })
    ).toEqual(HIDDEN_INDICATOR_GEOMETRY)

    expect(
      computeIndicatorGeometry({
        containerRect: container,
        targetRect: { left: 120, top: 0, width: 40, height: 32 },
        axis: 'x',
        mode: 'pill'
      })
    ).toEqual(HIDDEN_INDICATOR_GEOMETRY)
  })

  it('builds bar and pill styles with token transitions, first-paint snap, and in-place fade-out', () => {
    const activeBar = computeIndicatorGeometry({
      containerRect: { left: 0, top: 0, width: 200, height: 32 },
      targetRect: { left: 20, top: 0, width: 60, height: 32 },
      axis: 'x',
      mode: 'bar'
    })

    const initialSnap = buildIndicatorStyle({
      geometry: activeBar,
      previousGeometry: null,
      axis: 'x',
      mode: 'bar',
      snapPosition: true,
      snapOpacity: true
    })
    expect(initialSnap.transition).toBe('none')
    expect(initialSnap.width).toBe('60px')
    expect(initialSnap.transform).toBe('translate3d(20px, 0, 0)')
    expect(initialSnap.opacity).toBe('1')
    expect(initialSnap.pointerEvents).toBe('none')

    const gliding = buildIndicatorStyle({
      geometry: activeBar,
      previousGeometry: activeBar,
      axis: 'x',
      mode: 'bar',
      snapPosition: false,
      snapOpacity: false
    })
    expect(gliding.transition).toContain('transform var(--ferry-motion-spring)')
    expect(gliding.transition).toContain('width var(--ferry-motion-spring)')
    expect(gliding.transition).toContain('var(--ferry-motion-fast)')

    const verticalBar = computeIndicatorGeometry({
      containerRect: { left: 0, top: 0, width: 48, height: 200 },
      targetRect: { left: 6, top: 40, width: 36, height: 32 },
      axis: 'y',
      mode: 'bar',
      inset: 4
    })
    const verticalStyle = buildIndicatorStyle({
      geometry: verticalBar,
      previousGeometry: verticalBar,
      axis: 'y',
      mode: 'bar',
      snapPosition: false,
      snapOpacity: false
    })
    expect(verticalStyle.height).toBe('24px')
    expect(verticalStyle.transform).toBe('translate3d(0, 44px, 0)')
    expect(verticalStyle.transition).toContain('height var(--ferry-motion-spring)')

    const reappearing = buildIndicatorStyle({
      geometry: activeBar,
      previousGeometry: null,
      axis: 'x',
      mode: 'bar',
      snapPosition: true,
      snapOpacity: false
    })
    expect(reappearing.transition).toBe('opacity var(--ferry-motion-fast) var(--ferry-motion-ease-out)')

    const fadingOut = buildIndicatorStyle({
      geometry: HIDDEN_INDICATOR_GEOMETRY,
      previousGeometry: activeBar,
      axis: 'x',
      mode: 'bar',
      snapPosition: false,
      snapOpacity: false
    })
    expect(fadingOut.opacity).toBe('0')
    expect(fadingOut.transform).toBe(activeBar.transform)
    expect(fadingOut.transition).toBe('opacity var(--ferry-motion-instant) var(--ferry-motion-ease-exit)')

    const fadingOutMidGlide = buildIndicatorStyle({
      geometry: HIDDEN_INDICATOR_GEOMETRY,
      previousGeometry: activeBar,
      axis: 'x',
      mode: 'bar',
      snapPosition: true,
      snapOpacity: false,
      preserveMoveTransition: true
    })
    expect(fadingOutMidGlide.opacity).toBe('0')
    expect(fadingOutMidGlide.transform).toBe(activeBar.transform)
    expect(fadingOutMidGlide.transition).toBe(
      'transform var(--ferry-motion-spring) var(--ferry-motion-ease-spring), width var(--ferry-motion-spring) var(--ferry-motion-ease-spring), opacity var(--ferry-motion-instant) var(--ferry-motion-ease-exit)'
    )

    const activePill = computeIndicatorGeometry({
      containerRect: { left: 0, top: 0, width: 200, height: 32 },
      targetRect: { left: 10, top: 2, width: 80, height: 28 },
      axis: 'x',
      mode: 'pill',
      pillRadius: '6px'
    })
    const pillStyle = buildIndicatorStyle({
      geometry: activePill,
      previousGeometry: activePill,
      axis: 'x',
      mode: 'pill',
      snapPosition: false,
      snapOpacity: false
    })
    expect(pillStyle.clipPath).toBe(activePill.clipPath)
    expect(pillStyle.width).toBe('200px')
    expect(pillStyle.height).toBe('32px')
    expect(pillStyle.transition).toContain('clip-path var(--ferry-motion-spring)')

    const pillFadingMidGlide = buildIndicatorStyle({
      geometry: HIDDEN_INDICATOR_GEOMETRY,
      previousGeometry: activePill,
      axis: 'x',
      mode: 'pill',
      snapPosition: true,
      snapOpacity: false,
      preserveMoveTransition: true
    })
    expect(pillFadingMidGlide.transition).toBe(
      'clip-path var(--ferry-motion-spring) var(--ferry-motion-ease-spring), opacity var(--ferry-motion-instant) var(--ferry-motion-ease-exit)'
    )
  })

  it('compares indicator geometries ignoring rowChanged', () => {
    const a = computeIndicatorGeometry({
      containerRect: { left: 0, top: 0, width: 200, height: 64 },
      targetRect: { left: 10, top: 34, width: 50, height: 26 },
      axis: 'x',
      mode: 'bar'
    })
    const b = computeIndicatorGeometry({
      containerRect: { left: 0, top: 0, width: 200, height: 64 },
      targetRect: { left: 10, top: 34, width: 50, height: 26 },
      axis: 'x',
      mode: 'bar',
      previousCrossOffset: 2
    })

    expect(b.rowChanged).toBe(true)
    expect(isSameIndicatorGeometry(a, b)).toBe(true)
  })
})
