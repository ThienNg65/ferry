// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import ActivityRail from '../ActivityRail.vue'
import CompanionTrigger from '../../companion/CompanionTrigger.vue'
import { useUiStore } from '../../../stores/ui.store'
import { useSessionsStore } from '../../../stores/sessions.store'
import { useCompanionStore } from '../../../stores/companion.store'
import { useDockState } from '../../../composables/useDockState'

describe('ActivityRail & CompanionTrigger placement', () => {
  beforeEach(() => {
    ;(window as unknown as { api: unknown }).api = {
      invoke: vi.fn().mockResolvedValue({}),
      on: vi.fn(() => () => {})
    }
    setActivePinia(createPinia())
    const dock = useDockState()
    dock.collapsed.value = true
    dock.isMaximized.value = false
  })

  function mountRail() {
    return mount(ActivityRail, {
      global: {
        stubs: {
          UIcon: true,
          UTooltip: { template: '<div><slot /></div>' },
          UButton: {
            props: ['ariaLabel', 'label'],
            template: '<button type="button" :aria-label="ariaLabel"><slot />{{ label }}</button>'
          },
          CompanionAvatar: true,
          Teleport: true
        }
      }
    })
  }

  it('renders 6 primary surface buttons and 3 bottom utility controls', () => {
    const w = mountRail()
    const nav = w.get('nav[aria-label="Workspace navigation"]')
    for (const label of ['Sites', 'Files', 'Terminal', 'Log Tail', 'Monitor', 'Tunnels', 'History', 'Settings']) {
      expect(nav.find(`button[aria-label="${label}"]`).exists()).toBe(true)
    }
    expect(nav.find('[data-companion-trigger][data-companion-placement="rail"]').exists()).toBe(true)
  })

  it('disables Terminal, Log Tail, Monitor, and Tunnels when disconnected', () => {
    const w = mountRail()
    for (const label of ['Terminal', 'Log Tail', 'Monitor', 'Tunnels']) {
      expect(w.get(`button[aria-label="${label}"]`).attributes('disabled')).toBeDefined()
    }
  })

  it('toggles SitesSidebar when connected and sitesSidebarEnabled is true', async () => {
    const ui = useUiStore()
    const sessions = useSessionsStore()
    sessions.tabs[0].status = 'connected'
    ui.setSitesSidebarOpen(false)

    const w = mountRail()
    await w.get('button[aria-label="Sites"]').trigger('click')
    expect(ui.sitesSidebarOpen).toBe(true)
  })

  it('focuses the Sites sidebar search input when disconnected and sitesSidebarEnabled is true', async () => {
    const searchInput = document.createElement('input')
    searchInput.setAttribute('aria-label', 'Search saved sites')
    document.body.appendChild(searchInput)
    const focusSpy = vi.spyOn(searchInput, 'focus')

    const w = mountRail()
    await w.get('button[aria-label="Sites"]').trigger('click')
    expect(focusSpy).toHaveBeenCalledTimes(1)
    searchInput.remove()
  })

  it('switches to or opens a disconnected tab when sitesSidebarEnabled is false (Page mode)', async () => {
    const ui = useUiStore()
    const sessions = useSessionsStore()
    sessions.tabs[0].status = 'connected'
    ui.setSitesSidebarMode('page', true)
    const openNewTabSpy = vi.spyOn(sessions, 'openNewTab')

    const w = mountRail()
    await w.get('button[aria-label="Sites"]').trigger('click')
    expect(openNewTabSpy).toHaveBeenCalledTimes(1)
  })

  it('opens Terminal via openDock and clicking Files collapses an open maximized tool panel', async () => {
    const sessions = useSessionsStore()
    sessions.tabs[0].status = 'connected'
    const dock = useDockState()

    const w = mountRail()
    await w.get('button[aria-label="Terminal"]').trigger('click')
    expect(dock.collapsed.value).toBe(false)
    expect(dock.tab.value).toBe('terminal')

    dock.isMaximized.value = true
    await w.get('button[aria-label="Files"]').trigger('click')
    expect(dock.isMaximized.value).toBe(false)
    expect(dock.collapsed.value).toBe(true)
  })

  it('CompanionTrigger with placement="compact-banner" renders bottom-centered notice above MobileBottomNav', async () => {
    const companion = useCompanionStore()
    companion.noticeReady = true
    companion.notice = {
      id: 'first-run',
      kind: 'intro',
      title: 'Ferry Companion is ready',
      body: 'Ask questions about your active server.',
      ctaLabel: 'Open Companion'
    }

    const w = mount(CompanionTrigger, {
      props: { placement: 'compact-banner', showNotice: true },
      global: {
        stubs: {
          UIcon: true,
          UTooltip: { template: '<div><slot /></div>' },
          UButton: { template: '<button type="button"><slot /></button>' },
          CompanionAvatar: true,
          Teleport: { template: '<div><slot /></div>' }
        }
      }
    })

    await nextTick()
    const notice = w.get('[data-companion-notice]')
    expect(notice.attributes('style')).toContain('bottom: calc(64px + env(safe-area-inset-bottom, 0px))')
    expect(notice.attributes('style')).toContain('translateX(-50%)')
  })
})
