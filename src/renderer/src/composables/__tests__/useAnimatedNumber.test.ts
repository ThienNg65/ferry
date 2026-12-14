// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAnimatedNumber } from '../useAnimatedNumber'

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

describe('useAnimatedNumber', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('snaps immediately under prefers-reduced-motion', async () => {
    mockReducedMotion(true)
    const source = ref(10)
    const Comp = defineComponent({
      setup() {
        const display = useAnimatedNumber(source, { duration: 240, decimals: 1 })
        return { display }
      },
      template: '<span>{{ display }}</span>'
    })
    const wrapper = mount(Comp)
    expect(wrapper.text()).toBe('10')
    source.value = 42.6
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toBe('42.6')
  })

  it('interpolates toward target and retargets cleanly mid-flight', async () => {
    mockReducedMotion(false)
    let now = 0
    vi.stubGlobal('performance', { now: () => now })
    const callbacks: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      callbacks.push(cb)
      return callbacks.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const source = ref(0)
    const Comp = defineComponent({
      setup() {
        const display = useAnimatedNumber(source, { duration: 200, decimals: 0 })
        return { display }
      },
      template: '<span>{{ display }}</span>'
    })
    const wrapper = mount(Comp)

    source.value = 100
    await wrapper.vm.$nextTick()
    now = 100
    callbacks.shift()?.(100)
    await wrapper.vm.$nextTick()
    const mid = Number(wrapper.text())
    expect(mid).toBeGreaterThan(0)
    expect(mid).toBeLessThan(100)

    source.value = 200
    await wrapper.vm.$nextTick()
    now = 300
    callbacks.pop()?.(300)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toBe('200')
  })

  it('snaps immediately when resetKey changes', async () => {
    const val = ref(90)
    const session = ref('host-a')
    const display = useAnimatedNumber(val, { duration: 240, decimals: 1, resetKey: session })
    session.value = 'host-b'
    val.value = 10
    await Promise.resolve()
    expect(display.value).toBe(10)
  })
})
