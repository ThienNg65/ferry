// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import MobileBottomNav from '../MobileBottomNav.vue'
import SiteTabBar from '../SiteTabBar.vue'
import { useUiStore } from '../../../stores/ui.store'
import { useSessionsStore } from '../../../stores/sessions.store'
import { useTransferQueueStore } from '../../../stores/transferQueue.store'
import { useDockState } from '../../../composables/useDockState'

vi.mock('@nuxt/ui/components/ContextMenu.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('@nuxt/ui/components/Switch.vue', () => ({ default: { template: '<input type="checkbox" />' } }))
vi.mock('@nuxt/ui/components/Collapsible.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() })
}))

describe('MobileBottomNav & SiteTabBar multi-mode', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 })
    window.dispatchEvent(new Event('resize'))
    ;(window as unknown as { api: unknown }).api = {
      invoke: vi.fn().mockResolvedValue({ isFullScreen: false }),
      on: vi.fn(() => () => {})
    }
    setActivePinia(createPinia())
    const dock = useDockState()
    dock.collapsed.value = true
  })

  afterEach(async () => {
    await flushPromises()
  })

  function mountMobileNav() {
    return mount(MobileBottomNav, {
      global: {
        stubs: {
          UIcon: true,
          UPopover: { template: '<div><slot /><slot name="content" /></div>' },
          UButton: {
            props: ['ariaLabel', 'label'],
            template: '<button type="button" :aria-label="ariaLabel"><slot />{{ label }}</button>'
          }
        }
      }
    })
  }

  function mountTabBar() {
    return mount(SiteTabBar, {
      global: {
        stubs: {
          UIcon: true,
          UTooltip: { template: '<div><slot /></div>' },
          UDropdownMenu: { template: '<div><slot /></div>' },
          UButton: {
            props: ['ariaLabel', 'label'],
            template: '<button type="button" :aria-label="ariaLabel"><slot />{{ label }}</button>'
          },
          FerryLogo: true,
          CompanionTrigger: { template: '<div data-companion-trigger-stub />' },
          SiteFormDialog: true
        }
      }
    })
  }

  it('renders 5 primary tabs with >= 44px touch targets (min-h-11)', () => {
    const w = mountMobileNav()
    const nav = w.get('nav[aria-label="Mobile navigation"]')
    for (const label of ['Sites', 'Files', 'Terminal', 'Logs', 'More']) {
      const btn = nav.get(`button[aria-label="${label}"]`)
      expect(btn.classes()).toContain('min-h-11')
    }
  })

  it('switches compactSurface to terminal on click when connected and disables connected-only tabs when disconnected', async () => {
    const ui = useUiStore()
    const sessions = useSessionsStore()
    const dock = useDockState()

    const w = mountMobileNav()
    expect(w.get('button[aria-label="Files"]').attributes('disabled')).toBeDefined()
    expect(w.get('button[aria-label="Terminal"]').attributes('disabled')).toBeDefined()
    expect(w.get('button[aria-label="Logs"]').attributes('disabled')).toBeDefined()

    sessions.tabs[0].status = 'connected'
    await w.vm.$nextTick()
    await w.get('button[aria-label="Terminal"]').trigger('click')
    expect(ui.compactSurface).toBe('terminal')
    expect(dock.collapsed.value).toBe(false)
    expect(dock.tab.value).toBe('terminal')
  })

  it('shows compact Transfers pill above nav when transferring on files and switches surface on click', async () => {
    const ui = useUiStore()
    const sessions = useSessionsStore()
    sessions.tabs[0].status = 'connected'
    ui.setCompactSurface('files')

    const transfers = useTransferQueueStore()
    transfers.items.set('t1', {
      transferId: 't1',
      sessionId: sessions.activeTabId,
      kind: 'upload',
      state: 'progress',
      localPath: '/a',
      remotePath: '/b',
      isDir: false,
      bytesTransferred: 50,
      totalBytes: 100,
      bytesPerSec: 1024,
      etaMs: 1000,
      filesDone: 0,
      filesTotal: 1
    })

    const w = mountMobileNav()
    const pill = w.get('button[data-compact-transfers-pill]')
    await pill.trigger('click')
    expect(ui.compactSurface).toBe('transfers')
  })

  it('SiteTabBar adapts across Workbench, Custom (!showActivityRail && sitesSidebarEnabled), and Compact (< 768px)', async () => {
    const ui = useUiStore()
    ui.applyLayoutPreset('workbench')
    const w = mountTabBar()

    // Workbench: hides Settings, History, Companion
    expect(w.find('button[aria-label="Settings"]').exists()).toBe(false)
    expect(w.find('button[aria-label="Transfer History"]').exists()).toBe(false)
    expect(w.find('[data-companion-trigger-stub]').exists()).toBe(false)

    // Custom: !showActivityRail && sitesSidebarEnabled shows leading Sites toggle + restores Settings/History/Companion
    ui.setShowActivityRail(false, true)
    await w.vm.$nextTick()
    expect(w.find('button[aria-label="Toggle Sites sidebar"]').exists()).toBe(true)
    expect(w.find('button[aria-label="Settings"]').exists()).toBe(true)
    expect(w.find('button[aria-label="Transfer History"]').exists()).toBe(true)
    expect(w.find('[data-companion-trigger-stub]').exists()).toBe(true)

    // Compact (< 768px): renders compact session switcher trigger
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 400 })
    window.dispatchEvent(new Event('resize'))
    await w.vm.$nextTick()
    expect(w.find('button[aria-label="Switch connection tab"]').exists()).toBe(true)
  })
})
