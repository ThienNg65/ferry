// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, onMounted, onUnmounted } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { LEGAL_POLICY_VERSION } from '@shared/contract'
import App from '../../../App.vue'
import SettingsDialog from '../SettingsDialog.vue'
import CommandPalette from '../CommandPalette.vue'
import '../../../components/files/FilePane.vue'
import { useUiStore } from '../../../stores/ui.store'
import { useSettingsStore } from '../../../stores/settings.store'
import { useSessionsStore } from '../../../stores/sessions.store'
import { useLayoutPickerDialog } from '../../../composables/useLayoutPickerDialog'
import { clearDirtyUiPrefs } from '../../../utils/uiPref'

let dockMountCount = 0
let dockUnmountCount = 0

const BottomDockStub = defineComponent({
  name: 'BottomDock',
  setup() {
    onMounted(() => {
      dockMountCount += 1
    })
    onUnmounted(() => {
      dockUnmountCount += 1
    })
  },
  template: '<div data-bottom-dock-stub />'
})

vi.mock('@nuxt/ui/locale', () => ({ en: {} }))
vi.mock('@nuxt/ui/composables', () => ({ extendLocale: (base: unknown) => base }))
vi.mock('@nuxt/ui/components/Checkbox.vue', () => ({ default: { template: '<input type="checkbox" />' } }))
vi.mock('@nuxt/ui/components/Switch.vue', () => ({ default: { props: ['ariaLabel'], template: '<input type="checkbox" :aria-label="ariaLabel" />' } }))
vi.mock('@nuxt/ui/components/Collapsible.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('@nuxt/ui/components/ContextMenu.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('@nuxt/ui/components/ColorPicker.vue', () => ({ default: { template: '<div />' } }))
vi.mock('@nuxt/ui/components/Popover.vue', () => ({ default: { template: '<div><slot /><slot name="content" /></div>' } }))
vi.mock('@nuxt/ui/components/CommandPalette.vue', () => ({ default: { template: '<div />' } }))
vi.mock('../../../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() })
}))
vi.mock('../../../composables/useConfirm', () => ({
  useConfirm: () => vi.fn().mockResolvedValue(false)
}))

describe('WorkbenchShellIntegration', () => {
  beforeEach(() => {
    dockMountCount = 0
    dockUnmountCount = 0
    localStorage.clear()
    clearDirtyUiPrefs()
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 })
    window.dispatchEvent(new Event('resize'))
    vi.stubGlobal('useToast', () => ({ add: vi.fn(), remove: vi.fn() }))
    ;(window as unknown as { api: unknown }).api = {
      invoke: vi.fn(async (channel: string) => {
        if (channel === 'sites:list' || channel === 'edit:list' || channel === 'operations:list' || channel === 'transfer:list' || channel === 'tunnels:list') {
          return { ok: true, data: [] }
        }
        if (channel === 'settings:get') {
          return { ok: true, data: { openTabSiteIds: [], termsAcceptance: null } }
        }
        if (channel === 'system:getAppVersion') {
          return { ok: true, data: { version: '1.0.0' } }
        }
        return { ok: true, data: {} }
      }),
      on: vi.fn(() => () => {})
    }
    setActivePinia(createPinia())
    useLayoutPickerDialog().close()
  })

  afterEach(async () => {
    await flushPromises()
    await new Promise((r) => setTimeout(r, 50))
  })

  function mountApp() {
    return mount(App, {
      global: {
        stubs: {
          UApp: { template: '<div><slot /></div>' },
          UIcon: true,
          UTooltip: { template: '<div><slot /></div>' },
          UDropdownMenu: { template: '<div><slot /></div>' },
          UPopover: { template: '<div><slot /><slot name="content" /></div>' },
          UButton: {
            props: ['ariaLabel', 'label'],
            template: '<button type="button" :aria-label="ariaLabel"><slot />{{ label }}</button>'
          },
          UInput: { template: '<input />' },
          UCard: { template: '<div><slot name="header" /><slot /><slot name="footer" /></div>' },
          UFormField: { template: '<div><slot /></div>' },
          URadioGroup: { template: '<div />' },
          UAlert: true,
          USkeleton: true,
          SiteTabBar: true,
          ConnectionModals: true,
          ShortcutsDialog: true,
          CommandPalette: true,
          BottomDock: BottomDockStub,
          FilePane: true,
          SessionManagerView: true,
          HistoryDialog: true,
          LegalConsentDialog: true,
          CompanionPanel: true,
          EditorDialog: true,
          SiteFormDialog: true,
          ImportSessionsDialog: true,
          ExportSshConfigDialog: true,
          LayoutPickerDialog: true,
          SettingsDialog: true
        }
      }
    })
  }

  it('gates LayoutPickerDialog strictly after !needsLegalConsent and !ui.layoutPickerSeen', async () => {
    const settings = useSettingsStore()
    const picker = useLayoutPickerDialog()
    settings.loaded = true
    settings.termsAcceptance = null

    const w = mountApp()
    await flushPromises()
    expect(picker.isOpen.value).toBe(false)

    settings.termsAcceptance = { version: LEGAL_POLICY_VERSION, acceptedAt: new Date().toISOString() }
    await nextTick()
    expect(picker.isOpen.value).toBe(true)
    w.unmount()
  })

  it('never unmounts BottomDock when switching presets or resizing across breakpoints while connected', async () => {
    const ui = useUiStore()
    const sessions = useSessionsStore()
    const settings = useSettingsStore()
    settings.loaded = true
    settings.termsAcceptance = { version: LEGAL_POLICY_VERSION, acceptedAt: new Date().toISOString() }
    ui.setLayoutPickerSeen(true)

    const w = mountApp()
    sessions.tabs[0].status = 'connected'
    await flushPromises()
    await nextTick()

    expect(dockMountCount).toBe(1)
    expect(dockUnmountCount).toBe(0)

    ui.applyLayoutPreset('classic')
    await nextTick()
    ui.setShowActivityRail(true, true)
    await nextTick()
    ui.applyLayoutPreset('workbench')
    await nextTick()

    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 600 })
    window.dispatchEvent(new Event('resize'))
    await nextTick()

    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 })
    window.dispatchEvent(new Event('resize'))
    await nextTick()

    expect(dockMountCount).toBe(1)
    expect(dockUnmountCount).toBe(0)
    await flushPromises()
    w.unmount()
  })

  it('Ctrl+B toggles sitesSidebarOpen outside xterm/inputs, and ignores Ctrl+B inside .xterm', async () => {
    const ui = useUiStore()
    ui.applyLayoutPreset('workbench')
    ui.setLayoutPickerSeen(true)
    const w = mountApp()
    await flushPromises()

    expect(ui.sitesSidebarOpen).toBe(false)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true }))
    expect(ui.sitesSidebarOpen).toBe(true)

    const xterm = document.createElement('div')
    xterm.className = 'xterm'
    document.body.appendChild(xterm)
    xterm.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true }))
    expect(ui.sitesSidebarOpen).toBe(true)
    xterm.remove()
    w.unmount()
  })

  it('SettingsDialog renders Workspace Layout section, maps Tool placement, and hides Show Companion in dock in Workbench', () => {
    const ui = useUiStore()
    ui.applyLayoutPreset('workbench')

    const w = mount(SettingsDialog, {
      props: { open: true },
      global: {
        stubs: {
          UIcon: true,
          UModal: { props: ['open'], template: '<div v-if="open"><slot name="body" /><slot name="footer" /></div>' },
          UButton: { props: ['label'], template: '<button type="button">{{ label }}<slot /></button>' },
          URadioGroup: { template: '<div />' },
          USwitch: { props: ['ariaLabel'], template: '<input type="checkbox" :aria-label="ariaLabel" />' },
          UInput: { template: '<input />' },
          UTooltip: { template: '<div><slot /></div>' },
          UAlert: true,
          PasswordInput: true,
          EditorSettingsPanel: true
        }
      }
    })

    expect(w.text()).toContain('Workspace layout')
    expect(w.text()).toContain('Open visual layout picker')
    expect(w.text()).toContain('Tool placement')
    expect(w.find('input[aria-label="Show Companion in dock"]').exists()).toBe(false)
  })

  it('CommandPalette includes the 4 layout commands', () => {
    const w = mount(CommandPalette, {
      global: {
        stubs: {
          UModal: { template: '<div><slot name="content" /></div>' },
          UCommandPalette: {
            props: ['groups'],
            template: '<div><div v-for="g in groups" :key="g.id"><span v-for="item in g.items" :key="item.id">{{ item.label }}</span></div></div>'
          }
        }
      }
    })

    const text = w.text()
    expect(text).toContain('Switch to Modern Workbench layout')
    expect(text).toContain('Switch to Classic layout')
    expect(text).toContain('Toggle Sites sidebar')
    expect(text).toContain('Open Layout Picker')
  })
})
