// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { computeDisplacedIndex, useSortableDrag } from '../useSortableDrag'

describe('useSortableDrag', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('computes sibling displacement direction accurately', () => {
    expect(computeDisplacedIndex(0, 2, 0)).toBe(0)
    expect(computeDisplacedIndex(0, 2, 1)).toBe(-1)
    expect(computeDisplacedIndex(0, 2, 2)).toBe(-1)
    expect(computeDisplacedIndex(0, 2, 3)).toBe(0)

    expect(computeDisplacedIndex(3, 1, 3)).toBe(0)
    expect(computeDisplacedIndex(3, 1, 2)).toBe(1)
    expect(computeDisplacedIndex(3, 1, 1)).toBe(1)
    expect(computeDisplacedIndex(3, 1, 0)).toBe(0)
  })

  it('triggers onReorder with itemSelector filtering even under prefers-reduced-motion', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: true,
        media: '(prefers-reduced-motion: reduce)',
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    )
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const onReorder = vi.fn()
    const drag = useSortableDrag({ axis: 'x', thresholdPx: 4, itemSelector: '[data-sortable]', onReorder })

    const container = document.createElement('div')
    for (let i = 0; i < 3; i++) {
      const child = document.createElement('div')
      child.setAttribute('data-sortable', 'true')
      child.getBoundingClientRect = () => ({
        left: i * 100,
        top: 0,
        width: 96,
        height: 32,
        right: i * 100 + 96,
        bottom: 32,
        x: i * 100,
        y: 0,
        toJSON: () => {}
      })
      container.appendChild(child)
    }
    const trailingBtn = document.createElement('button')
    trailingBtn.getBoundingClientRect = () => ({
      left: 300,
      top: 0,
      width: 32,
      height: 32,
      right: 332,
      bottom: 32,
      x: 300,
      y: 0,
      toJSON: () => {}
    })
    container.appendChild(trailingBtn)

    drag.onPointerDown(
      0,
      { button: 0, pointerId: 1, clientX: 48, clientY: 16, currentTarget: container.children[0] } as unknown as PointerEvent,
      container
    )
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 350, clientY: 16 }))
    expect(drag.draggingIndex.value).toBe(0)
    expect(drag.overIndex.value).toBe(2)
    expect(document.documentElement.dataset.dragging).toBe('true')
    expect(drag.itemStyle(1)).toEqual({})

    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 350, clientY: 16 }))
    expect(onReorder).toHaveBeenCalledWith(0, 2)
    expect(document.documentElement.dataset.dragging).toBeUndefined()
  })

  it('calculates drop destination from release coordinate when pointerup arrives before pending rAF', () => {
    const rafQueue: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb)
      return rafQueue.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const onReorder = vi.fn()
    const drag = useSortableDrag({ axis: 'x', thresholdPx: 4, onReorder })
    const container = document.createElement('div')
    for (let i = 0; i < 3; i++) {
      const child = document.createElement('div')
      child.getBoundingClientRect = () => ({ left: i * 100, width: 96, top: 0, height: 32, right: i * 100 + 96, bottom: 32, x: i * 100, y: 0, toJSON: () => ({}) }) as DOMRect
      container.appendChild(child)
    }
    const first = container.children[0] as HTMLElement
    drag.onPointerDown(0, { button: 0, pointerId: 1, clientX: 48, clientY: 16, currentTarget: first } as unknown as PointerEvent, container)
    window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 260, clientY: 16 }))
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, clientX: 260, clientY: 16 }))
    expect(onReorder).toHaveBeenCalledWith(0, 2)
  })
})
