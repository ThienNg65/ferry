// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ExpandableCard from '../ExpandableCard.vue'

describe('ExpandableCard', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('toggles grid-rows expansion state and wires spotlight handlers when enabled', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query.includes('pointer: fine'),
        media: query,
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

    const wrapper = mount(ExpandableCard, {
      props: { open: false, spotlight: true },
      slots: {
        header: '<div class="hdr">Title</div>',
        default: '<div class="body">Details</div>'
      }
    })
    expect(wrapper.attributes('data-expanded')).toBe('false')
    expect(wrapper.classes()).toContain('ferry-spotlight')

    await wrapper.trigger('pointerenter', { clientX: 40, clientY: 20 })
    expect(wrapper.attributes('data-spotlight-active')).toBe('true')

    await wrapper.setProps({ open: true })
    expect(wrapper.attributes('data-expanded')).toBe('true')
  })

  it('marks collapsed body inert and aria-hidden when closed', async () => {
    const wrapper = mount(ExpandableCard, {
      props: { open: false },
      slots: { header: '<div>Header</div>', default: '<button type="button">Hidden</button>' }
    })
    const body = wrapper.find('.grid')
    expect(body.attributes('inert')).toBeDefined()
    expect(body.attributes('aria-hidden')).toBe('true')
    await wrapper.setProps({ open: true })
    expect(body.attributes('inert')).toBeUndefined()
    expect(body.attributes('aria-hidden')).toBe('false')
  })
})
