// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { usePointerSpotlight } from '../usePointerSpotlight'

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

describe('usePointerSpotlight', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('tracks pointer position accurately even after container scroll and clears on leave', () => {
    mockMedia(false, true)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })
    let rectTop = 20
    const card = document.createElement('div')
    card.getBoundingClientRect = () => ({ left: 10, top: rectTop, width: 200, height: 100, right: 210, bottom: rectTop + 100, x: 10, y: rectTop, toJSON: () => {} })

    const { handlers } = usePointerSpotlight()
    handlers.onPointerenter({ currentTarget: card, clientX: 60, clientY: 70 } as unknown as PointerEvent)
    expect(card.getAttribute('data-spotlight-active')).toBe('true')
    expect(card.style.getPropertyValue('--ferry-spot-x')).toBe('50px')
    expect(card.style.getPropertyValue('--ferry-spot-y')).toBe('50px')

    rectTop = -10
    handlers.onPointermove({ currentTarget: card, clientX: 60, clientY: 70 } as unknown as PointerEvent)
    expect(card.style.getPropertyValue('--ferry-spot-y')).toBe('80px')

    handlers.onPointerleave({ currentTarget: card } as unknown as PointerEvent)
    expect(card.hasAttribute('data-spotlight-active')).toBe(false)
  })

  it('clears data-spotlight-active on previous element when switching between shared targets', () => {
    mockMedia(false, true)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })
    const cardA = document.createElement('div')
    const cardB = document.createElement('div')
    const rect = { left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => {} }
    cardA.getBoundingClientRect = () => rect
    cardB.getBoundingClientRect = () => rect

    const { handlers } = usePointerSpotlight()
    handlers.onPointerenter({ currentTarget: cardA, clientX: 20, clientY: 20 } as unknown as PointerEvent)
    expect(cardA.getAttribute('data-spotlight-active')).toBe('true')

    handlers.onPointerenter({ currentTarget: cardB, clientX: 40, clientY: 40 } as unknown as PointerEvent)
    expect(cardA.hasAttribute('data-spotlight-active')).toBe(false)
    expect(cardB.getAttribute('data-spotlight-active')).toBe('true')
  })
})
