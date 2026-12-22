<script setup lang="ts">
import { computed, ref } from 'vue'
import { useUiStore, type CompactSurface } from '../../stores/ui.store'
import { useSessionsStore } from '../../stores/sessions.store'
import { useTransferQueueStore } from '../../stores/transferQueue.store'
import { useIpcActivityStore } from '../../stores/ipcActivity.store'
import { useTailStreamsStore } from '../../stores/tailStreams.store'
import { useTunnelsStore } from '../../stores/tunnels.store'
import { useOperationsStore } from '../../stores/operations.store'
import { useEditSessionsStore } from '../../stores/editSessions.store'
import { useCompanionStore } from '../../stores/companion.store'
import { useDockState, type DockTab } from '../../composables/useDockState'
import { useHistoryDialog } from '../../composables/useHistoryDialog'
import { useSettingsDialog } from '../../composables/useSettingsDialog'
import { useUpgradeDialog } from '../../composables/useUpgradeDialog'
import { useHolidayPromo } from '../../composables/useHolidayPromo'
import { useLicenseStore } from '../../stores/license.store'
import { useLayoutPickerDialog } from '../../composables/useLayoutPickerDialog'
import { useTravelingIndicator } from '../../composables/useTravelingIndicator'
import { formatBytes, formatSpeed } from '../../utils/format'
import ProBadge from './ProBadge.vue'

const ui = useUiStore()
const sessions = useSessionsStore()
const transfers = useTransferQueueStore()
const ipcActivity = useIpcActivityStore()
const tailStreams = useTailStreamsStore()
const tunnels = useTunnelsStore()
const operations = useOperationsStore()
const editSessions = useEditSessionsStore()
const companion = useCompanionStore()
const dock = useDockState()
const historyDialog = useHistoryDialog()
const settingsDialog = useSettingsDialog()
const upgradeDialog = useUpgradeDialog()
const holidayPromo = useHolidayPromo()
const license = useLicenseStore()
const layoutPicker = useLayoutPickerDialog()

const moreOpen = ref(false)
const workspaceAvailable = computed(() => sessions.workspaceAvailable)

const navRef = ref<HTMLElement | null>(null)
const navIndicator = useTravelingIndicator({
  containerRef: navRef,
  activeSelector: 'button[aria-current="page"]',
  watchSource: () => ui.compactSurface,
  axis: 'x',
  mode: 'bar',
  inset: 12
})

const totalSpeedBytesPerSec = computed(() => {
  let total = 0
  for (const item of transfers.items.values()) {
    if (item.state === 'started' || item.state === 'progress') total += item.bytesPerSec
  }
  return total
})

function selectSurface(surface: CompactSurface, dockTarget?: DockTab): void {
  moreOpen.value = false
  if (dockTarget) {
    ui.setCompactSurface(surface)
    dock.openDock(dockTarget)
  } else {
    dock.collapseDock()
    ui.setCompactSurface(surface)
  }
}

function openTransfersPill(): void {
  selectSurface('transfers', 'transfers')
}

function openUtility(action: () => void): void {
  moreOpen.value = false
  action()
}
</script>

<template>
  <div class="relative flex shrink-0 flex-col">
    <!-- Live Transfers bar in normal flex flow above <nav> (edge-to-edge Tier 1 chrome, >= 44px touch target) -->
    <div
      v-if="ipcActivity.stagingDropBytes !== null"
      role="status"
      data-compact-staging
      class="flex min-h-11 w-full items-center gap-2 border-t px-3 text-xs font-medium text-highlighted"
      :class="
        ui.glassUiEnabled
          ? 'ferry-glass-chrome border-[var(--ferry-glass-chrome-border)]'
          : 'border-muted bg-muted'
      "
    >
      <UIcon name="i-lucide-loader-2" class="size-3.5 shrink-0 animate-spin text-primary" aria-hidden="true" />
      <span class="truncate">Preparing dropped files… ({{ formatBytes(ipcActivity.stagingDropBytes) }})</span>
    </div>
    <button
      v-if="transfers.activeCount > 0 && ui.compactSurface !== 'transfers'"
      type="button"
      data-compact-transfers-pill
      :aria-label="`View ${transfers.activeCount} active ${transfers.activeCount === 1 ? 'transfer' : 'transfers'}`"
      class="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 border-t px-3 text-xs font-medium text-highlighted transition-colors hover:bg-elevated/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      :class="
        ui.glassUiEnabled
          ? 'ferry-glass-chrome border-[var(--ferry-glass-chrome-border)]'
          : 'border-muted bg-muted'
      "
      @click="openTransfersPill"
    >
      <span class="flex min-w-0 items-center gap-2">
        <UIcon name="i-lucide-arrow-up-down" class="size-3.5 shrink-0 text-primary" aria-hidden="true" />
        <span class="truncate font-mono tabular-nums">
          {{ transfers.activeCount }} active<template v-if="totalSpeedBytesPerSec > 0"> · {{ formatSpeed(totalSpeedBytesPerSec) }}</template>
        </span>
      </span>
      <UIcon name="i-lucide-chevron-right" class="size-4 shrink-0 text-muted" aria-hidden="true" />
    </button>

    <nav
      ref="navRef"
      aria-label="Mobile navigation"
      class="relative flex min-h-14 items-center justify-around gap-2 border-t px-1 pb-[env(safe-area-inset-bottom)] select-none"
      :class="
        ui.glassUiEnabled
          ? 'ferry-glass-chrome border-[var(--ferry-glass-chrome-border)]'
          : 'border-muted bg-muted'
      "
    >
      <span
        aria-hidden="true"
        data-mobile-nav-indicator
        class="pointer-events-none absolute top-0 left-0 h-0.5 rounded-b-full bg-primary"
        :style="navIndicator.indicatorStyle.value"
      />

      <button
        type="button"
        aria-label="Sites"
        :aria-current="ui.compactSurface === 'sites' ? 'page' : undefined"
        class="flex min-h-11 min-w-11 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md text-2xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary"
        :class="ui.compactSurface === 'sites' ? 'text-primary' : 'text-muted hover:text-highlighted'"
        @click="selectSurface('sites')"
      >
        <UIcon name="i-lucide-server" class="size-4.5" aria-hidden="true" />
        <span>Sites</span>
      </button>

      <button
        type="button"
        aria-label="Files"
        :disabled="!workspaceAvailable"
        :aria-current="ui.compactSurface === 'files' ? 'page' : undefined"
        class="flex min-h-11 min-w-11 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md text-2xs font-medium transition-colors active:opacity-80 focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
        :class="ui.compactSurface === 'files' ? 'text-primary' : 'text-muted hover:text-highlighted'"
        @click="selectSurface('files')"
      >
        <UIcon name="i-lucide-folder-open" class="size-4.5" aria-hidden="true" />
        <span>Files</span>
      </button>

      <button
        type="button"
        aria-label="Terminal"
        :disabled="!workspaceAvailable"
        :aria-current="ui.compactSurface === 'terminal' ? 'page' : undefined"
        class="flex min-h-11 min-w-11 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md text-2xs font-medium transition-colors active:opacity-80 focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
        :class="ui.compactSurface === 'terminal' ? 'text-primary' : 'text-muted hover:text-highlighted'"
        @click="selectSurface('terminal', 'terminal')"
      >
        <UIcon name="i-lucide-terminal" class="size-4.5" aria-hidden="true" />
        <span>Terminal</span>
      </button>

      <button
        type="button"
        aria-label="Logs"
        :disabled="!workspaceAvailable"
        :aria-current="ui.compactSurface === 'tail' ? 'page' : undefined"
        class="relative flex min-h-11 min-w-11 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md text-2xs font-medium transition-colors active:opacity-80 focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
        :class="ui.compactSurface === 'tail' ? 'text-primary' : 'text-muted hover:text-highlighted'"
        @click="selectSurface('tail', 'tail')"
      >
        <UIcon name="i-lucide-scroll-text" class="size-4.5" aria-hidden="true" />
        <span>Logs</span>
        <span
          v-if="tailStreams.tabs.length > 0"
          class="absolute top-1 right-2 flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold tabular-nums text-inverted"
        >
          {{ tailStreams.tabs.length }}
        </span>
      </button>

      <UPopover v-model:open="moreOpen" :content="{ side: 'top', align: 'end' }">
        <button
          type="button"
          aria-label="More"
          :aria-expanded="moreOpen"
          class="flex min-h-11 min-w-11 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-md text-2xs font-medium text-muted transition-colors hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
        >
          <UIcon name="i-lucide-ellipsis" class="size-4.5" aria-hidden="true" />
          <span>More</span>
        </button>

        <template #content>
          <div class="grid w-64 grid-cols-2 gap-2 p-2 text-xs">
            <button
              type="button"
              :disabled="!workspaceAvailable"
              class="flex min-h-11 items-center gap-2 rounded-md px-2.5 text-left font-medium text-default transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              @click="selectSurface('monitor', 'monitor')"
            >
              <UIcon name="i-lucide-activity" class="size-4 text-muted" aria-hidden="true" />
              <span>Monitor</span>
              <ProBadge />
            </button>
            <button
              type="button"
              :disabled="!workspaceAvailable"
              class="flex min-h-11 items-center gap-2 rounded-md px-2.5 text-left font-medium text-default transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              @click="selectSurface('tunnels', 'tunnels')"
            >
              <UIcon name="i-lucide-network" class="size-4 text-muted" aria-hidden="true" />
              <span>Tunnels</span>
              <ProBadge />
              <span v-if="tunnels.activeCount > 0" class="ml-auto font-mono text-2xs tabular-nums text-success">
                {{ tunnels.activeCount }}
              </span>
            </button>
            <button
              type="button"
              :disabled="!workspaceAvailable"
              class="flex min-h-11 items-center gap-2 rounded-md px-2.5 text-left font-medium text-default transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              @click="selectSurface('transfers', 'transfers')"
            >
              <UIcon name="i-lucide-arrow-up-down" class="size-4 text-muted" aria-hidden="true" />
              <span>Transfers</span>
              <span v-if="transfers.activeCount > 0" class="ml-auto font-mono text-2xs tabular-nums text-primary">
                {{ transfers.activeCount }}
              </span>
            </button>
            <button
              type="button"
              :disabled="!workspaceAvailable"
              class="flex min-h-11 items-center gap-2 rounded-md px-2.5 text-left font-medium text-default transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              @click="selectSurface('activity', 'activity')"
            >
              <UIcon name="i-lucide-list-checks" class="size-4 text-muted" aria-hidden="true" />
              <span>Activity</span>
              <span v-if="operations.runningCount > 0" class="ml-auto font-mono text-2xs tabular-nums text-primary">
                {{ operations.runningCount }}
              </span>
            </button>
            <button
              type="button"
              :disabled="!workspaceAvailable"
              class="flex min-h-11 items-center gap-2 rounded-md px-2.5 text-left font-medium text-default transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              @click="selectSurface('edits', 'edits')"
            >
              <UIcon name="i-lucide-file-pen" class="size-4 text-muted" aria-hidden="true" />
              <span>Edits</span>
              <span v-if="editSessions.activeCount > 0" class="ml-auto font-mono text-2xs tabular-nums text-primary">
                {{ editSessions.activeCount }}
              </span>
            </button>
            <button
              type="button"
              class="flex min-h-11 items-center gap-2 rounded-md px-2.5 text-left font-medium text-default transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary cursor-pointer"
              @click="openUtility(() => companion.togglePanel())"
            >
              <UIcon name="i-lucide-ship" class="size-4 text-muted" aria-hidden="true" />
              <span>Companion</span>
            </button>
            <button
              type="button"
              class="flex min-h-11 items-center gap-2 rounded-md px-2.5 text-left font-medium text-default transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary cursor-pointer"
              @click="openUtility(() => historyDialog.open())"
            >
              <UIcon name="i-lucide-history" class="size-4 text-muted" aria-hidden="true" />
              <span>History</span>
            </button>
            <button
              type="button"
              class="flex min-h-11 items-center gap-2 rounded-md px-2.5 text-left font-medium text-default transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary cursor-pointer"
              @click="openUtility(() => settingsDialog.open())"
            >
              <UIcon name="i-lucide-settings" class="size-4 text-muted" aria-hidden="true" />
              <span>Settings</span>
            </button>
            <button
              type="button"
              class="flex min-h-11 items-center gap-2 rounded-md border border-muted px-2.5 text-left font-medium text-default transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary cursor-pointer"
              @click="openUtility(() => layoutPicker.open())"
            >
              <UIcon name="i-lucide-layout-panel-left" class="size-4 text-muted" aria-hidden="true" />
              <span>Layout</span>
            </button>
            <button
              type="button"
              class="flex min-h-11 items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-2.5 text-left font-medium text-amber-800 dark:text-amber-300 transition-colors hover:bg-warning/20 focus-visible:outline-2 focus-visible:outline-primary cursor-pointer"
              @click="openUtility(() => (!license.isPro || license.status.tier === 'trial' ? upgradeDialog.open() : settingsDialog.open('license')))"
            >
              <UIcon name="i-lucide-crown" class="size-4 text-warning" aria-hidden="true" />
              <span>{{ !license.isPro ? 'Upgrade' : license.status.tier === 'trial' ? 'Trial' : 'Pro' }}</span>
              <span
                v-if="holidayPromo.isPromoActive.value && holidayPromo.campaign.value"
                data-holiday-discount-pill
                class="ml-auto rounded-full bg-emerald-700 px-1.5 py-0.5 text-3xs font-semibold tabular-nums text-white dark:bg-emerald-500/25 dark:text-emerald-300"
              >
                -{{ holidayPromo.campaign.value.percent }}%
              </span>
            </button>
          </div>
        </template>
      </UPopover>
    </nav>
  </div>
</template>
