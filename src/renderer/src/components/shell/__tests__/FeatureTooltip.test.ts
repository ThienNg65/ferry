// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import FeatureTooltip from '../FeatureTooltip.vue'
import HelpTooltip from '../HelpTooltip.vue'

describe('FeatureTooltip', () => {
  it('renders title, description, shortcut, and warning note in tooltip content', () => {
    const wrapper = mount(FeatureTooltip, {
      props: {
        title: 'Sync mirror',
        description: 'Deletes destination-only root items.',
        shortcut: 'Ctrl+S',
        note: 'Review Preview before running.'
      },
      slots: {
        default: '<button type="button">Sync</button>'
      },
      global: {
        stubs: {
          UTooltip: {
            template: '<div><slot /><div data-test="content"><slot name="content" /></div></div>'
          }
        }
      }
    })

    const content = wrapper.get('[data-test="content"]').text()
    expect(content).toContain('Sync mirror')
    expect(content).toContain('Deletes destination-only root items.')
    expect(content).toContain('Ctrl+S')
    expect(content).toContain('Review Preview before running.')
    expect(wrapper.get('button').text()).toBe('Sync')
  })

  it('resolves copy from tooltipId', () => {
    const wrapper = mount(FeatureTooltip, {
      props: { tooltipId: 'railLogTail' },
      slots: { default: '<button type="button">Log Tail</button>' },
      global: {
        stubs: {
          UTooltip: {
            template: '<div><slot /><div data-test="content"><slot name="content" /></div></div>'
          }
        }
      }
    })

    expect(wrapper.get('[data-test="content"]').text()).toContain('Live Log Tail')
  })
})

describe('HelpTooltip', () => {
  it('renders a focusable button with aria-label and toggles open on click without bubbling to parent label', async () => {
    const parentClick = vi.fn()
    const Host = {
      components: { HelpTooltip },
      methods: { parentClick },
      template: `
        <label @click="parentClick">
          <span>Mirror extras</span>
          <HelpTooltip tooltip-id="syncMirrorExtras" />
        </label>
      `
    }

    const wrapper = mount(Host, {
      global: {
        stubs: {
          UIcon: true,
          UPopover: {
            props: ['open'],
            emits: ['update:open'],
            template: '<div><slot /><div data-test="popover-content"><slot name="content" /></div></div>'
          }
        }
      }
    })

    const btn = wrapper.get('button.ferry-toggletip-trigger')
    expect(btn.attributes('type')).toBe('button')
    expect(btn.attributes('aria-label')).toBe('About Mirror top-level extras')
    expect(btn.attributes('aria-expanded')).toBe('false')

    await btn.trigger('click')
    expect(btn.attributes('aria-expanded')).toBe('true')
    expect(parentClick).not.toHaveBeenCalled()
    expect(wrapper.get('[data-test="popover-content"]').text()).toContain('Mirror top-level extras')
  })
})
