// @vitest-environment happy-dom
import { describe, expect, it, vi, afterEach } from 'vitest'
import { clampMagneticOffset, useMagneticHover } from '../useMagneticHover'

function mockMedia(reduced: boolean, fine: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('prefers-reduced-motion')
        ? reduced
        : query.includes('pointer: fine')
          ? fine
          : false,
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

describe('useMagneticHover', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('clamps magnetic offsets within maxPx bounds', () => {
    expect(clampMagneticOffset(10, 3)).toBe(3)
    expect(clampMagneticOffset(-10, 3)).toBe(-3)
    expect(clampMagneticOffset(1.5, 3)).toBe(1.5)
  })

  it('sets --ferry-mag-x/y on fine pointer without rect feedback jitter and resets on leave', () => {
    mockMedia(false, true)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })
    const el = document.createElement('button')
    el.getBoundingClientRect = () => {
      const tx = Number.parseFloat(el.style.getPropertyValue('--ferry-mag-x') || '0')
      const ty = Number.parseFloat(el.style.getPropertyValue('--ferry-mag-y') || '0')
      return { left: tx, top: ty, width: 100, height: 40, right: 100 + tx, bottom: 40 + ty, x: tx, y: ty, toJSON: () => {} }
    }

    const { handlers } = useMagneticHover({ maxPx: 3, strength: 0.2 })
    handlers.onPointermove({ currentTarget: el, clientX: 60, clientY: 25 } as unknown as PointerEvent)
    expect(el.getAttribute('data-magnetic-active')).toBe('true')
    expect(el.style.getPropertyValue('--ferry-mag-x')).toBe('2.00px')
    expect(el.style.getPropertyValue('--ferry-mag-y')).toBe('1.00px')

    handlers.onPointermove({ currentTarget: el, clientX: 60, clientY: 25 } as unknown as PointerEvent)
    expect(el.style.getPropertyValue('--ferry-mag-x')).toBe('2.00px')
    expect(el.style.getPropertyValue('--ferry-mag-y')).toBe('1.00px')

    handlers.onPointerleave({ currentTarget: el } as unknown as PointerEvent)
    expect(el.hasAttribute('data-magnetic-active')).toBe(false)
    expect(el.style.getPropertyValue('--ferry-mag-x')).toBe('0px')
  })

  it('ignores popup triggers and reduced motion', () => {
    mockMedia(false, true)
    const popupTrigger = document.createElement('button')
    popupTrigger.setAttribute('aria-haspopup', 'menu')
    const { handlers } = useMagneticHover()
    handlers.onPointermove({ currentTarget: popupTrigger, clientX: 50, clientY: 20 } as unknown as PointerEvent)
    expect(popupTrigger.hasAttribute('data-magnetic-active')).toBe(false)
  })

  it('resets previous element when pointer moves directly to another shared target', () => {
    mockMedia(false, true)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })
    const btnA = document.createElement('button')
    const btnB = document.createElement('button')
    const rect = { left: 0, top: 0, width: 100, height: 40, right: 100, bottom: 40, x: 0, y: 0, toJSON: () => {} }
    btnA.getBoundingClientRect = () => rect
    btnB.getBoundingClientRect = () => rect

    const { handlers } = useMagneticHover({ maxPx: 3, strength: 0.2 })
    handlers.onPointermove({ currentTarget: btnA, clientX: 60, clientY: 25 } as unknown as PointerEvent)
    expect(btnA.getAttribute('data-magnetic-active')).toBe('true')

    handlers.onPointermove({ currentTarget: btnB, clientX: 60, clientY: 25 } as unknown as PointerEvent)
    expect(btnA.hasAttribute('data-magnetic-active')).toBe(false)
    expect(btnA.style.getPropertyValue('--ferry-mag-x')).toBe('0px')
    expect(btnB.getAttribute('data-magnetic-active')).toBe('true')
  })
})
