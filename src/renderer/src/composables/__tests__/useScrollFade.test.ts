// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { updateScrollFadeAttributes, useScrollFade } from '../useScrollFade'

function setScrollMetrics(el: HTMLElement, metrics: { clientWidth: number; scrollWidth: number; scrollLeft: number }): void {
  Object.defineProperty(el, 'clientWidth', { value: metrics.clientWidth, configurable: true })
  Object.defineProperty(el, 'scrollWidth', { value: metrics.scrollWidth, configurable: true })
  Object.defineProperty(el, 'scrollLeft', { value: metrics.scrollLeft, writable: true, configurable: true })
}

describe('useScrollFade', () => {
  it('sets no fade attributes when content does not overflow', () => {
    const el = document.createElement('div')
    setScrollMetrics(el, { clientWidth: 480, scrollWidth: 480, scrollLeft: 0 })
    updateScrollFadeAttributes(el)
    expect(el.hasAttribute('data-scroll-fade-start')).toBe(false)
    expect(el.hasAttribute('data-scroll-fade-end')).toBe(false)
  })

  it('fades only the trailing edge at scrollLeft=0 when overflowing, and both when scrolled mid-strip', async () => {
    const metrics = { clientWidth: 300, scrollWidth: 600, scrollLeft: 0 }
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn()
        disconnect = vi.fn()
      }
    )

    let navEl!: HTMLElement
    const Comp = defineComponent({
      setup() {
        const navRef = ref<HTMLElement | null>(null)
        useScrollFade(navRef)
        return () =>
          h('nav', {
            ref: (el) => {
              const node = el as HTMLElement | null
              navRef.value = node
              if (node) {
                navEl = node
                setScrollMetrics(node, metrics)
              }
            }
          })
      }
    })

    const w = mount(Comp)
    await nextTick()
    expect(navEl.getAttribute('data-scroll-fade-start')).toBeNull()
    expect(navEl.getAttribute('data-scroll-fade-end')).toBe('true')

    navEl.scrollLeft = 80
    navEl.dispatchEvent(new Event('scroll'))
    expect(navEl.getAttribute('data-scroll-fade-start')).toBe('true')
    expect(navEl.getAttribute('data-scroll-fade-end')).toBe('true')

    navEl.scrollLeft = 300
    navEl.dispatchEvent(new Event('scroll'))
    expect(navEl.getAttribute('data-scroll-fade-start')).toBe('true')
    expect(navEl.getAttribute('data-scroll-fade-end')).toBeNull()

    w.unmount()
    vi.unstubAllGlobals()
  })
})
