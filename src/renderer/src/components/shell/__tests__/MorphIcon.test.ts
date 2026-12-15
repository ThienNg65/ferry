// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import MorphIcon from '../MorphIcon.vue'

describe('MorphIcon', () => {
  it('renders swap mode with active morph attribute', async () => {
    const wrapper = mount(MorphIcon, {
      props: { active: false, mode: 'swap', fromIcon: 'i-lucide-copy', toIcon: 'i-lucide-check' },
      global: { stubs: { UIcon: { template: '<i />' } } }
    })
    expect(wrapper.attributes('data-morphed')).toBe('false')
    await wrapper.setProps({ active: true })
    expect(wrapper.attributes('data-morphed')).toBe('true')
  })

  it('renders inline svg glyphs for play-pause, eye, chevron, and plus-x', () => {
    for (const glyph of ['play-pause', 'eye', 'chevron', 'plus-x'] as const) {
      const wrapper = mount(MorphIcon, {
        props: { active: true, mode: 'svg', glyph }
      })
      expect(wrapper.find('svg').exists()).toBe(true)
      expect(wrapper.attributes('data-morphed')).toBe('true')
    }
  })
})
