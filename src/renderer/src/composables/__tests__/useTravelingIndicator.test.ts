// @vitest-environment happy-dom
import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { useTravelingIndicator, type UseTravelingIndicatorOptions } from '../useTravelingIndicator'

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

function setRectGetter(el: HTMLElement, getRect: () => DOMRect): void {
  Object.defineProperty(el, 'getBoundingClientRect', {
    value: getRect,
    configurable: true
  })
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

interface MockObserverInstance {
  callback: ResizeObserverCallback
  observed: Set<Element>
  disconnected: boolean
  trigger: () => void
}

const observerInstances: MockObserverInstance[] = []

class MockResizeObserver {
  private readonly record: MockObserverInstance

  constructor(callback: ResizeObserverCallback) {
    this.record = {
      callback,
      observed: new Set(),
      disconnected: false,
      trigger: () => {
        if (!this.record.disconnected) {
          callback([], this as unknown as ResizeObserver)
        }
      }
    }
    observerInstances.push(this.record)
  }

  observe(el: Element): void {
    this.record.observed.add(el)
  }

  unobserve(el: Element): void {
    this.record.observed.delete(el)
  }

  disconnect(): void {
    this.record.disconnected = true
    this.record.observed.clear()
  }
}

describe('useTravelingIndicator', () => {
  const wrappers: VueWrapper[] = []

  beforeEach(() => {
    observerInstances.length = 0
    vi.stubGlobal('ResizeObserver', MockResizeObserver)
    mockReducedMotion(false)
  })

  afterEach(() => {
    while (wrappers.length > 0) {
      wrappers.pop()?.unmount()
    }
    vi.unstubAllGlobals()
  })

  function mountTabs(
    initialActive: string | null,
    rects: Record<string, DOMRect>,
    extraOptions: Partial<Omit<UseTravelingIndicatorOptions, 'containerRef' | 'watchSource'>> = {}
  ) {
    const active = ref<string | null>(initialActive)
    let api!: ReturnType<typeof useTravelingIndicator>

    const Host = defineComponent({
      setup() {
        const containerRef = ref<HTMLElement | null>(null)
        api = useTravelingIndicator({
          containerRef,
          watchSource: active,
          ...extraOptions
        })

        return () =>
          h(
            'div',
            {
              ref: (el) => {
                const node = el as HTMLElement | null
                containerRef.value = node
                if (node) {
                  setRectGetter(node, () => rects.container)
                }
              },
              role: 'tablist'
            },
            ['a', 'b', 'c'].map((id) =>
              h(
                'button',
                {
                  key: id,
                  role: 'tab',
                  'data-tab': id,
                  'aria-selected': active.value === id ? 'true' : 'false',
                  ref: (el) => {
                    const node = el as HTMLElement | null
                    if (node) {
                      setRectGetter(node, () => rects[id])
                    }
                  }
                },
                id
              )
            )
          )
      }
    })

    const wrapper = mount(Host)
    wrappers.push(wrapper)
    return { wrapper, active, api }
  }

  it('snaps without transition on initial mount and glides on subsequent tab switches', async () => {
    const { active, api } = mountTabs('a', {
      container: makeRect(0, 0, 300, 32),
      a: makeRect(0, 0, 80, 32),
      b: makeRect(88, 0, 100, 32),
      c: makeRect(196, 0, 70, 32)
    })

    expect(api.visible.value).toBe(true)
    expect(api.indicatorStyle.value.width).toBe('80px')
    expect(api.indicatorStyle.value.transform).toBe('translate3d(0px, 0, 0)')
    expect(api.indicatorStyle.value.transition).toBe('none')
    expect(observerInstances).toHaveLength(1)

    active.value = 'b'
    await nextTick()

    expect(api.indicatorStyle.value.width).toBe('100px')
    expect(api.indicatorStyle.value.transform).toBe('translate3d(88px, 0, 0)')
    expect(api.indicatorStyle.value.transition).toContain('transform var(--ferry-motion-spring)')
    expect(api.indicatorStyle.value.transition).toContain('width var(--ferry-motion-spring)')
  })

  it('ignores duplicate ResizeObserver ticks with unchanged geometry and snaps on real resizes', async () => {
    const rects = {
      container: makeRect(0, 0, 300, 32),
      a: makeRect(0, 0, 80, 32),
      b: makeRect(88, 0, 100, 32),
      c: makeRect(196, 0, 70, 32)
    }
    const { active, api } = mountTabs('a', rects)

    active.value = 'b'
    await nextTick()
    const glideTransition = api.indicatorStyle.value.transition
    expect(glideTransition).toContain('var(--ferry-motion-spring)')

    const observer = observerInstances[0]
    observer.trigger()
    expect(api.indicatorStyle.value.transition).toBe(glideTransition)

    rects.b = makeRect(88, 0, 124, 32)
    observer.trigger()
    expect(api.indicatorStyle.value.width).toBe('124px')
    expect(api.indicatorStyle.value.transform).toBe('translate3d(88px, 0, 0)')
    expect(api.indicatorStyle.value.transition).toBe('none')
  })

  it('fades out in place when no item is active and snaps position when reappearing on another tab', async () => {
    const { active, api } = mountTabs('a', {
      container: makeRect(0, 0, 300, 32),
      a: makeRect(0, 0, 80, 32),
      b: makeRect(88, 0, 100, 32),
      c: makeRect(196, 0, 70, 32)
    })

    active.value = null
    await nextTick()

    expect(api.visible.value).toBe(false)
    expect(api.indicatorStyle.value.opacity).toBe('0')
    expect(api.indicatorStyle.value.width).toBe('80px')
    expect(api.indicatorStyle.value.transform).toBe('translate3d(0px, 0, 0)')
    expect(api.indicatorStyle.value.transition).toBe(
      'opacity var(--ferry-motion-instant) var(--ferry-motion-ease-exit)'
    )

    active.value = 'c'
    await nextTick()

    expect(api.visible.value).toBe(true)
    expect(api.indicatorStyle.value.width).toBe('70px')
    expect(api.indicatorStyle.value.transform).toBe('translate3d(196px, 0, 0)')
    expect(api.indicatorStyle.value.transition).toBe(
      'opacity var(--ferry-motion-fast) var(--ferry-motion-ease-out)'
    )
  })

  it('preserves active spatial transition when hiding mid-glide and drops it once settled', async () => {
    vi.useFakeTimers()
    try {
      const { active, api } = mountTabs('a', {
        container: makeRect(0, 0, 300, 32),
        a: makeRect(0, 0, 80, 32),
        b: makeRect(88, 0, 100, 32),
        c: makeRect(196, 0, 70, 32)
      })

      active.value = 'b'
      await nextTick()
      expect(api.indicatorStyle.value.transition).toContain('transform var(--ferry-motion-spring)')

      active.value = null
      await nextTick()
      expect(api.visible.value).toBe(false)
      expect(api.indicatorStyle.value.transition).toBe(
        'transform var(--ferry-motion-spring) var(--ferry-motion-ease-spring), width var(--ferry-motion-spring) var(--ferry-motion-ease-spring), opacity var(--ferry-motion-instant) var(--ferry-motion-ease-exit)'
      )

      vi.advanceTimersByTime(440)
      active.value = 'a'
      await nextTick()
      active.value = 'c'
      await nextTick()
      vi.advanceTimersByTime(440)

      active.value = null
      await nextTick()
      expect(api.indicatorStyle.value.transition).toBe(
        'opacity var(--ferry-motion-instant) var(--ferry-motion-ease-exit)'
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('snaps on repeated navigation keys, clears stale snap flags, and respects prefers-reduced-motion', async () => {
    const { active, api } = mountTabs('a', {
      container: makeRect(0, 0, 300, 32),
      a: makeRect(0, 0, 80, 32),
      b: makeRect(88, 0, 100, 32),
      c: makeRect(196, 0, 70, 32)
    })

    api.onKeydown(new KeyboardEvent('keydown', { key: 'ArrowRight', repeat: true }))
    active.value = 'b'
    await nextTick()
    expect(api.indicatorStyle.value.transition).toBe('none')

    api.onKeydown(new KeyboardEvent('keydown', { key: 'Shift', repeat: true }))
    active.value = 'c'
    await nextTick()
    expect(api.indicatorStyle.value.transition).toContain('var(--ferry-motion-spring)')

    api.onKeydown(new KeyboardEvent('keydown', { key: 'ArrowRight', repeat: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    active.value = 'a'
    await nextTick()
    expect(api.indicatorStyle.value.transition).toContain('var(--ferry-motion-spring)')

    api.snapNext()
    api.measure()
    expect(api.indicatorStyle.value.transition).toBe('none')

    mockReducedMotion(true)
    active.value = 'b'
    await nextTick()
    expect(api.indicatorStyle.value.transition).toBe('none')
  })

  it('snaps position instead of gliding diagonally when a pill wraps to another row', async () => {
    const { active, api } = mountTabs(
      'a',
      {
        container: makeRect(0, 0, 160, 64),
        a: makeRect(4, 2, 70, 26),
        b: makeRect(80, 2, 70, 26),
        c: makeRect(4, 34, 70, 26)
      },
      { mode: 'pill', pillRadius: '6px' }
    )

    active.value = 'b'
    await nextTick()
    expect(api.indicatorStyle.value.transition).toContain('clip-path var(--ferry-motion-spring)')

    active.value = 'c'
    await nextTick()
    expect(api.indicatorStyle.value.clipPath).toBe('inset(34px 86px 4px 4px round 6px)')
    expect(api.indicatorStyle.value.transition).toBe(
      'opacity var(--ferry-motion-fast) var(--ferry-motion-ease-out)'
    )
  })

  it('disconnects ResizeObserver on unmount and hides immediately when disabled', async () => {
    const disabled = ref(false)
    const { wrapper, api } = mountTabs(
      'a',
      {
        container: makeRect(0, 0, 200, 32),
        a: makeRect(0, 0, 80, 32),
        b: makeRect(88, 0, 80, 32),
        c: makeRect(170, 0, 20, 32)
      },
      { disabled }
    )

    expect(api.visible.value).toBe(true)
    disabled.value = true
    await nextTick()
    expect(api.visible.value).toBe(false)
    expect(api.indicatorStyle.value.transition).toBe('none')

    const observer = observerInstances[0]
    wrapper.unmount()
    expect(observer.disconnected).toBe(true)
  })

  it('prefers transform-immune layout offsets over CSS-transformed getBoundingClientRect when offset metrics exist', () => {
    let api!: ReturnType<typeof useTravelingIndicator>
    const Host = defineComponent({
      setup() {
        const containerRef = ref<HTMLElement | null>(null)
        const active = ref('a')
        api = useTravelingIndicator({ containerRef, watchSource: active, inset: 14 })
        return () =>
          h(
            'div',
            {
              ref: (el) => {
                const node = el as HTMLElement | null
                containerRef.value = node
                if (node) {
                  setRectGetter(node, () => makeRect(10, 0, 480, 32))
                  Object.defineProperty(node, 'clientWidth', { value: 480, configurable: true })
                  Object.defineProperty(node, 'clientHeight', { value: 32, configurable: true })
                }
              }
            },
            [
              h('div', {
                role: 'tab',
                'aria-selected': 'true',
                ref: (el) => {
                  const node = el as HTMLElement | null
                  const host = node?.parentElement as HTMLElement | null
                  if (node && host) {
                    // Simulate a transformed rect during TransitionGroup FLIP / scale-in
                    setRectGetter(node, () => makeRect(346, 0, 268, 31))
                    Object.defineProperty(node, 'offsetParent', { value: host, configurable: true })
                    Object.defineProperty(node, 'offsetLeft', { value: 210, configurable: true })
                    Object.defineProperty(node, 'offsetTop', { value: 0, configurable: true })
                    Object.defineProperty(node, 'offsetWidth', { value: 276, configurable: true })
                    Object.defineProperty(node, 'offsetHeight', { value: 32, configurable: true })
                  }
                }
              })
            ]
          )
      }
    })

    const w = mount(Host)
    wrappers.push(w)
    expect(api.indicatorStyle.value.transform).toBe('translate3d(224px, 0, 0)')
    expect(api.indicatorStyle.value.width).toBe('248px')
  })
})
