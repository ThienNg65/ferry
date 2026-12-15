// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import BottomStatusBar from '../BottomStatusBar.vue'
import { useUiStore } from '../../../stores/ui.store'
import { useSessionsStore } from '../../../stores/sessions.store'
import { useTransferQueueStore } from '../../../stores/transferQueue.store'
import { useDockState } from '../../../composables/useDockState'
import { useLayoutPickerDialog } from '../../../composables/useLayoutPickerDialog'
import { useLicenseStore } from '../../../stores/license.store'
import { useUpgradeDialog } from '../../../composables/useUpgradeDialog'

describe('BottomStatusBar', () => {
  beforeEach(() => {
    ;(window as unknown as { api: unknown }).api = {
      invoke: vi.fn().mockResolvedValue({}),
      on: vi.fn(() => () => {})
    }
    setActivePinia(createPinia())
    const dock = useDockState()
    dock.collapsed.value = true
    dock.isMaximized.value = false
    useLayoutPickerDialog().close()
    useUpgradeDialog().close()
  })

  function mountBar() {
    return mount(BottomStatusBar, {
      global: {
        stubs: {
          UIcon: true,
          UPopover: { template: '<div><slot /><slot name="content" /></div>' },
          USwitch: {
            props: ['modelValue'],
            template: '<input type="checkbox" :checked="modelValue" @change="$emit(\'update:modelValue\', !modelValue)" />'
          },
          UButton: {
            props: ['ariaLabel', 'label'],
            template: '<button type="button" :aria-label="ariaLabel"><slot />{{ label }}</button>'
          }
        }
      }
    })
  }

  it('displays Transfers, Activity, and Edits buttons and shows live active count and speed when transferring', () => {
    const sessions = useSessionsStore()
    sessions.tabs[0].status = 'connected'
    sessions.tabs[0].label = 'root@prod'

    const transfers = useTransferQueueStore()
    transfers.items.set('t1', {
      transferId: 't1',
      sessionId: sessions.activeTabId,
      kind: 'upload',
      state: 'progress',
      localPath: '/tmp/a',
      remotePath: '/root/a',
      isDir: false,
      bytesTransferred: 512,
      totalBytes: 1024,
      bytesPerSec: 2048,
      etaMs: 1000,
      filesDone: 0,
      filesTotal: 1
    })

    const w = mountBar()
    expect(w.text()).toContain('Transfers')
    expect(w.text()).toContain('Activity')
    expect(w.text()).toContain('Edits')
    expect(w.text()).toContain('2.0 KB/s')
    expect(w.text()).toContain('root@prod')
  })

  it('clicking Transfers opens transfers in useDockState and clicking again collapses', async () => {
    const sessions = useSessionsStore()
    sessions.tabs[0].status = 'connected'
    const dock = useDockState()

    const w = mountBar()
    const btn = w.get('button[aria-label="Transfers"]')
    await btn.trigger('click')
    expect(dock.collapsed.value).toBe(false)
    expect(dock.tab.value).toBe('transfers')

    await btn.trigger('click')
    expect(dock.collapsed.value).toBe(true)
  })

  it('gates every per-element control for Free users without changing the layout', async () => {
    const ui = useUiStore()
    const upgrade = useUpgradeDialog()
    const w = mountBar()

    for (const selector of [
      '[data-layout-control="activity-rail"]',
      '[data-layout-control="sites-page"]',
      '[data-layout-control="file-panes"]',
      '[data-layout-control="tools-right"]'
    ]) {
      await w.get(selector).trigger('click')
      await flushPromises()
      expect(upgrade.isOpen.value).toBe(true)
      expect(upgrade.feature.value).toBe('custom_layout')
      expect(ui.layoutPreset).toBe('workbench')
    }
  })

  it('allows Pro users to change every per-element layout setting', async () => {
    const ui = useUiStore()
    useLicenseStore().status.isPro = true
    const w = mountBar()

    await w.get('[data-layout-control="activity-rail"]').trigger('click')
    expect(ui.showActivityRail).toBe(false)
    expect(ui.layoutPreset).toBe('custom')

    await w.get('[data-layout-control="sites-pinned"]').trigger('click')
    expect(ui.sitesSidebarMode).toBe('pinned')

    await w.get('[data-layout-control="file-panes"]').trigger('click')
    expect(ui.showLocalPane).toBe(false)

    await w.get('[data-layout-control="tools-right"]').trigger('click')
    expect(ui.toolPlacement).toBe('right')
    expect(ui.layoutPreset).toBe('custom')
  })

  it('Quick Layout Switcher switches presets, flips Quick Toggles to custom, and opens LayoutPickerDialog', async () => {
    const ui = useUiStore()
    const picker = useLayoutPickerDialog()
    useLicenseStore().status.isPro = true

    const w = mountBar()
    await w.get('button[data-layout-preset="classic"]').trigger('click')
    expect(ui.layoutPreset).toBe('classic')
    expect(ui.showActivityRail).toBe(false)

    await w.get('button[data-layout-preset="workbench"]').trigger('click')
    expect(ui.layoutPreset).toBe('workbench')

    await w.get('button[data-toggle-local-pane]').trigger('click')
    expect(ui.showLocalPane).toBe(false)
    expect(ui.layoutPreset).toBe('custom')

    await w.get('button[data-open-layout-picker]').trigger('click')
    expect(picker.isOpen.value).toBe(true)
  })
})

describe('BottomStatusBar notification bell', () => {
  it('renders the notification bell', () => {
    ;(window as unknown as { api: unknown }).api = {
      invoke: vi.fn().mockResolvedValue({}),
      on: vi.fn(() => () => {})
    }
    setActivePinia(createPinia())
    const w = mount(BottomStatusBar, {
      global: {
        stubs: {
          UIcon: true,
          NotificationBell: { template: '<i data-bell />' },
          UPopover: { template: '<div><slot /><slot name="content" /></div>' },
          USwitch: true,
          UButton: true
        }
      }
    })
    expect(w.find('[data-bell]').exists()).toBe(true)
  })
})
