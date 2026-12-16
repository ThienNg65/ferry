import { ref, watch } from 'vue'
import { migrateLegacyPref, readStored, writeStored } from '../utils/uiPref'
import { clampDockHeight, useUiStore } from '../stores/ui.store'
import { useViewportBreakpoint } from './useViewportBreakpoint'

export type DockTab = 'transfers' | 'tail' | 'terminal' | 'activity' | 'monitor' | 'edits' | 'tunnels'

const COLLAPSED_KEY = 'ferry:ui:dockCollapsed'
const LEGACY_COLLAPSED_KEY = 'ferry:dock:collapsed'

function loadCollapsed(): boolean {
  migrateLegacyPref(LEGACY_COLLAPSED_KEY, COLLAPSED_KEY)
  return readStored(COLLAPSED_KEY) !== 'false'
}

const collapsed = ref(loadCollapsed())
watch(collapsed, (value) => writeStored(COLLAPSED_KEY, String(value)))
const tab = ref<DockTab>('transfers')
const isMaximized = ref(false)
/**
 * Once true, TerminalView stays mounted forever (it renders in a v-show
 * sibling in BottomDock.vue) so its xterm instances and scrollback never get
 * torn down by dock-tab switching.
 */
const terminalEverShown = ref(false)

/** Height a bottom dock opens at for a log tail: about half the window, or the current height if that is larger. */
export function tailDockHeight(currentHeight: number, windowInnerHeight: number): number {
  return clampDockHeight(Math.max(currentHeight, Math.round(windowInnerHeight * 0.5)), windowInnerHeight)
}

/**
 * Shared BottomDock open/tab state. BottomDock.vue owns the rendering; other
 * components (e.g. the TitleBar busy indicator) can call `openDock()` to
 * expand it on a specific tab.
 */
export function useDockState() {
  const { isCompact } = useViewportBreakpoint()

  function openDock(target: DockTab): void {
    const ui = useUiStore()
    collapsed.value = false
    tab.value = target
    if (target === 'terminal') {
      terminalEverShown.value = true
    }
    isMaximized.value = ui.toolPlacement === 'full'
    if (isCompact.value) {
      ui.setCompactSurface(target)
    }
    if (target === 'tail' && ui.toolPlacement === 'bottom' && typeof window !== 'undefined') {
      ui.setDockHeight(tailDockHeight(ui.dockHeight, window.innerHeight))
    }
  }

  function toggleMaximize(): void {
    if (collapsed.value) {
      collapsed.value = false
    }
    isMaximized.value = !isMaximized.value
  }

  function collapseDock(): void {
    collapsed.value = true
    isMaximized.value = false
    if (isCompact.value) {
      const ui = useUiStore()
      if (ui.compactSurface !== 'sites') {
        ui.setCompactSurface('files')
      }
    }
  }

  const reloadCollapsed = (): void => {
    collapsed.value = loadCollapsed()
  }
  return { collapsed, tab, terminalEverShown, isMaximized, openDock, toggleMaximize, collapseDock, reloadCollapsed }
}
