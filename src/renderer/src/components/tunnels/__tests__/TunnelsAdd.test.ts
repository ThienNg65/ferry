// @vitest-environment happy-dom
import { mount, shallowMount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it, vi } from 'vitest'
import { useSessionsStore } from '../../../stores/sessions.store'
import { useSitesStore } from '../../../stores/sites.store'
import SiteFormDialog from '../../sessions/SiteFormDialog.vue'
import TunnelsPanel from '../TunnelsPanel.vue'

vi.mock('../../../api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../../api')>(),
  invoke: vi.fn(async () => []),
  onEvent: vi.fn(() => () => {})
}))
vi.mock('../../../composables/useNotify', () => ({ useNotify: () => ({ success: vi.fn(), error: vi.fn() }) }))
vi.mock('../../../composables/useConfirm', () => ({ useConfirm: () => vi.fn() }))

vi.mock('@nuxt/ui/components/Switch.vue', () => ({ default: { render: () => null } }))
vi.mock('@nuxt/ui/components/Collapsible.vue', () => ({ default: { render: () => null } }))

const stubs = { UButton: { template: '<button><slot /></button>' }, UIcon: true, UTooltip: true, FeatureTooltip: true }

describe('Add tunnel', () => {
  it('is offered for a saved site and replaced by a hint on Quick Connect', async () => {
    setActivePinia(createPinia())
    const sessions = useSessionsStore()
    sessions.tabs[0].status = 'connected'
    const wrapper = mount(TunnelsPanel, { global: { stubs } })
    expect(wrapper.text()).toContain('Save as site first')
    expect(wrapper.text()).not.toContain('Add tunnel')

    useSitesStore().sites = [{ id: 's1', tunnels: [] } as never]
    sessions.tabs[0].siteId = 's1'
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Add tunnel')
    expect(wrapper.text()).not.toContain('Save as site first')
    wrapper.unmount()
  })

  it('seeds the whole form when the dialog is created already open', () => {
    setActivePinia(createPinia())
    const errorHandler = vi.fn()
    const site = { id: 's1', name: 'box', host: 'example.test', port: 22, username: 'deploy', authMethod: 'password', tunnels: [] }
    const wrapper = shallowMount(SiteFormDialog, {
      props: { open: true, initialTab: 'tunnels', site: site as never },
      global: { config: { errorHandler } }
    })
    expect(errorHandler).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
