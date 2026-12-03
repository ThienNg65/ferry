// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import type { Site } from '@shared/contract'
import SitesSidebar from '../SitesSidebar.vue'
import { useSitesStore } from '../../../stores/sites.store'
import { useSessionsStore } from '../../../stores/sessions.store'
import { useUiStore } from '../../../stores/ui.store'

vi.mock('@nuxt/ui/components/Checkbox.vue', () => ({ default: { template: '<input type="checkbox" />' } }))
vi.mock('@nuxt/ui/components/ContextMenu.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() })
}))
vi.mock('../../../composables/useConfirm', () => ({
  useConfirm: () => vi.fn().mockResolvedValue(false)
}))
vi.mock('../SiteFormDialog.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../ImportSessionsDialog.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../ExportSshConfigDialog.vue', () => ({ default: { template: '<div />' } }))

const sampleSite: Site = {
  id: 's1',
  name: 'Prod Web',
  host: 'prod.example.com',
  port: 22,
  username: 'deploy',
  authMethod: 'agent',
  hasPassword: false,
  hasPassphrase: false,
  createdAt: '',
  updatedAt: ''
}

describe('SitesSidebar', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    const sites = useSitesStore()
    sites.sites = [sampleSite]
    sites.loading = false
    vi.spyOn(sites, 'fetchSites').mockResolvedValue()
  })

  function mountSidebar(props: { isConnected: boolean; selectedSiteId?: string | null; overlay?: boolean }) {
    return mount(SitesSidebar, {
      props,
      global: {
        stubs: {
          UIcon: true,
          UCard: true,
          UInput: { template: '<input />' },
          USkeleton: true,
          UAlert: true,
          UDropdownMenu: { template: '<div><slot /></div>' },
          UButton: {
            props: ['ariaLabel', 'label', 'icon'],
            template: '<button type="button" :aria-label="ariaLabel"><slot />{{ label }}</button>'
          },
          SiteFormDialog: true,
          ImportSessionsDialog: true,
          ExportSshConfigDialog: true
        }
      }
    })
  }

  it('single-clicks connect directly when isConnected is true', async () => {
    const sessions = useSessionsStore()
    const connectSpy = vi.spyOn(sessions, 'connectToSite').mockResolvedValue()

    const w = mountSidebar({ isConnected: true })
    await w.get('[data-site-row][data-site-id="s1"]').trigger('click')

    expect(connectSpy).toHaveBeenCalledTimes(1)
    expect(connectSpy).toHaveBeenCalledWith(sampleSite, undefined)
  })

  it('single-clicks emit update:selectedSiteId when disconnected, and double-click connects', async () => {
    const sessions = useSessionsStore()
    const connectSpy = vi.spyOn(sessions, 'connectToSite').mockResolvedValue()

    const w = mountSidebar({ isConnected: false })
    const row = w.get('[data-site-row][data-site-id="s1"]')
    await row.trigger('click')

    expect(w.emitted('update:selectedSiteId')).toEqual([['s1']])
    expect(connectSpy).not.toHaveBeenCalled()

    await row.trigger('dblclick')
    expect(connectSpy).toHaveBeenCalledTimes(1)
  })

  it('clicking Quick Connect header button calls sessions.openNewTab()', async () => {
    const sessions = useSessionsStore()
    const newTabSpy = vi.spyOn(sessions, 'openNewTab')

    const w = mountSidebar({ isConnected: true })
    await w.get('button[aria-label="Quick Connect"]').trigger('click')

    expect(newTabSpy).toHaveBeenCalledTimes(1)
  })

  it('toggles Pin and resizes via keyboard ArrowLeft/ArrowRight and double-click reset', async () => {
    const ui = useUiStore()
    expect(ui.sitesSidebarPinned).toBe(false)
    expect(ui.sitesSidebarWidth).toBe(268)

    const w = mountSidebar({ isConnected: true })
    await w.get('button[aria-label="Pin Sites sidebar"]').trigger('click')
    expect(ui.sitesSidebarPinned).toBe(true)

    const sep = w.get('[role="separator"]')
    await sep.trigger('keydown', { key: 'ArrowRight' })
    expect(ui.sitesSidebarWidth).toBeGreaterThan(268)

    ui.setSitesSidebarWidth(420)
    await sep.trigger('keydown', { key: 'ArrowRight' })
    expect(ui.sitesSidebarWidth).toBe(420)

    await sep.trigger('keydown', { key: 'ArrowLeft' })
    expect(ui.sitesSidebarWidth).toBeLessThan(420)

    await sep.trigger('dblclick')
    expect(ui.sitesSidebarWidth).toBe(268)
  })

  it('emits close on Escape or backdrop click when overlay is true', async () => {
    const w = mountSidebar({ isConnected: true, overlay: true })
    await w.get('[data-sites-backdrop]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)

    await w.get('aside').trigger('keydown', { key: 'Escape' })
    expect(w.emitted('close')).toHaveLength(2)
  })

  it('closes Tablet overlay on window Escape even when focus is outside aside', () => {
    const w = mountSidebar({ isConnected: true, overlay: true })
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(w.emitted('close')).toHaveLength(1)
    w.unmount()
  })

  it('pointer resize throttles via rAF, persists once on pointerup, and cleans up on pointercancel/unmount', () => {
    const ui = useUiStore()
    const setWidthSpy = vi.spyOn(ui, 'setSitesSidebarWidth')
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const rafMock = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0)
      return 1
    })

    const w = mountSidebar({ isConnected: true })
    const sep = w.get('[role="separator"]')

    sep.element.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: 268, bubbles: true }))
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 300 }))
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 320 }))
    expect(setWidthSpy).not.toHaveBeenCalled()

    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 320 }))
    expect(setWidthSpy).toHaveBeenCalledTimes(1)
    expect(ui.sitesSidebarWidth).toBe(320)

    sep.element.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: 320, bubbles: true }))
    window.dispatchEvent(new PointerEvent('pointercancel'))
    expect(removeSpy).toHaveBeenCalledWith('pointermove', expect.any(Function))
    expect(removeSpy).toHaveBeenCalledWith('pointercancel', expect.any(Function))

    rafMock.mockRestore()
    w.unmount()
  })
})
