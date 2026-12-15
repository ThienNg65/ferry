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
import { useSitesStore } from '../../../stores/sites.store'
import { useDockState } from '../../../composables/useDockState'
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
  NOTIFY_LIVE_REGION_ID: 'ferry-notify-live',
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
        if (channel === 'sites:list') {
          return { ok: true, data: [...useSitesStore().sites] }
        }
        if (channel === 'edit:list' || channel === 'operations:list' || channel === 'transfer:list' || channel === 'tunnels:list') {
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

  it('does not auto-open LayoutPickerDialog on first launch after legal consent (users land directly in Workbench)', async () => {
    const settings = useSettingsStore()
    const picker = useLayoutPickerDialog()
    settings.loaded = true
    settings.termsAcceptance = null

    const w = mountApp()
    await flushPromises()
    expect(picker.isOpen.value).toBe(false)

    settings.termsAcceptance = { version: LEGAL_POLICY_VERSION, acceptedAt: new Date().toISOString() }
    await nextTick()
    expect(picker.isOpen.value).toBe(false)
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

  it('Compact (< 768px) disconnected tapping a saved site opens ConnectWorkspacePanel and Connect calls connectToSite', async () => {
    const ui = useUiStore()
    const sites = useSitesStore()
    const sessions = useSessionsStore()
    ui.setLayoutPickerSeen(true)
    const sampleSite = {
      id: 's-compact',
      name: 'Compact Host',
      host: 'compact.example.com',
      port: 22,
      username: 'ubuntu',
      authMethod: 'agent' as const,
      hasPassword: false,
      hasPassphrase: false,
      createdAt: '',
      updatedAt: ''
    }
    sites.sites = [sampleSite]
    sites.loading = false
    const connectSpy = vi.spyOn(sessions, 'connectToSite').mockResolvedValue()

    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 480 })
    window.dispatchEvent(new Event('resize'))

    const w = mountApp()
    await flushPromises()

    await w.get('[data-site-row][data-site-id="s-compact"]').trigger('click')
    await nextTick()

    const connectBtn = w.findAll('button').find((b) => b.text().trim() === 'Connect')
    expect(connectBtn).toBeDefined()
    await connectBtn!.trigger('click')
    expect(connectSpy).toHaveBeenCalledWith(sampleSite, undefined)
    w.unmount()
  })

  it('Compact (< 768px) connected with toolPlacement=full keeps FilePane container non-inert when switching back to Files', async () => {
    const ui = useUiStore()
    const sessions = useSessionsStore()
    const dock = useDockState()
    ui.setLayoutPickerSeen(true)
    ui.setToolPlacement('full', true)

    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 480 })
    window.dispatchEvent(new Event('resize'))

    const w = mountApp()
    sessions.tabs[0].status = 'connected'
    await flushPromises()
    await nextTick()

    dock.openDock('terminal')
    await nextTick()
    expect(ui.compactSurface).toBe('terminal')

    ui.setCompactSurface('files')
    await nextTick()

    const paneContainer = w.get('file-pane-stub').element.parentElement
    expect(paneContainer?.hasAttribute('inert')).toBe(false)
    w.unmount()
  })

  it('Compact (< 768px) connected syncs openDock(tail) and Ctrl+` with compactSurface', async () => {
    const ui = useUiStore()
    const sessions = useSessionsStore()
    const dock = useDockState()
    ui.setLayoutPickerSeen(true)

    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 480 })
    window.dispatchEvent(new Event('resize'))

    const w = mountApp()
    sessions.tabs[0].status = 'connected'
    await flushPromises()
    await nextTick()

    dock.openDock('tail')
    expect(ui.compactSurface).toBe('tail')

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backquote', ctrlKey: true, bubbles: true }))
    await nextTick()
    expect(ui.compactSurface).toBe('terminal')

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Backquote', ctrlKey: true, bubbles: true }))
    await nextTick()
    expect(ui.compactSurface).toBe('files')
    w.unmount()
  })

  it('Local/Remote drag resizer computes width relative to panesContainerRef offset by ActivityRail + SitesSidebar', async () => {
    const ui = useUiStore()
    const sessions = useSessionsStore()
    ui.setLayoutPickerSeen(true)
    ui.applyLayoutPreset('workbench')

    const w = mountApp()
    sessions.tabs[0].status = 'connected'
    await flushPromises()
    await nextTick()

    const resizer = w.get('[role="separator"][aria-label="Resize panes"]')
    const panesContainer = resizer.element.closest('.flex-1.relative') as HTMLElement
    vi.spyOn(panesContainer, 'getBoundingClientRect').mockReturnValue({
      left: 316,
      right: 1116,
      top: 40,
      bottom: 840,
      width: 800,
      height: 800,
      x: 316,
      y: 40,
      toJSON: () => ({})
    })

    await resizer.trigger('mousedown')
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 716 }))
    window.dispatchEvent(new MouseEvent('mouseup'))

    expect(ui.localPaneWidth).toBe(50)
    w.unmount()
  })

  it('SettingsDialog changing Tool placement flips ui.layoutPreset to custom', async () => {
    const ui = useUiStore()
    const { useLicenseStore } = await import('../../../stores/license.store')
    useLicenseStore().status = { ...useLicenseStore().status, tier: 'personal', isPro: true }
    ui.applyLayoutPreset('workbench')
    expect(ui.layoutPreset).toBe('workbench')

    const w = mount(SettingsDialog, {
      props: { open: true },
      global: {
        stubs: {
          UIcon: true,
          UModal: { props: ['open'], template: '<div v-if="open"><slot name="body" /><slot name="footer" /></div>' },
          UButton: { props: ['label'], template: '<button type="button">{{ label }}<slot /></button>' },
          URadioGroup: {
            props: ['modelValue', 'items'],
            emits: ['update:modelValue'],
            template:
              '<div><button v-for="it in (items || [])" :key="it.value" type="button" :data-radio-val="it.value" @click="$emit(\'update:modelValue\', it.value)">{{ it.label }}</button></div>'
          },
          USwitch: { props: ['ariaLabel'], template: '<input type="checkbox" :aria-label="ariaLabel" />' },
          UInput: { template: '<input />' },
          UTooltip: { template: '<div><slot /></div>' },
          UAlert: true,
          PasswordInput: true,
          EditorSettingsPanel: true
        }
      }
    })

    await w.get('button[data-radio-val="full"]').trigger('click')
    expect(ui.toolPlacement).toBe('full')
    expect(ui.layoutPreset).toBe('custom')
  })
})
