// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { mount, type VueWrapper } from '@vue/test-utils'
import BottomDock from '../BottomDock.vue'
import { useUiStore } from '../../../stores/ui.store'
import { useDockState } from '../../../composables/useDockState'

vi.mock('@nuxt/ui/components/Popover.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('@nuxt/ui/components/Checkbox.vue', () => ({ default: { template: '<input type="checkbox" />' } }))
vi.mock('@nuxt/ui/components/ContextMenu.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('@nuxt/ui/components/DropdownMenu.vue', () => ({ default: { template: '<div><slot /></div>' } }))
vi.mock('../../../composables/useNotify', () => ({
  NOTIFY_LIVE_REGION_ID: 'ferry-notify-live',
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() })
}))
vi.mock('../../../composables/useConfirm', () => ({
  useConfirm: () => vi.fn().mockResolvedValue(false)
}))
vi.mock('../../files/SyncDialog.vue', () => ({ default: { template: '<div />' } }))

const WINDOW_W = 1600
const WINDOW_H = 1200
const CONTAINER_W = 800
const CONTAINER_H = 700

function pointer(type: string, init: { pointerId: number; clientX?: number; clientY?: number }): PointerEvent {
  return new PointerEvent(type, { button: 0, bubbles: true, clientX: 0, clientY: 0, ...init })
}

describe('BottomDock resizer', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    })
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: WINDOW_W })
    Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: WINDOW_H })
    ;(window as unknown as { api: unknown }).api = {
      invoke: vi.fn().mockResolvedValue({ ok: true, data: [] }),
      on: vi.fn(() => () => {})
    }
    setActivePinia(createPinia())
    const dock = useDockState()
    dock.collapsed.value = false
    dock.isMaximized.value = false
    dock.tab.value = 'transfers'
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  function mountDock(position: 'bottom' | 'right') {
    const ui = useUiStore()
    ui.dockPosition = position
    ui.setDockWidth(460)
    ui.setDockHeight(300)
    wrapper = mount(BottomDock, {
      attachTo: document.body,
      global: {
        stubs: {
          UIcon: true,
          UTooltip: { template: '<div><slot /></div>' },
          UChip: { template: '<div><slot /></div>' },
          UButton: { props: ['ariaLabel', 'label'], template: '<button type="button" :aria-label="ariaLabel"><slot />{{ label }}</button>' },
          TerminalView: true,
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
    const dockRoot = wrapper.element as HTMLElement
    const container = dockRoot.parentElement!
    const realRect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this === container) {
        return { x: 0, y: 0, left: 0, top: 0, right: CONTAINER_W, bottom: CONTAINER_H, width: CONTAINER_W, height: CONTAINER_H, toJSON: () => ({}) }
      }
      return realRect.call(this)
    })
    return { ui, handle: wrapper.get('[role="separator"]') }
  }

  it('clamps a right-dock drag to its container, not the window', async () => {
    const { ui, handle } = mountDock('right')

    handle.element.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 1000 }))
    window.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 0 }))
    window.dispatchEvent(pointer('pointerup', { pointerId: 1, clientX: 0 }))
    await nextTick()

    expect(ui.dockWidth).toBe(Math.round(CONTAINER_W * 0.6))
  })

  it('clamps a bottom-dock drag to its container, not the window', async () => {
    const { ui, handle } = mountDock('bottom')

    handle.element.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientY: 1000 }))
    window.dispatchEvent(pointer('pointermove', { pointerId: 1, clientY: 0 }))
    window.dispatchEvent(pointer('pointerup', { pointerId: 1, clientY: 0 }))
    await nextTick()

    expect(ui.dockHeight).toBe(CONTAINER_H - 224)
  })

  it('clamps keyboard resizing to the container', async () => {
    const { ui, handle } = mountDock('right')
    ui.setDockWidth(Math.round(CONTAINER_W * 0.6) - 4)

    await handle.trigger('keydown', { key: 'ArrowLeft' })

    expect(ui.dockWidth).toBe(Math.round(CONTAINER_W * 0.6))
  })

  it('ignores moves and releases from a second pointer while one drag is active', async () => {
    const { ui, handle } = mountDock('right')

    handle.element.dispatchEvent(pointer('pointerdown', { pointerId: 1, clientX: 1000 }))
    window.dispatchEvent(pointer('pointermove', { pointerId: 2, clientX: 0 }))
    window.dispatchEvent(pointer('pointerup', { pointerId: 2, clientX: 0 }))
    expect(handle.attributes('aria-valuenow')).toBe('460')
    expect(ui.dockWidth).toBe(460)

    window.dispatchEvent(pointer('pointermove', { pointerId: 1, clientX: 990 }))
    window.dispatchEvent(pointer('pointerup', { pointerId: 1, clientX: 990 }))
    await nextTick()
    expect(ui.dockWidth).toBe(470)
  })

  it('releases the drag on pointercancel so the next drag can start', async () => {
    const { ui, handle } = mountDock('right')

    handle.element.dispatchEvent(pointer('pointerdown', { pointerId: 3, clientX: 1000 }))
    window.dispatchEvent(pointer('pointermove', { pointerId: 3, clientX: 995 }))
    window.dispatchEvent(pointer('pointercancel', { pointerId: 3, clientX: 995 }))
    await nextTick()
    expect(ui.dockWidth).toBe(465)

    handle.element.dispatchEvent(pointer('pointerdown', { pointerId: 4, clientX: 1000 }))
    window.dispatchEvent(pointer('pointermove', { pointerId: 4, clientX: 998 }))
    window.dispatchEvent(pointer('pointerup', { pointerId: 4, clientX: 998 }))
    await nextTick()
    expect(ui.dockWidth).toBe(467)
  })
})
