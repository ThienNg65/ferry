<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useUiStore } from '../../stores/ui.store'
import { useSessionsStore } from '../../stores/sessions.store'
import { useTailStreamsStore } from '../../stores/tailStreams.store'
import { useTunnelsStore } from '../../stores/tunnels.store'
import { useDockState, type DockTab } from '../../composables/useDockState'
import { useHistoryDialog } from '../../composables/useHistoryDialog'
import { useSettingsDialog } from '../../composables/useSettingsDialog'
import { useTravelingIndicator } from '../../composables/useTravelingIndicator'
import { useAnimatedNumber } from '../../composables/useAnimatedNumber'
import CompanionTrigger from '../companion/CompanionTrigger.vue'
import FeatureTooltip from './FeatureTooltip.vue'
import ProBadge from './ProBadge.vue'

const ui = useUiStore()
const sessions = useSessionsStore()
const tailStreams = useTailStreamsStore()
const tunnels = useTunnelsStore()
const dock = useDockState()
const historyDialog = useHistoryDialog()
const settingsDialog = useSettingsDialog()

const isConnected = computed(() => sessions.status === 'connected')
const animatedTailCount = useAnimatedNumber(() => tailStreams.tabs.length)
const animatedTunnelCount = useAnimatedNumber(() => tunnels.activeCount)

const sitesActive = computed(() =>
  ui.sitesSidebarEnabled ? (isConnected.value ? ui.sitesSidebarOpen : true) : !isConnected.value
)

const filesActive = computed(() => isConnected.value && !dock.isMaximized.value)

const toolsGroupRef = ref<HTMLElement | null>(null)
const toolIndicator = useTravelingIndicator({
  containerRef: toolsGroupRef,
  activeSelector: 'button[aria-pressed="true"]',
  watchSource: [isConnected, () => dock.collapsed.value, () => dock.tab.value],
  axis: 'y',
  mode: 'bar',
  inset: 6
})

function isToolActive(tool: DockTab): boolean {
  return isConnected.value && !dock.collapsed.value && dock.tab.value === tool
}

function onClickSites(): void {
  if (!ui.sitesSidebarEnabled) {
    const disconnectedTab = sessions.tabs.find((t) => t.status !== 'connected' && !t.connecting)
    if (disconnectedTab) {
      sessions.setActiveTab(disconnectedTab.tabId)
    } else {
      sessions.openNewTab()
    }
    return
  }
  if (isConnected.value) {
    ui.toggleSitesSidebar()
    return
  }
  const target =
    document.querySelector<HTMLElement>('[aria-label="Search saved sites"]') ??
    document.querySelector<HTMLElement>('[data-site-row]') ??
    document.querySelector<HTMLElement>('[aria-label="Add site"]')
  target?.focus()
}

function onClickFiles(): void {
  if (!isConnected.value) return
  if (dock.isMaximized.value) {
    dock.collapseDock()
  }
  const pane = ui.activePane === 'local' && ui.showLocalPane ? 'local' : 'remote'
  void nextTick(() => {
    document.querySelector<HTMLElement>(`[data-pane="${pane}"]`)?.focus()
  })
}

function onClickTool(tool: DockTab): void {
  if (!isConnected.value) return
  if (!dock.collapsed.value && dock.tab.value === tool) {
    dock.collapseDock()
  } else {
    dock.openDock(tool)
  }
}

function onRailKeydown(event: KeyboardEvent): void {
  toolIndicator.onKeydown(event)
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const nav = event.currentTarget as HTMLElement | null
  if (!nav) return
  const buttons = Array.from(nav.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
  if (buttons.length === 0) return
  const idx = buttons.indexOf(document.activeElement as HTMLButtonElement)
  if (idx === -1) return
  event.preventDefault()
  const next = event.key === 'ArrowDown' ? (idx + 1) % buttons.length : (idx - 1 + buttons.length) % buttons.length
  buttons[next].focus()
}
</script>

<template>
  <nav
    aria-label="Workspace navigation"
    class="flex w-11 shrink-0 flex-col items-center justify-between bg-transparent py-1"
    @keydown="onRailKeydown"
  >
    <div class="flex flex-col items-center gap-1.5">
      <FeatureTooltip tooltip-id="railSites" side="right">
        <button
          type="button"
          aria-label="Sites"
          :aria-pressed="sitesActive"
          class="ferry-pressable relative flex size-9 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-primary"
          :class="sitesActive ? 'text-primary bg-primary/10' : 'text-muted hover:bg-elevated/70 hover:text-highlighted'"
          @click="onClickSites"
        >
          <span v-if="sitesActive" class="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-r bg-primary" aria-hidden="true" />
          <UIcon name="i-lucide-server" class="size-4.5" aria-hidden="true" />
        </button>
      </FeatureTooltip>

      <FeatureTooltip tooltip-id="railFiles" side="right">
        <button
          type="button"
          aria-label="Files"
          :disabled="!isConnected"
          :aria-pressed="filesActive"
          class="ferry-pressable relative flex size-9 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
          :class="filesActive ? 'text-primary bg-primary/10' : 'text-muted hover:bg-elevated/70 hover:text-highlighted'"
          @click="onClickFiles"
        >
          <span v-if="filesActive" class="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-r bg-primary" aria-hidden="true" />
          <UIcon name="i-lucide-folder-open" class="size-4.5" aria-hidden="true" />
        </button>
      </FeatureTooltip>

      <div ref="toolsGroupRef" class="relative flex flex-col items-center gap-1.5">
        <FeatureTooltip tooltip-id="railTerminal" side="right">
          <button
            type="button"
            aria-label="Terminal"
            :disabled="!isConnected"
            :aria-pressed="isToolActive('terminal')"
            class="ferry-pressable relative flex size-9 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
            :class="isToolActive('terminal') ? 'text-primary bg-primary/10' : 'text-muted hover:bg-elevated/70 hover:text-highlighted'"
            @click="onClickTool('terminal')"
          >
            <UIcon name="i-lucide-terminal" class="size-4.5" aria-hidden="true" />
          </button>
        </FeatureTooltip>

        <FeatureTooltip tooltip-id="railLogTail" side="right">
          <button
            type="button"
            aria-label="Log Tail"
            :disabled="!isConnected"
            :aria-pressed="isToolActive('tail')"
            class="ferry-pressable relative flex size-9 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
            :class="isToolActive('tail') ? 'text-primary bg-primary/10' : 'text-muted hover:bg-elevated/70 hover:text-highlighted'"
            @click="onClickTool('tail')"
          >
            <UIcon name="i-lucide-scroll-text" class="size-4.5" aria-hidden="true" />
            <span
              v-if="tailStreams.tabs.length > 0"
              class="absolute -top-0.5 -right-0.5 flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold tabular-nums text-inverted"
            >
              {{ Math.round(animatedTailCount) }}
            </span>
          </button>
        </FeatureTooltip>

        <FeatureTooltip tooltip-id="railMonitor" side="right">
          <button
            type="button"
            aria-label="Monitor"
            :disabled="!isConnected"
            :aria-pressed="isToolActive('monitor')"
            class="ferry-pressable relative flex size-9 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
            :class="isToolActive('monitor') ? 'text-primary bg-primary/10' : 'text-muted hover:bg-elevated/70 hover:text-highlighted'"
            @click="onClickTool('monitor')"
          >
            <UIcon name="i-lucide-activity" class="size-4.5" aria-hidden="true" />
            <ProBadge class="absolute -top-0.5 -right-0.5" />
          </button>
        </FeatureTooltip>

        <FeatureTooltip tooltip-id="railTunnels" side="right">
          <button
            type="button"
            aria-label="Tunnels"
            :disabled="!isConnected"
            :aria-pressed="isToolActive('tunnels')"
            class="ferry-pressable relative flex size-9 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
            :class="isToolActive('tunnels') ? 'text-primary bg-primary/10' : 'text-muted hover:bg-elevated/70 hover:text-highlighted'"
            @click="onClickTool('tunnels')"
          >
            <UIcon name="i-lucide-network" class="size-4.5" aria-hidden="true" />
            <ProBadge v-if="tunnels.activeCount === 0" class="absolute -top-0.5 -right-0.5" />
            <span
              v-if="tunnels.activeCount > 0"
              class="absolute -top-0.5 -right-0.5 flex min-w-4 items-center justify-center rounded-full bg-success px-1 text-3xs font-semibold tabular-nums text-inverted"
            >
              {{ Math.round(animatedTunnelCount) }}
            </span>
          </button>
        </FeatureTooltip>

        <span
          aria-hidden="true"
          data-rail-tool-indicator
          class="pointer-events-none absolute top-0 left-0 z-10 w-0.5 rounded-r bg-primary"
          :style="toolIndicator.indicatorStyle.value"
        />
      </div>
    </div>

    <div class="flex flex-col items-center gap-1.5">
      <CompanionTrigger placement="rail" :show-notice="true" />

      <FeatureTooltip tooltip-id="railHistory" side="right">
        <button
          type="button"
          aria-label="History"
          class="ferry-pressable flex size-9 cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:bg-elevated/70 hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
          @click="historyDialog.open()"
        >
          <UIcon name="i-lucide-history" class="size-4.5" aria-hidden="true" />
        </button>
      </FeatureTooltip>

      <FeatureTooltip tooltip-id="railSettings" side="right">
        <button
          type="button"
          aria-label="Settings"
          class="ferry-pressable flex size-9 cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:bg-elevated/70 hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
          @click="settingsDialog.open()"
        >
          <UIcon name="i-lucide-settings" class="size-4.5" aria-hidden="true" />
        </button>
      </FeatureTooltip>
    </div>
  </nav>
</template>
