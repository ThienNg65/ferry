// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ImportSessionsDialog from '../ImportSessionsDialog.vue'
import { useSitesStore } from '../../../stores/sites.store'
import { useUpdateStore } from '../../../stores/update.store'

vi.mock('../../../api', () => ({
  invoke: vi.fn()
}))
vi.mock('@nuxt/ui/components/Checkbox.vue', () => ({
  default: { props: ['modelValue', 'disabled', 'ariaLabel'], template: '<input type="checkbox" :aria-label="ariaLabel" />' }
}))
vi.mock('../../shell/HelpTooltip.vue', () => ({
  default: { template: '<span />' }
}))

const candidate = {
  name: 'Production',
  host: 'prod.example.com',
  port: 22,
  username: 'deploy',
  source: 'sshconfig' as const
}

describe('ImportSessionsDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  async function mountDialog(managedBy: string | null) {
    const sites = useSitesStore()
    vi.spyOn(sites, 'scanImportCandidates').mockResolvedValue([candidate])
    vi.spyOn(sites, 'fetchSites').mockResolvedValue()
    useUpdateStore().managedBy = managedBy

    const wrapper = mount(ImportSessionsDialog, {
      props: { open: true },
      global: {
        stubs: {
          UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' },
          UAlert: true,
          UButton: {
            props: ['label'],
            template: '<button type="button">{{ label }}<slot /></button>'
          },
          UBadge: { template: '<span><slot /></span>' }
        }
      }
    })
    await flushPromises()
    return wrapper
  }

  it('shows the config picker and scanned sessions together in managed builds', async () => {
    const wrapper = await mountDialog('Microsoft Store')

    expect(wrapper.text()).toContain('Choose ~/.ssh/config…')
    expect(wrapper.text()).toContain('Production')
    expect(wrapper.text()).toContain('deploy@prod.example.com:22')
    expect(wrapper.find('ul li').exists()).toBe(true)
  })

  it('does not show stale candidates while a scan is in progress', () => {
    const sites = useSitesStore()
    vi.spyOn(sites, 'scanImportCandidates').mockReturnValue(new Promise(() => {}))
    useUpdateStore().managedBy = 'Microsoft Store'

    const wrapper = mount(ImportSessionsDialog, {
      props: { open: true },
      global: {
        stubs: {
          UModal: { template: '<div><slot name="body" /><slot name="footer" /></div>' },
          UAlert: true,
          UButton: true,
          UBadge: true
        }
      }
    })

    expect(wrapper.get('[role="status"]').text()).toContain('Scanning')
    expect(wrapper.find('ul li').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the scanned session list visible in unmanaged builds without the config picker', async () => {
    const wrapper = await mountDialog(null)

    expect(wrapper.text()).not.toContain('Choose ~/.ssh/config…')
    expect(wrapper.text()).toContain('Production')
    expect(wrapper.find('ul li').exists()).toBe(true)
  })
})
