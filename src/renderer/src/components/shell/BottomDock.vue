<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { useTailStreamsStore } from '../../stores/tailStreams.store'
import { useSessionsStore } from '../../stores/sessions.store'
import { useTransferQueueStore } from '../../stores/transferQueue.store'
import { useOperationsStore } from '../../stores/operations.store'
import {
  DEFAULT_DOCK_WIDTH,
  MIN_DOCK_HEIGHT,
  MIN_DOCK_WIDTH,
  clampDockHeight,
  clampDockWidth,
  useUiStore
} from '../../stores/ui.store'
import { useEditSessionsStore } from '../../stores/editSessions.store'
import { useTunnelsStore } from '../../stores/tunnels.store'
import { useCompanionStore } from '../../stores/companion.store'
import { TERMINAL_SEARCH_EVENT } from '../../stores/terminalStreams.store'
import { useDockState, type DockTab } from '../../composables/useDockState'
import { DOCK_HEADER_SLOTS_KEY } from '../../composables/useDockHeaderSlots'
import { useScrollFade } from '../../composables/useScrollFade'
import { useTravelingIndicator } from '../../composables/useTravelingIndicator'
import { useViewportBreakpoint } from '../../composables/useViewportBreakpoint'
import { onTablistKeydown, onTabStripWheel } from '../../utils/tablistKeys'
import TransferQueue from '../transfers/TransferQueue.vue'
import LogTailViewer from '../logs/LogTailViewer.vue'
import LogTailControls from '../logs/LogTailControls.vue'
import TerminalView from '../terminal/TerminalView.vue'
import TerminalHighlighterMenu from '../terminal/TerminalHighlighterMenu.vue'
import ActivityPanel from '../activity/ActivityPanel.vue'
import MonitorPanel from '../monitor/MonitorPanel.vue'
import OpenEditsPanel from '../edits/OpenEditsPanel.vue'
import TunnelsPanel from '../tunnels/TunnelsPanel.vue'
import CompanionTrigger from '../companion/CompanionTrigger.vue'
import FeatureTooltip from './FeatureTooltip.vue'
import ProBadge from './ProBadge.vue'

const tailStreams = useTailStreamsStore()
const sessions = useSessionsStore()
const transfers = useTransferQueueStore()
const operations = useOperationsStore()
const ui = useUiStore()
const editSessions = useEditSessionsStore()
const tunnels = useTunnelsStore()
const companion = useCompanionStore()

// Dock open/tab state is shared via useDockState so other components (e.g.
// the TitleBar busy indicator) can open the dock on a specific tab.
const { collapsed, tab, terminalEverShown, isMaximized, openDock, toggleMaximize, collapseDock } = useDockState()
const { isCompact, isTablet } = useViewportBreakpoint()
const workbenchMode = computed(() => ui.showActivityRail && !isCompact.value)
const dockVisible = computed(() =>
  isCompact.value ? ui.compactSurface !== 'sites' && ui.compactSurface !== 'files' : !(workbenchMode.value && collapsed.value)
)
const terminalActive = computed(() =>
  isCompact.value ? ui.compactSurface === 'terminal' : !collapsed.value && tab.value === 'terminal'
)
const tailActive = computed(() =>
  isCompact.value ? ui.compactSurface === 'tail' : !collapsed.value && tab.value === 'tail'
)
const tailMounted = computed(() => tailStreams.tabs.length > 0 || (tailStreams.openingCount ?? 0) > 0 || tailActive.value)

// Classic mode auto-opens Transfers when a transfer is queued while collapsed.
// Workbench, Full View, and Compact (< 768px) notify via status bar / floating pill instead.
watch(
  () => transfers.items.size,
  (size, prev) => {
    if (size > prev && collapsed.value && !ui.showActivityRail && ui.toolPlacement !== 'full' && !isCompact.value) {
      openDock('transfers')
    }
  }
)

/** Clicking an already-open dock tab collapses the dock; clicking any tab while collapsed expands to it. */
function onTabClick(target: DockTab): void {
  if (!collapsed.value && tab.value === target) {
    collapsed.value = true
    return
  }
  openDock(target)
}

const COLLAPSED_SIZE = 36
const isRight = computed(() => ui.dockPosition === 'right')

const dockTabs = computed(() => [
  { id: 'transfers' as const, label: 'Transfers', icon: 'i-lucide-arrow-up-down', tooltipId: 'dockTransfers' as const, badge: transfers.activeCount },
  { id: 'activity' as const, label: 'Activity', icon: 'i-lucide-list-checks', tooltipId: 'dockActivity' as const, badge: operations.runningCount },
  { id: 'tail' as const, label: 'Log Tail', icon: 'i-lucide-scroll-text', tooltipId: 'railLogTail' as const, badge: tailStreams.tabs.length },
  { id: 'terminal' as const, label: 'Terminal', icon: 'i-lucide-terminal', tooltipId: 'railTerminal' as const, badge: 0 },
  { id: 'monitor' as const, label: 'Monitor', icon: 'i-lucide-activity', tooltipId: 'railMonitor' as const, badge: 0 },
  { id: 'edits' as const, label: 'Edits', icon: 'i-lucide-file-pen', tooltipId: 'dockEdits' as const, badge: editSessions.activeCount },
  { id: 'tunnels' as const, label: 'Tunnels', icon: 'i-lucide-network', tooltipId: 'railTunnels' as const, badge: tunnels.activeCount }
])

const dockSlideX = ref(0)
watch(tab, (next, prev) => {
  const nextIdx = dockTabs.value.findIndex((t) => t.id === next)
  const prevIdx = dockTabs.value.findIndex((t) => t.id === prev)
  if (nextIdx !== -1 && prevIdx !== -1 && nextIdx !== prevIdx) {
    dockSlideX.value = nextIdx > prevIdx ? 8 : -8
  }
})

// Drag-to-resize: liveHeight / liveWidth track the drag in real time (bound
// directly to the container's inline style) so localStorage only gets written
// once, at drag-end, rather than on every pointermove.
const dragging = ref(false)
const liveHeight = ref(ui.dockHeight)
const liveWidth = ref(ui.dockWidth)
// Store-driven changes (e.g. opening a log tail) resize the dock; drags set liveHeight themselves.
watch(() => ui.dockHeight, (h) => {
  if (!dragging.value) liveHeight.value = h
})
let dragStartY = 0
let dragStartX = 0
let dragStartHeight = 0
let dragStartWidth = 0
let dragRaf: number | null = null
let latestPointerY = 0
let latestPointerX = 0
let activePointerId: number | null = null
let dragContainer = { width: 0, height: 0 }

function measureContainer(): { width: number; height: number } {
  const rect = dockEl.value?.parentElement?.getBoundingClientRect()
  return { width: rect?.width || window.innerWidth, height: rect?.height || window.innerHeight }
}

function onResizeStart(e: PointerEvent): void {
  if (e.button !== 0 || activePointerId !== null) return
  e.preventDefault()
  isMaximized.value = false
  dragging.value = true
  document.documentElement.dataset.resizing = 'true'
  activePointerId = e.pointerId
  dragContainer = measureContainer()
  dragStartY = e.clientY
  dragStartX = e.clientX
  latestPointerY = e.clientY
  latestPointerX = e.clientX
  dragStartHeight = ui.dockHeight
  dragStartWidth = ui.dockWidth
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', onResizeEnd)
  window.addEventListener('pointercancel', onResizeEnd)
}

function onResizeMove(e: PointerEvent): void {
  if (!dragging.value || e.pointerId !== activePointerId) {
    return
  }
  latestPointerY = e.clientY
  latestPointerX = e.clientX
  if (dragRaf !== null) {
    return
  }
  dragRaf = requestAnimationFrame(() => {
    dragRaf = null
    if (!dragging.value) return
    if (isRight.value) {
      // Dragging the left handle further left makes the right dock wider.
      liveWidth.value = clampDockWidth(dragStartWidth + (dragStartX - latestPointerX), dragContainer.width)
    } else {
      // Dragging the handle up makes the bottom dock taller.
      liveHeight.value = clampDockHeight(dragStartHeight + (dragStartY - latestPointerY), dragContainer.height)
    }
  })
}

function detachResizeListeners(): void {
  delete document.documentElement.dataset.resizing
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeEnd)
  window.removeEventListener('pointercancel', onResizeEnd)
}

function onResizeEnd(e: PointerEvent): void {
  if (!dragging.value || e.pointerId !== activePointerId) {
    return
  }
  if (dragRaf !== null) {
    cancelAnimationFrame(dragRaf)
    dragRaf = null
  }
  dragging.value = false
  activePointerId = null
  detachResizeListeners()
  if (isRight.value) {
    liveWidth.value = clampDockWidth(dragStartWidth + (dragStartX - latestPointerX), dragContainer.width)
    ui.setDockWidth(liveWidth.value)
    liveWidth.value = ui.dockWidth
  } else {
    liveHeight.value = clampDockHeight(dragStartHeight + (dragStartY - latestPointerY), dragContainer.height)
    ui.setDockHeight(liveHeight.value)
    liveHeight.value = ui.dockHeight
  }
}

function setHeight(px: number): void {
  isMaximized.value = false
  ui.setDockHeight(px)
  liveHeight.value = ui.dockHeight
}

function setWidth(px: number): void {
  isMaximized.value = false
  ui.setDockWidth(px)
  liveWidth.value = ui.dockWidth
}

function onResizeKey(e: KeyboardEvent): void {
  const container = measureContainer()
  if (isRight.value) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      setWidth(clampDockWidth(ui.dockWidth + (e.key === 'ArrowLeft' ? 16 : -16), container.width))
    }
    return
  }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    e.preventDefault()
    setHeight(clampDockHeight(ui.dockHeight + (e.key === 'ArrowUp' ? 16 : -16), container.height))
  }
}

function resetSize(): void {
  if (isRight.value) {
    setWidth(DEFAULT_DOCK_WIDTH)
  } else {
    setHeight(MIN_DOCK_HEIGHT)
  }
}

function onWindowResize(): void {
  ui.setDockHeight(ui.dockHeight)
  liveHeight.value = ui.dockHeight
  ui.setDockWidth(ui.dockWidth)
  liveWidth.value = ui.dockWidth
  if (isMaximized.value) measureMax()
}

onMounted(() => window.addEventListener('resize', onWindowResize))
onBeforeUnmount(() => {
  window.removeEventListener('resize', onWindowResize)
  detachResizeListeners()
  activePointerId = null
  if (dragRaf !== null) {
    cancelAnimationFrame(dragRaf)
    dragRaf = null
  }
})

// Maximize animates to a measured pixel size (everything the dock and its growing siblings share),
// so it eases like a normal resize instead of snapping to `flex: 1`.
const dockEl = ref<HTMLElement | null>(null)
const maxPx = ref(0)

function measureMax(): void {
  const el = dockEl.value
  const parent = el?.parentElement
  if (!el || !parent) return
  const horizontal = isRight.value
  let available = horizontal ? parent.clientWidth : parent.clientHeight
  for (const child of Array.from(parent.children)) {
    if (child !== el && !(Number.parseFloat(getComputedStyle(child).flexGrow) > 0)) {
      available -= horizontal ? (child as HTMLElement).offsetWidth : (child as HTMLElement).offsetHeight
    }
  }
  maxPx.value = Math.max(0, available)
}

watch(isMaximized, (on) => {
  if (on) measureMax()
}, { flush: 'pre' })

watch(isRight, () => {
  if (isMaximized.value) {
    void nextTick(measureMax)
  }
})

watch(
  () => ui.toolPlacement,
  (next, prev) => {
    if (next === 'full' && !collapsed.value) {
      isMaximized.value = true
    } else if (prev === 'full' && next !== 'full') {
      isMaximized.value = false
    }
  }
)

function onDockKeydown(e: KeyboardEvent): void {
  // Esc restores a maximized dock (or collapses when toolPlacement === 'full'); the terminal keeps Esc for the shell.
  if (e.key !== 'Escape' || e.defaultPrevented || !isMaximized.value) return
  if (e.target instanceof HTMLElement && e.target.closest('input, textarea, .xterm')) return
  if (ui.toolPlacement === 'full') {
    collapseDock()
  } else {
    isMaximized.value = false
  }
}

const dockSizePx = computed(() => {
  if (collapsed.value) return COLLAPSED_SIZE
  if (isMaximized.value) {
    const container = measureContainer()
    return maxPx.value || Math.round((isRight.value ? container.width : container.height) * 0.8)
  }
  return isRight.value ? liveWidth.value : liveHeight.value
})

const dockShellStyle = computed(() => {
  if (isCompact.value) return {}
  return isRight.value ? { width: `${dockSizePx.value}px` } : { height: `${dockSizePx.value}px` }
})

const activeTabMeta = computed(() => dockTabs.value.find((t) => t.id === tab.value) ?? dockTabs.value[0])

function splitTo(placement: 'bottom' | 'right'): void {
  ui.setToolPlacement(placement)
  isMaximized.value = false
}

const compactRightTabs = computed(() => isRight.value && !isMaximized.value && liveWidth.value < 500)

function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function sessionLabel(sessionId: string): string | null {
  const tab = sessions.tabs.find((t) => t.sessionId === sessionId)
  return tab?.label ?? tab?.hostLabel ?? null
}

function openTerminalSearch(): void {
  window.dispatchEvent(new CustomEvent(TERMINAL_SEARCH_EVENT, { detail: { toggle: true } }))
}

const collapsedRailRef = ref<HTMLElement | null>(null)
const dockTablistRef = ref<HTMLElement | null>(null)
const tailTablistRef = ref<HTMLElement | null>(null)
const workbenchTailSlotEl = ref<HTMLElement | null>(null)
const monitorStatusEl = ref<HTMLElement | null>(null)
const monitorActionsEl = ref<HTMLElement | null>(null)

provide(DOCK_HEADER_SLOTS_KEY, {
  active: workbenchMode,
  statusEl: monitorStatusEl,
  actionsEl: monitorActionsEl
})
useScrollFade(dockTablistRef, [compactRightTabs, () => dockTabs.value.length])
useScrollFade(tailTablistRef, () => tailStreams.tabs.length)

const collapsedRailIndicator = useTravelingIndicator({
  containerRef: collapsedRailRef,
  activeSelector: '[role="tab"][aria-selected="true"]',
  watchSource: [tab, collapsed, isRight, workbenchMode, isCompact],
  axis: 'y',
  mode: 'bar',
  inset: 4,
  disabled: () => isCompact.value || workbenchMode.value || !isRight.value || !collapsed.value
})

const dockTabIndicator = useTravelingIndicator({
  containerRef: dockTablistRef,
  activeSelector: '.ferry-dock-tab[aria-selected="true"]',
  watchSource: [
    tab,
    collapsed,
    isRight,
    compactRightTabs,
    isMaximized,
    workbenchMode,
    () => ui.glassUiEnabled,
    () => dockTabs.value.map((panel) => panel.badge).join(',')
  ],
  axis: 'x',
  mode: 'bar',
  inset: 8,
  disabled: () => isCompact.value || workbenchMode.value || (isRight.value && collapsed.value)
})

const tailTabIndicator = useTravelingIndicator({
  containerRef: tailTablistRef,
  activeSelector: '[data-tail-tab-id][data-active="true"]',
  watchSource: [() => tailStreams.activeTailId, () => tailStreams.tabs.length, tailActive, workbenchMode],
  axis: 'x',
  mode: 'bar',
  inset: 8,
  disabled: () => !tailActive.value
})

function onCollapsedRailKeydown(event: KeyboardEvent): void {
  collapsedRailIndicator.onKeydown(event)
  onTablistKeydown(event, false, true)
}

function onDockTablistKeydown(event: KeyboardEvent): void {
  dockTabIndicator.onKeydown(event)
  onTablistKeydown(event)
}

function onTailTablistKeydown(event: KeyboardEvent): void {
  tailTabIndicator.onKeydown(event)
  onTablistKeydown(event, true)
}
// A newly opened tail becomes active before its tab is in the strip, and every tab keeps changing width afterwards
// (status dot, +N badge). One scroll at activation time left the active tab clipped at the strip's edge in a narrow
// right dock, so re-reveal it on tab-count changes and whenever any tab in the strip resizes.
let tabStripObserver: ResizeObserver | null = null
function revealActiveTailTab(): void {
  const id = tailStreams.activeTailId
  if (!id) return
  tailTablistRef.value
    ?.querySelector<HTMLElement>(`[data-tail-tab-id="${CSS.escape(id)}"]`)
    ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
watch(
  [() => tailStreams.activeTailId, tailActive, () => tailStreams.tabs.length, workbenchMode],
  ([activeId, isTailActive]) => {
    tabStripObserver?.disconnect()
    tabStripObserver = null
    if (!activeId || !isTailActive) return
    void nextTick(() => {
      const strip = tailTablistRef.value
      if (!strip) return
      revealActiveTailTab()
      if (typeof ResizeObserver !== 'undefined') {
        tabStripObserver = new ResizeObserver(revealActiveTailTab)
        strip.querySelectorAll('[data-tail-tab-id]').forEach((el) => tabStripObserver?.observe(el))
      }
    })
  },
  { flush: 'post' }
)
onBeforeUnmount(() => tabStripObserver?.disconnect())
</script>

<template>
  <div
    ref="dockEl"
    v-show="dockVisible"
    class="ferry-dock-shell flex overflow-hidden"
    :class="[
      isCompact ? 'min-h-0 flex-1 flex-col border-t-0' : 'shrink-0',
      !isCompact && (isRight ? 'flex-row' : 'flex-col'),
      !isCompact && !workbenchMode && (isRight ? 'border-l border-default' : 'border-t border-default')
    ]"
    :style="dockShellStyle"
    @keydown="onDockKeydown"
  >
    <div
      v-if="!isCompact && !collapsed && !isMaximized"
      role="separator"
      :aria-orientation="isRight ? 'vertical' : 'horizontal'"
      aria-label="Resize dock"
      tabindex="0"
      :aria-valuenow="isRight ? liveWidth : liveHeight"
      :aria-valuemin="isRight ? MIN_DOCK_WIDTH : MIN_DOCK_HEIGHT"
      :data-active="dragging ? 'true' : undefined"
      :class="
        workbenchMode
          ? [
              'ferry-gutter-resizer',
              isRight
                ? (isTablet ? 'h-full w-1.5 cursor-col-resize' : 'h-full w-2 cursor-col-resize')
                : (isTablet ? 'h-1.5 w-full cursor-row-resize' : 'h-2 w-full cursor-row-resize')
            ]
          : [
              'shrink-0 touch-none select-none hover:bg-primary/50 focus-visible:bg-primary/60 focus-visible:outline-none transition-colors',
              isRight ? 'h-full w-1.5 cursor-col-resize' : 'h-1.5 w-full cursor-row-resize',
              dragging ? 'bg-primary' : ''
            ]
      "
      @keydown="onResizeKey"
      @dblclick="resetSize"
      @pointerdown="onResizeStart"
    />

    <div
      v-if="!isCompact && !workbenchMode && isRight && collapsed"
      class="ml-auto flex h-full w-9 shrink-0 flex-col items-center gap-1.5 py-1.5 select-none"
      :class="ui.glassUiEnabled ? 'ferry-glass-chrome' : 'bg-muted'"
    >
      <UTooltip text="Expand dock" :content="{ side: 'left' }">
        <UButton
          icon="i-lucide-panel-right-open"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Expand dock"
          @click="collapsed = false"
        />
      </UTooltip>
      <UTooltip text="Dock to bottom" :content="{ side: 'left' }">
        <UButton
          icon="i-lucide-panel-bottom"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Toggle dock side (bottom / right)"
          @click="ui.toggleDockPosition()"
        />
      </UTooltip>
      <div class="my-0.5 h-px w-5 bg-default" />
      <div
        ref="collapsedRailRef"
        role="tablist"
        aria-orientation="vertical"
        aria-label="Dock panels"
        class="relative flex flex-col items-center gap-1.5"
        @keydown="onCollapsedRailKeydown"
      >
        <FeatureTooltip v-for="(panel, idx) in dockTabs" :key="panel.id" :tooltip-id="panel.tooltipId" side="left">
          <UChip :text="panel.badge" :show="panel.badge > 0" size="lg" color="primary">
            <UButton
              :icon="panel.icon"
              color="neutral"
              variant="ghost"
              size="xs"
              role="tab"
              :aria-selected="!collapsed && tab === panel.id"
              :aria-label="panel.label"
              :tabindex="(!collapsed && tab === panel.id) || (collapsed && idx === 0) ? 0 : -1"
              square
              class="relative"
              @click="onTabClick(panel.id)"
            >
              <ProBadge v-if="(panel.id === 'tunnels' || panel.id === 'monitor') && panel.badge === 0" class="absolute -top-1 -right-1" />
            </UButton>
          </UChip>
        </FeatureTooltip>
        <span
          aria-hidden="true"
          data-dock-rail-indicator
          class="pointer-events-none absolute right-0 top-0 w-0.5 rounded-full bg-primary"
          :style="collapsedRailIndicator.indicatorStyle.value"
        />
      </div>
      <div v-if="companion.showInDock" class="mt-auto pt-1">
        <CompanionTrigger placement="dock-right-rail" :show-notice="sessions.status === 'connected'" />
      </div>
    </div>

    <div
      v-show="isCompact || !(isRight && collapsed)"
      class="@container flex min-h-0 min-w-0 flex-1 flex-col"
      :class="!isCompact && workbenchMode ? 'ferry-panel' : ''"
    >
      <div
        v-if="!isCompact && workbenchMode"
        role="toolbar"
        :aria-label="`${activeTabMeta.label} controls`"
        class="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[var(--ferry-panel-border)] bg-transparent px-3 select-none"
      >
        <div class="flex min-w-0 flex-1 items-center gap-2">
          <div class="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-highlighted">
            <UIcon :name="activeTabMeta.icon" class="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span class="truncate">{{ activeTabMeta.label }}</span>
          </div>
          <span
            v-if="sessions.activeTab.hostLabel && (tab === 'terminal' || tab === 'tunnels' || (tab === 'tail' && tailStreams.tabs.length === 0))"
            class="hidden truncate font-mono text-2xs font-normal text-muted @[480px]:inline"
          >
            {{ sessions.activeTab.hostLabel }}
          </span>
          <div
            v-if="tab === 'monitor'"
            ref="monitorStatusEl"
            class="flex min-w-0 items-center gap-2"
          />
          <template v-if="tab === 'tail' && tailStreams.tabs.length > 0">
            <span
              role="separator"
              aria-orientation="vertical"
              class="h-3.5 w-px shrink-0 bg-[var(--ferry-panel-border)]"
              aria-hidden="true"
            />
            <div ref="workbenchTailSlotEl" class="flex min-w-0 flex-1 items-center gap-2" />
          </template>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <div
            v-if="tab === 'monitor'"
            ref="monitorActionsEl"
            role="group"
            aria-label="Monitor actions"
            class="flex shrink-0 items-center gap-1"
          />
          <div role="group" aria-label="Panel layout" class="flex shrink-0 items-center gap-0.5">
            <TerminalHighlighterMenu v-if="tab === 'terminal'" />
            <UTooltip v-if="tab === 'terminal'" text="Find in terminal (Ctrl+Shift+F)">
              <UButton
                class="ferry-pressable min-h-6 min-w-6"
                icon="i-lucide-search"
                color="neutral"
                variant="ghost"
                size="xs"
                aria-label="Search terminal"
                @click="openTerminalSearch"
              />
            </UTooltip>
            <UTooltip text="Split Bottom">
              <UButton
                class="ferry-pressable min-h-6 min-w-6"
                icon="i-lucide-panel-bottom"
                :color="!isMaximized && ui.dockPosition === 'bottom' ? 'primary' : 'neutral'"
                :variant="!isMaximized && ui.dockPosition === 'bottom' ? 'soft' : 'ghost'"
                size="xs"
                aria-label="Split Bottom"
                @click="splitTo('bottom')"
              />
            </UTooltip>
            <UTooltip text="Split Right">
              <UButton
                class="ferry-pressable min-h-6 min-w-6"
                icon="i-lucide-panel-right"
                :color="!isMaximized && ui.dockPosition === 'right' ? 'primary' : 'neutral'"
                :variant="!isMaximized && ui.dockPosition === 'right' ? 'soft' : 'ghost'"
                size="xs"
                aria-label="Split Right"
                @click="splitTo('right')"
              />
            </UTooltip>
            <UTooltip :text="isMaximized ? 'Restore split (Esc)' : 'Full View'">
              <UButton
                class="ferry-pressable min-h-6 min-w-6"
                :icon="isMaximized ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
                :color="isMaximized ? 'primary' : 'neutral'"
                :variant="isMaximized ? 'soft' : 'ghost'"
                size="xs"
                :aria-label="isMaximized ? 'Restore split' : 'Full View'"
                :aria-pressed="isMaximized"
                @click="toggleMaximize"
              />
            </UTooltip>
            <span
              role="separator"
              aria-orientation="vertical"
              class="mx-1 h-3.5 w-px shrink-0 bg-[var(--ferry-panel-border)]"
              aria-hidden="true"
            />
            <UTooltip text="Hide panel (Ctrl+`)">
              <UButton
                class="ferry-pressable min-h-6 min-w-6"
                :icon="ui.dockPosition === 'right' ? 'i-lucide-panel-right-close' : 'i-lucide-panel-bottom-close'"
                color="neutral"
                variant="ghost"
                size="xs"
                aria-label="Hide panel"
                @click="collapseDock"
              />
            </UTooltip>
          </div>
        </div>
      </div>

      <div
        v-else-if="!isCompact"
        class="flex min-h-9 items-center justify-between gap-1 px-2 py-1 select-none"
        :class="ui.glassUiEnabled ? 'ferry-glass-chrome' : 'bg-muted'"
        @dblclick.self="collapsed = !collapsed"
      >
        <div
          ref="dockTablistRef"
          class="ferry-scroll-fade-x scrollbar-none relative flex min-w-0 flex-1 touch-pan-x items-center overflow-x-auto"
          :class="compactRightTabs ? 'gap-0.5' : 'gap-1'"
          role="tablist"
          aria-label="Dock panels"
          @keydown="onDockTablistKeydown"
          @wheel="onTabStripWheel"
        >
          <FeatureTooltip v-for="(panel, idx) in dockTabs" :key="panel.id" :tooltip-id="panel.tooltipId">
            <button
              type="button"
              class="ferry-dock-tab inline-flex min-h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md text-xs transition-colors focus-visible:outline-2 focus-visible:outline-primary"
              :class="[
                !compactRightTabs
                  ? 'px-2.5 py-1'
                  : !collapsed && tab === panel.id
                    ? 'px-2 py-1'
                    : 'min-w-7 justify-center px-1.5 py-1',
                !collapsed && tab === panel.id ? 'font-medium text-highlighted' : 'text-muted hover:bg-elevated/60 hover:text-default'
              ]"
              role="tab"
              :aria-selected="!collapsed && tab === panel.id"
              :aria-label="panel.label"
              :tabindex="(!collapsed && tab === panel.id) || (collapsed && idx === 0) ? 0 : -1"
              @click="onTabClick(panel.id)"
            >
              <UIcon
                :name="panel.icon"
                class="size-3.5 shrink-0"
                :class="!collapsed && tab === panel.id ? 'text-primary' : 'text-muted'"
              />
              <span v-if="!compactRightTabs || (!collapsed && tab === panel.id)">{{ panel.label }}</span>
              <ProBadge v-if="panel.id === 'tunnels' || panel.id === 'monitor'" />
              <span
                v-if="panel.badge > 0"
                class="rounded-full bg-primary/15 px-1.5 py-0.5 font-mono text-3xs font-semibold tabular-nums text-primary"
              >
                {{ panel.badge }}
              </span>
            </button>
          </FeatureTooltip>
          <span
            aria-hidden="true"
            data-dock-tab-indicator
            class="pointer-events-none absolute bottom-0 left-0 z-10 h-0.5 rounded-full bg-primary"
            :style="dockTabIndicator.indicatorStyle.value"
          />
        </div>
        <span class="mx-0.5 h-3.5 w-px shrink-0 border-l border-muted/70" aria-hidden="true" />
        <div class="flex shrink-0 items-center gap-0.5">
          <template v-if="!collapsed && tab === 'terminal'">
            <span
              v-if="sessions.activeTab.hostLabel"
              class="mr-1 hidden max-w-44 truncate font-mono text-2xs text-muted @[560px]:inline"
              :title="sessions.activeTab.hostLabel"
            >
              {{ sessions.activeTab.hostLabel }}
            </span>
            <TerminalHighlighterMenu />
            <UTooltip text="Find in terminal (Ctrl+Shift+F)">
              <UButton
                class="ferry-pressable"
                icon="i-lucide-search"
                color="neutral"
                variant="ghost"
                size="xs"
                aria-label="Search terminal"
                @click="openTerminalSearch"
              />
            </UTooltip>
          </template>
          <kbd
            v-if="collapsed && !isRight"
            class="mr-1.5 hidden rounded bg-default/70 px-1.5 py-0.5 font-mono text-3xs text-muted @[460px]:inline-block"
          >
            Ctrl+`
          </kbd>
          <CompanionTrigger
            v-if="companion.showInDock"
            :placement="isRight ? 'dock-right-header' : 'dock-bottom'"
            :show-notice="sessions.status === 'connected' && !(isRight && collapsed)"
          />
          <UTooltip :text="isRight ? 'Dock to bottom' : 'Dock to right'">
            <UButton
              class="ferry-pressable"
              :icon="isRight ? 'i-lucide-panel-bottom' : 'i-lucide-panel-right'"
              color="neutral"
              variant="ghost"
              size="xs"
              aria-label="Toggle dock side (bottom / right)"
              @click="ui.toggleDockPosition()"
            />
          </UTooltip>
          <UTooltip :text="isMaximized ? 'Restore dock size (Esc)' : 'Maximize dock'">
            <UButton
              class="ferry-pressable"
              :icon="isMaximized ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
              :color="isMaximized ? 'primary' : 'neutral'"
              :variant="isMaximized ? 'soft' : 'ghost'"
              size="xs"
              :aria-label="isMaximized ? 'Restore dock size' : 'Maximize dock'"
              :aria-pressed="isMaximized"
              @click="toggleMaximize"
            />
          </UTooltip>
          <UTooltip :text="collapsed ? 'Expand dock' : 'Collapse dock'">
            <UButton
              class="ferry-pressable"
              :icon="`i-lucide-panel-${isRight ? 'right' : 'bottom'}-${collapsed ? 'open' : 'close'}`"
              color="neutral"
              variant="ghost"
              size="xs"
              :aria-label="collapsed ? 'Expand dock' : 'Collapse dock'"
              @click="collapsed = !collapsed"
            />
          </UTooltip>
        </div>
      </div>
    <!-- Terminal & Log Tail use v-show; removing the other flex pane immediately avoids
         briefly splitting the available height while xterm is being fitted, and keeps
         open tail viewers (scroll, filters, search) alive across collapse/tab switches. -->
    <Transition name="dock-fade" :css="tab !== 'terminal' && tab !== 'tail'">
      <div
        v-if="!collapsed && tab !== 'terminal' && tab !== 'tail'"
        class="flex min-h-0 flex-1 flex-col"
        :class="[
          !workbenchMode ? 'border-t border-muted' : '',
          !workbenchMode && ui.glassUiEnabled ? 'ferry-glass-well' : ''
        ]"
        :style="{ '--ferry-dock-slide-x': `${dockSlideX}px` }"
      >
        <Transition name="dock-panel" mode="out-in">
          <TransferQueue v-if="tab === 'transfers'" />
          <ActivityPanel v-else-if="tab === 'activity'" />
          <MonitorPanel v-else-if="tab === 'monitor'" />
          <OpenEditsPanel v-else-if="tab === 'edits'" />
          <TunnelsPanel v-else-if="tab === 'tunnels'" />
        </Transition>
      </div>
    </Transition>
    <div
      v-if="tailMounted"
      v-show="tailActive"
      class="flex min-h-0 flex-1 flex-col"
      :class="[
        !workbenchMode ? 'border-t border-muted' : '',
        !workbenchMode && ui.glassUiEnabled ? 'ferry-glass-well' : ''
      ]"
    >
      <!-- Tail Tabs Header Bar -->
      <Teleport :to="workbenchTailSlotEl" :disabled="!workbenchMode || !tailActive || !workbenchTailSlotEl">
        <div
          v-if="tailStreams.tabs.length > 0"
          class="flex items-center justify-between gap-2"
          :class="
            workbenchMode
              ? 'min-w-0 flex-1 flex-nowrap'
              : 'flex-wrap gap-y-1 border-b border-muted bg-muted/30 px-2 py-1'
          "
        >
          <div ref="tailTablistRef" class="ferry-scroll-fade-x scrollbar-none relative flex min-w-[120px] flex-1 touch-pan-x flex-nowrap items-center gap-1 overflow-x-auto" role="tablist" aria-label="Open log tails" @keydown="onTailTablistKeydown" @wheel="onTabStripWheel">
          <div
            v-for="openTail in tailStreams.tabs"
            :key="openTail.tailId"
            :data-tail-tab-id="openTail.tailId"
            :data-active="tailStreams.activeTailId === openTail.tailId ? 'true' : 'false'"
            class="group flex shrink-0 items-center rounded-md border transition-[background-color,border-color,color,box-shadow]"
            :class="
              tailStreams.activeTailId === openTail.tailId
                ? 'bg-default border-default text-default font-medium shadow-xs ring-1 ring-primary/20'
                : 'border-transparent text-muted hover:bg-muted/60 hover:text-default'
            "
            @mousedown.middle.prevent
            @auxclick.middle.prevent="tailStreams.close(openTail.tailId)"
          >
            <button
              type="button"
              role="tab"
              :aria-selected="tailStreams.activeTailId === openTail.tailId"
              :tabindex="tailStreams.activeTailId === openTail.tailId ? 0 : -1"
              class="flex min-w-0 cursor-pointer items-center gap-1.5 py-1 pl-2.5 pr-1 text-xs focus-visible:outline-2 focus-visible:outline-primary rounded-l-md"
              @click="tailStreams.activeTailId = openTail.tailId"
              @keydown.enter="tailStreams.activeTailId = openTail.tailId"
              @keydown.space.prevent="tailStreams.activeTailId = openTail.tailId"
            >
              <!-- Live status indicator dot -->
              <UIcon
                v-if="tailStreams.statusMap?.[openTail.tailId] === 'connecting'"
                name="i-lucide-loader-2"
                class="size-3 shrink-0 animate-spin text-primary"
              />
              <span
                v-else-if="!tailStreams.endedMap[openTail.tailId] && !tailStreams.errorMap[openTail.tailId]"
                class="inline-flex size-2 shrink-0 rounded-full bg-success"
                aria-hidden="true"
              />
              <span
                v-else-if="tailStreams.errorMap[openTail.tailId]"
                class="size-2 rounded-full bg-error shrink-0"
              />
              <span
                v-else
                class="size-2 rounded-full bg-warning shrink-0"
              />

              <UIcon name="i-lucide-file-text" class="size-3.5 shrink-0 opacity-70 group-hover:opacity-100" />

              <UTooltip :text="`${openTail.remotePath} (${(tailStreams.linesMap[openTail.tailId]?.length || 0).toLocaleString()} lines)`">
                <span class="max-w-[150px] truncate select-none">
                  {{ basename(openTail.remotePath) }}
                </span>
              </UTooltip>

              <span
                v-if="sessions.tabs.length > 1 && sessionLabel(openTail.sessionId)"
                class="hidden @[480px]:inline-block max-w-[90px] truncate rounded bg-muted px-1 py-0.2 text-3xs font-mono text-muted"
              >
                {{ sessionLabel(openTail.sessionId) }}
              </span>

              <!-- Unread badge if inactive tab has incoming lines -->
              <span
                v-if="tailStreams.unreadMap[openTail.tailId] && tailStreams.activeTailId !== openTail.tailId"
                class="rounded-full bg-primary/20 px-1 py-0.2 text-2xs font-mono font-semibold text-primary"
              >
                +{{ tailStreams.unreadMap[openTail.tailId] }}
              </span>
            </button>

            <UTooltip text="Close tab (Middle-click)">
              <button
                type="button"
                :aria-label="`Close ${basename(openTail.remotePath)}`"
                class="mr-1 rounded p-0.5 text-muted opacity-60 hover:opacity-100 hover:bg-muted transition-opacity cursor-pointer"
                @click="tailStreams.close(openTail.tailId)"
              >
                <UIcon name="i-lucide-x" class="size-3" />
              </button>
            </UTooltip>
          </div>
          <span
            aria-hidden="true"
            data-tail-tab-indicator
            class="pointer-events-none absolute bottom-0 left-0 z-10 h-0.5 rounded-full bg-primary"
            :style="tailTabIndicator.indicatorStyle.value"
          />
        </div>

        <div class="flex shrink-0 items-center gap-1">
          <!-- Status and actions of the visible tail, published by LogTailViewer. -->
          <LogTailControls />

          <template v-if="tailStreams.tabs.length > 1">
            <UTooltip text="Close other tabs">
              <UButton
                aria-label="Close other tabs"
                icon="i-lucide-list-x"
                color="neutral"
                variant="ghost"
                size="xs"
                @click="tailStreams.activeTailId && tailStreams.closeOthers(tailStreams.activeTailId)"
              />
            </UTooltip>
            <UTooltip text="Close all tail tabs">
              <UButton
                aria-label="Close all tail tabs"
                icon="i-lucide-x-circle"
                color="neutral"
                variant="ghost"
                size="xs"
                @click="tailStreams.closeAll()"
              />
            </UTooltip>
          </template>
        </div>
      </div>
      </Teleport>

      <div class="min-h-0 flex-1">
        <!-- All viewers stay mounted so scroll, filters and search survive switching tail tabs. -->
        <LogTailViewer
          v-for="openTail in tailStreams.tabs"
          v-show="tailStreams.activeTailId === openTail.tailId"
          :key="openTail.tailId"
          :tail-id="openTail.tailId"
          :active="tailActive && tailStreams.activeTailId === openTail.tailId"
        />
        <div
          v-if="(tailStreams.openingCount ?? 0) > 0 && tailStreams.tabs.length === 0"
          role="status"
          aria-live="polite"
          class="flex h-full flex-col items-center justify-center gap-2 px-3 py-6 text-center select-none"
        >
          <div class="rounded-full bg-primary/10 p-3 ring-1 ring-primary/20">
            <UIcon name="i-lucide-loader-2" class="size-6 animate-spin text-primary" />
          </div>
          <p class="text-xs font-semibold text-default">Starting log stream…</p>
          <p class="text-2xs text-muted max-w-sm">
            Connecting to the remote host and opening the tail stream.
          </p>
        </div>
        <div v-else-if="!tailStreams.activeTailId" class="flex h-full flex-col items-center justify-center gap-2 px-3 py-6 text-center select-none">
          <div class="rounded-full bg-muted/60 p-3 ring-1 ring-default/20">
            <UIcon name="i-lucide-scroll-text" class="size-6 text-muted" />
          </div>
          <p class="text-xs font-semibold text-default">No active log streams</p>
          <p class="text-2xs text-muted max-w-sm">
            Right-click any log or text file in the Remote file pane and select <span class="font-medium text-default">"Tail this file live"</span> to stream real-time output.
          </p>
        </div>
      </div>
    </div>
    <div
      v-show="terminalActive"
      class="flex min-h-0 flex-1 flex-col"
      :class="!workbenchMode && !isCompact ? 'border-t border-muted' : ''"
    >
      <TerminalView v-if="terminalEverShown" :active="terminalActive" />
    </div>
    </div>
  </div>
</template>
