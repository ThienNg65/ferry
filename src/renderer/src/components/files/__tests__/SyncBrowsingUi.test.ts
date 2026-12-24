// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FileToolbar from '../FileToolbar.vue'

vi.mock('@nuxt/ui/components/Popover.vue', () => ({
  default: { template: '<div><slot /><slot name="content" /></div>' }
}))
vi.mock('../FileVisibilityPopover.vue', () => ({ default: { template: '<div />' } }))

const stubs = {
  UButton: {
    props: ['ariaLabel', 'ariaPressed', 'disabled', 'color', 'variant'],
    template:
      '<button type="button" :aria-label="ariaLabel" :aria-pressed="ariaPressed" :disabled="disabled" :data-color="color" :data-variant="variant"><slot /></button>'
  },
  UTooltip: { template: '<div><slot /></div>' },
  UDropdownMenu: { template: '<div><slot /></div>' },
  UIcon: true,
  ProBadge: true,
  FeatureTooltip: { template: '<div><slot /></div>' }
}

describe('FileToolbar Sync Browsing toggle', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('useToast', () => ({ add: vi.fn(), remove: vi.fn() }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders toggleable Sync Browsing button when showSyncBrowsing is true and reflects active state', async () => {
    const wrapper = mount(FileToolbar, {
      props: {
        side: 'local',
        showSyncBrowsing: true,
        syncBrowsingEnabled: false,
        syncBrowsingDisabled: false
      },
      global: { stubs }
    })
    await flushPromises()

    const btn = wrapper.get('[data-sync-browsing-toggle]')
    expect(btn.attributes('aria-pressed')).toBe('false')
    expect(btn.attributes('aria-label')).toBe('Enable synchronized browsing')
    expect(btn.attributes('data-color')).toBe('neutral')
    expect(btn.attributes('data-variant')).toBe('ghost')

    await btn.trigger('click')
    expect(wrapper.emitted('toggle-sync-browsing')).toHaveLength(1)

    await wrapper.setProps({ syncBrowsingEnabled: true })
    expect(btn.attributes('aria-pressed')).toBe('true')
    expect(btn.attributes('aria-label')).toBe('Disable synchronized browsing')
    expect(btn.attributes('data-color')).toBe('primary')
    expect(btn.attributes('data-variant')).toBe('soft')

    wrapper.unmount()
  })

  it('hides the Sync Browsing toggle when showSyncBrowsing is false', () => {
    const wrapper = mount(FileToolbar, {
      props: {
        side: 'remote',
        showSyncBrowsing: false
      },
      global: { stubs }
    })

    expect(wrapper.find('[data-sync-browsing-toggle]').exists()).toBe(false)
    wrapper.unmount()
  })
})
