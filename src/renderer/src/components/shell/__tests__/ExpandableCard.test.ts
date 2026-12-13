// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ExpandableCard from '../ExpandableCard.vue'

describe('ExpandableCard', () => {
  it('toggles grid-rows expansion state cleanly', async () => {
    const wrapper = mount(ExpandableCard, {
      props: { open: false, spotlight: true },
      slots: {
        header: '<div class="hdr">Title</div>',
        default: '<div class="body">Details</div>'
      }
    })
    expect(wrapper.attributes('data-expanded')).toBe('false')
    expect(wrapper.classes()).toContain('ferry-spotlight')
    await wrapper.setProps({ open: true })
    expect(wrapper.attributes('data-expanded')).toBe('true')
  })
})
