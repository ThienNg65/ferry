// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ExpandableActionButton from '../ExpandableActionButton.vue'

describe('ExpandableActionButton', () => {
  it('toggles data-expanded and emits click', async () => {
    const wrapper = mount(ExpandableActionButton, {
      props: { icon: 'i-lucide-upload', label: 'Upload 3', expanded: false },
      global: { stubs: { UIcon: { template: '<i />' } } }
    })
    expect(wrapper.attributes('data-expanded')).toBe('false')
    expect(wrapper.classes()).toContain('ferry-expand-btn')
    expect(wrapper.classes()).toContain('ferry-pressable')

    await wrapper.setProps({ expanded: true })
    expect(wrapper.attributes('data-expanded')).toBe('true')

    await wrapper.trigger('click')
    expect(wrapper.emitted('click')).toHaveLength(1)
  })
})
