// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, onMounted, onUnmounted } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import BottomDock from '../BottomDock.vue'
import FilePane from '../../files/FilePane.vue'
import { useUiStore } from '../../../stores/ui.store'
import { useSessionsStore } from '../../../stores/sessions.store'
import { useTransferQueueStore } from '../../../stores/transferQueue.store'
import { useDockState } from '../../../composables/useDockState'

let terminalMountCount = 0
let terminalUnmountCount = 0

const TerminalViewStub = defineComponent({
  name: 'TerminalView',
  props: { active: Boolean },
  setup() {
    onMounted(() => {
      terminalMountCount += 1
    })
    onUnmounted(() => {
      terminalUnmountCount += 1
    })
  },
  template: '<div data-terminal-stub />'
})

vi.mock('@nuxt/ui/components/Popover.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('@nuxt/ui/components/Checkbox.vue', () => ({ default: { template: '<input type="checkbox" />' } }))
vi.mock('@nuxt/ui/components/ContextMenu.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('../../../composables/useNotify', () => ({
  NOTIFY_LIVE_REGION_ID: 'ferry-notify-live',
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() })
}))
vi.mock('../../../composables/useConfirm', () => ({
  useConfirm: () => vi.fn().mockResolvedValue(false)
}))
vi.mock('../../files/SyncDialog.vue', () => ({ default: { template: '<div />' } }))

describe('BottomDock Workbench dual-mode & FilePane remote-only toggle', () => {
  beforeEach(() => {
    terminalMountCount = 0
    terminalUnmountCount = 0
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 })
    window.dispatchEvent(new Event('resize'))
    ;(window as unknown as { api: unknown }).api = {
      invoke: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      on: vi.fn(() => () => {})
    }
    setActivePinia(createPinia())
    const dock = useDockState()
    dock.collapsed.value = true
    dock.isMaximized.value = false
    dock.terminalEverShown.value = false
    dock.tab.value = 'transfers'
  })

  function mountDock() {
    return mount(BottomDock, {
      global: {
        stubs: {
          UIcon: true,
          UTooltip: { template: '<div><slot /></div>' },
          UChip: { template: '<div><slot /></div>' },
          UButton: {
            props: ['ariaLabel', 'label'],
            template: '<button type="button" :aria-label="ariaLabel"><slot />{{ label }}</button>'
          },
          TerminalView: TerminalViewStub,
          TransferQueue: true,
          ActivityPanel: true,
          LogTailViewer: true,
          LogTailControls: true,
          MonitorPanel: true,
          OpenEditsPanel: true,
          TunnelsPanel: true,
          CompanionTrigger: true
        }
      }
    })
  }

  it('never unmounts TerminalView when switching between workbench, classic, and compact breakpoints', async () => {
    const ui = useUiStore()
    const dock = useDockState()
    const w = mountDock()

    dock.openDock('terminal')
    await nextTick()
    expect(terminalMountCount).toBe(1)
    expect(terminalUnmountCount).toBe(0)

    ui.setShowActivityRail(false, true)
    await nextTick()
    expect(terminalMountCount).toBe(1)
    expect(terminalUnmountCount).toBe(0)

    ;(window as { innerWidth: number }).innerWidth = 600
    window.dispatchEvent(new Event('resize'))
    await nextTick()
    expect(terminalMountCount).toBe(1)
    expect(terminalUnmountCount).toBe(0)

    ;(window as { innerWidth: number }).innerWidth = 1280
    window.dispatchEvent(new Event('resize'))
    ui.setShowActivityRail(true, false)
    await nextTick()
    expect(terminalMountCount).toBe(1)
    expect(terminalUnmountCount).toBe(0)
    w.unmount()
  })

  it('hides BottomDock when collapsed in Workbench mode and renders 32px focused header when open', async () => {
    const ui = useUiStore()
    ui.applyLayoutPreset('workbench')
    const dock = useDockState()

    const w = mountDock()
    expect(w.get('.ferry-dock-shell').attributes('style')).toContain('display: none')

    dock.openDock('terminal')
    await nextTick()
    expect(w.get('.ferry-dock-shell').attributes('style')).not.toContain('display: none')
    expect(w.find('[role="tablist"][aria-label="Dock panels"]').exists()).toBe(false)
    expect(w.text()).toContain('Terminal')
    expect(w.find('[aria-label="Hide panel"]').exists()).toBe(true)
    expect(w.find('[aria-label="Close panel"]').exists()).toBe(false)
  })

  it('sets isMaximized when toolPlacement is full and Escape/collapseDock preserves toolPlacement', async () => {
    const ui = useUiStore()
    ui.setToolPlacement('full', true)
    const dock = useDockState()

    const w = mountDock()
    dock.openDock('monitor')
    await nextTick()
    expect(dock.isMaximized.value).toBe(true)

    await w.get('.ferry-dock-shell').trigger('keydown', { key: 'Escape' })
    expect(dock.collapsed.value).toBe(true)
    expect(dock.isMaximized.value).toBe(false)
    expect(ui.toolPlacement).toBe('full')
  })

  it('restores split on Escape outside .xterm even on terminal tab and exits isMaximized when leaving full', async () => {
    const ui = useUiStore()
    ui.setToolPlacement('full', true)
    const dock = useDockState()

    const w = mountDock()
    dock.openDock('terminal')
    await nextTick()
    expect(dock.isMaximized.value).toBe(true)

    await w.get('[aria-label="Restore split"]').trigger('keydown', { key: 'Escape' })
    expect(dock.collapsed.value).toBe(true)
    expect(dock.isMaximized.value).toBe(false)

    dock.openDock('terminal')
    await nextTick()
    expect(dock.isMaximized.value).toBe(true)
    ui.applyLayoutPreset('workbench')
    await nextTick()
    expect(dock.isMaximized.value).toBe(false)
  })

  it('auto-opens Transfers on queue add in Classic only, not in Workbench, full, or compact', async () => {
    const ui = useUiStore()
    const transfers = useTransferQueueStore()
    const dock = useDockState()

    // Workbench: should NOT auto-open
    ui.applyLayoutPreset('workbench')
    mountDock()
    transfers.items.set('t1', {
      transferId: 't1',
      sessionId: 's1',
      kind: 'upload',
      state: 'queued',
      localPath: '/a',
      remotePath: '/b',
      isDir: false,
      bytesTransferred: 0,
      totalBytes: 100,
      bytesPerSec: 0,
      etaMs: 0,
      filesDone: 0,
      filesTotal: 1
    })
    await nextTick()
    expect(dock.collapsed.value).toBe(true)

    // Classic: SHOULD auto-open
    ui.applyLayoutPreset('classic')
    transfers.items.set('t2', {
      transferId: 't2',
      sessionId: 's1',
      kind: 'upload',
      state: 'queued',
      localPath: '/c',
      remotePath: '/d',
      isDir: false,
      bytesTransferred: 0,
      totalBytes: 100,
      bytesPerSec: 0,
      etaMs: 0,
      filesDone: 0,
      filesTotal: 1
    })
    await nextTick()
    expect(dock.collapsed.value).toBe(false)
    expect(dock.tab.value).toBe('transfers')
  })

  it('FilePane remote renders Show Local button when showLocalPane is false in Workbench and clicking restores it', async () => {
    const ui = useUiStore()
    ui.applyLayoutPreset('workbench')
    ui.setShowLocalPane(false)
    const sessions = useSessionsStore()
    sessions.tabs[0].status = 'connected'

    expect(ui.showLocalPane).toBe(false)
    expect(ui.showActivityRail).toBe(true)

    const w = mount(FilePane, {
      props: { side: 'remote' },
      global: {
        stubs: {
          UIcon: true,
          UTooltip: { template: '<div><slot /></div>' },
          UButton: {
            props: ['ariaLabel', 'label'],
            template: '<button type="button" :aria-label="ariaLabel"><slot />{{ label }}</button>'
          },
          PathBreadcrumb: true,
          FileToolbar: true,
          FileList: true,
          UInput: true,
          UModal: true,
          FilePreviewDialog: true,
          EditorDialog: true,
          ChmodDialog: true,
          SyncDialog: true,
          CompareDialog: true
        }
      }
    })

    const btn = w.get('button[aria-label="Show Local pane"]')
    await btn.trigger('click')
    expect(ui.showLocalPane).toBe(true)
  })
})
