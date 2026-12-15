<script setup lang="ts">
import { computed, ref } from 'vue'
import { useUiStore, type SitesSidebarMode, type ToolPlacement } from '../../stores/ui.store'
import { useSessionsStore } from '../../stores/sessions.store'
import { useTransferQueueStore } from '../../stores/transferQueue.store'
import { useOperationsStore } from '../../stores/operations.store'
import { useEditSessionsStore } from '../../stores/editSessions.store'
import { useDockState, type DockTab } from '../../composables/useDockState'
import { useLayoutPickerDialog } from '../../composables/useLayoutPickerDialog'
import { useLicenseStore } from '../../stores/license.store'
import { formatSpeed } from '../../utils/format'
import { useAnimatedNumber } from '../../composables/useAnimatedNumber'
import FeatureTooltip from './FeatureTooltip.vue'
import HelpTooltip from './HelpTooltip.vue'
import NotificationBell from './NotificationBell.vue'

const ui = useUiStore()
const sessions = useSessionsStore()
const transfers = useTransferQueueStore()
const operations = useOperationsStore()
const editSessions = useEditSessionsStore()
const dock = useDockState()
const layoutPicker = useLayoutPickerDialog()
const license = useLicenseStore()

const popoverOpen = ref(false)
const animatedTransferCount = useAnimatedNumber(() => transfers.activeCount)
const animatedOpsCount = useAnimatedNumber(() => operations.runningCount)
const animatedEditsCount = useAnimatedNumber(() => editSessions.activeCount)
const isConnected = computed(() => sessions.status === 'connected')

const totalSpeedBytesPerSec = computed(() => {
  let total = 0
  for (const item of transfers.items.values()) {
    if (item.state === 'started' || item.state === 'progress') {
      total += item.bytesPerSec
    }
  }
  return total
})

const hostStatusLabel = computed(() => {
  if (!isConnected.value) return 'Disconnected'
  return sessions.activeTab?.hostLabel || sessions.activeTab?.label || 'Connected'
})

function isDrawerActive(target: DockTab): boolean {
  return isConnected.value && !dock.collapsed.value && dock.tab.value === target
}

function toggleDrawer(target: DockTab): void {
  if (!isConnected.value) return
  if (!dock.collapsed.value && dock.tab.value === target) {
    dock.collapseDock()
  } else {
    dock.openDock(target)
  }
}

function openFullPicker(): void {
  popoverOpen.value = false
  layoutPicker.open()
}

function selectClassicPreset(): void {
  popoverOpen.value = false
  ui.applyLayoutPreset('classic')
}

function guardCustomLayout(): boolean {
  if (license.guard('custom_layout')) return true
  popoverOpen.value = false
  return false
}

function toggleActivityRailFromPopover(): void {
  if (!guardCustomLayout()) return
  const next = !ui.showActivityRail
  if (!next) popoverOpen.value = false
  ui.setShowActivityRail(next, true)
}

function selectSitesSidebarMode(mode: SitesSidebarMode): void {
  if (!guardCustomLayout()) return
  ui.setSitesSidebarMode(mode, true)
}

function toggleLocalPaneFromPopover(): void {
  if (!guardCustomLayout()) return
  ui.setShowLocalPane(!ui.showLocalPane, true)
}

function selectToolPlacement(placement: ToolPlacement): void {
  if (!guardCustomLayout()) return
  ui.setToolPlacement(placement, true)
}

const sitesModes: { label: string; value: SitesSidebarMode }[] = [
  { label: 'Page', value: 'page' },
  { label: 'Auto', value: 'auto' },
  { label: 'Pinned', value: 'pinned' }
]

const toolPlacements: { label: string; value: ToolPlacement }[] = [
  { label: 'Bottom', value: 'bottom' },
  { label: 'Right', value: 'right' },
  { label: 'Full', value: 'full' }
]
</script>

<template>
  <footer
    role="contentinfo"
    class="flex h-8 shrink-0 items-center justify-between gap-2 bg-transparent px-2 text-2xs select-none"
  >
    <div class="flex items-center gap-1">
      <FeatureTooltip tooltip-id="dockTransfers">
        <button
          type="button"
          aria-label="Transfers"
          :disabled="!isConnected"
          :aria-pressed="isDrawerActive('transfers')"
          class="ferry-pressable inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md px-2 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
          :class="
            isDrawerActive('transfers')
              ? 'bg-primary/15 text-primary hover:bg-primary/20'
              : transfers.activeCount > 0
                ? 'text-primary hover:bg-elevated/70'
                : 'text-muted hover:bg-elevated/70 hover:text-highlighted'
          "
          @click="toggleDrawer('transfers')"
        >
          <UIcon name="i-lucide-arrow-up-down" class="size-3.5" aria-hidden="true" />
          <span>Transfers</span>
          <span v-if="transfers.activeCount > 0" class="inline-flex items-center gap-1.5 font-mono tabular-nums">
            <span>{{ animatedTransferCount }}</span>
            <span v-if="totalSpeedBytesPerSec > 0">{{ formatSpeed(totalSpeedBytesPerSec) }}</span>
          </span>
        </button>
      </FeatureTooltip>

      <FeatureTooltip tooltip-id="dockActivity">
        <button
          type="button"
          aria-label="Activity"
          :disabled="!isConnected"
          :aria-pressed="isDrawerActive('activity')"
          class="ferry-pressable inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md px-2 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
          :class="
            isDrawerActive('activity')
              ? 'bg-primary/15 text-primary hover:bg-primary/20'
              : 'text-muted hover:bg-elevated/70 hover:text-highlighted'
          "
          @click="toggleDrawer('activity')"
        >
          <UIcon name="i-lucide-list-checks" class="size-3.5" aria-hidden="true" />
          <span>Activity</span>
          <span v-if="operations.runningCount > 0" class="inline-flex items-center gap-1 font-mono tabular-nums text-primary">
            <span class="size-1.5 rounded-full bg-primary" aria-hidden="true" />
            {{ animatedOpsCount }}
          </span>
        </button>
      </FeatureTooltip>

      <FeatureTooltip tooltip-id="dockEdits">
        <button
          type="button"
          aria-label="Edits"
          :disabled="!isConnected"
          :aria-pressed="isDrawerActive('edits')"
          class="ferry-pressable inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md px-2 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40"
          :class="
            isDrawerActive('edits')
              ? 'bg-primary/15 text-primary hover:bg-primary/20'
              : 'text-muted hover:bg-elevated/70 hover:text-highlighted'
          "
          @click="toggleDrawer('edits')"
        >
          <UIcon name="i-lucide-file-pen" class="size-3.5" aria-hidden="true" />
          <span>Edits</span>
          <span v-if="editSessions.activeCount > 0" class="font-mono tabular-nums text-primary">
            {{ animatedEditsCount }}
          </span>
        </button>
      </FeatureTooltip>
    </div>

    <div class="flex min-w-0 items-center gap-2">
      <span class="flex min-w-0 items-center gap-1.5 font-mono text-2xs text-muted">
        <span
          class="size-1.5 shrink-0 rounded-full"
          :class="isConnected ? 'bg-success' : 'bg-inverted/50'"
          aria-hidden="true"
        />
        <span class="max-w-52 truncate">{{ hostStatusLabel }}</span>
      </span>

      <UPopover v-model:open="popoverOpen" :content="{ side: 'top', align: 'end' }">
        <FeatureTooltip tooltip-id="statusQuickLayout">
          <button
            type="button"
            aria-label="Quick layout switcher"
            class="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 font-medium text-muted transition-colors hover:bg-elevated/70 hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary"
          >
            <UIcon name="i-lucide-layout-panel-left" class="size-3.5" aria-hidden="true" />
            <span class="capitalize">{{ ui.layoutPreset }}</span>
          </button>
        </FeatureTooltip>

        <template #content>
          <div class="flex w-72 flex-col gap-3 p-3 text-xs">
            <div class="flex items-center justify-between gap-2">
              <span class="font-semibold text-highlighted">Layout</span>
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  data-layout-preset="workbench"
                  :aria-pressed="ui.layoutPreset === 'workbench'"
                  class="rounded px-2 py-1 text-2xs font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                  :class="ui.layoutPreset === 'workbench' ? 'bg-primary text-inverted' : 'bg-muted text-default hover:bg-elevated'"
                  @click="ui.applyLayoutPreset('workbench')"
                >
                  Workbench
                </button>
                <button
                  type="button"
                  data-layout-preset="classic"
                  :aria-pressed="ui.layoutPreset === 'classic'"
                  class="rounded px-2 py-1 text-2xs font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                  :class="ui.layoutPreset === 'classic' ? 'bg-primary text-inverted' : 'bg-muted text-default hover:bg-elevated'"
                  @click="selectClassicPreset"
                >
                  Classic
                </button>
              </div>
            </div>

            <div class="flex flex-col gap-2 border-t border-muted pt-2.5">
              <div class="flex items-center justify-between">
                <span class="text-default">Activity rail</span>
                <button
                  type="button"
                  data-toggle-activity-rail
                  data-layout-control="activity-rail"
                  :aria-pressed="ui.showActivityRail"
                  class="rounded px-2 py-0.5 text-2xs font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                  :class="ui.showActivityRail ? 'bg-primary text-inverted hover:opacity-90 active:opacity-80' : 'bg-muted text-default hover:bg-elevated active:opacity-80'"
                  @click="toggleActivityRailFromPopover"
                >
                  {{ ui.showActivityRail ? 'On' : 'Off' }}
                </button>
              </div>

              <div class="flex items-center justify-between gap-2">
                <span class="inline-flex items-center gap-1 text-default">
                  <span>Sites sidebar</span>
                  <HelpTooltip tooltip-id="layoutSitesSidebarMode" />
                </span>
                <div class="flex items-center gap-0.5 rounded bg-muted p-0.5">
                  <button
                    v-for="m in sitesModes"
                    :key="m.value"
                    type="button"
                    :aria-pressed="ui.sitesSidebarMode === m.value"
                    :data-layout-control="`sites-${m.value}`"
                    class="rounded px-1.5 py-0.5 text-2xs font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                    :class="ui.sitesSidebarMode === m.value ? 'bg-default text-highlighted shadow-xs' : 'text-muted hover:text-highlighted active:opacity-80'"
                    @click="selectSitesSidebarMode(m.value)"
                  >
                    {{ m.label }}
                  </button>
                </div>
              </div>

              <div class="flex items-center justify-between">
                <span class="text-default">File panes</span>
                <button
                  type="button"
                  data-toggle-local-pane
                  data-layout-control="file-panes"
                  :aria-pressed="ui.showLocalPane"
                  class="rounded px-2 py-0.5 text-2xs font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                  :class="ui.showLocalPane ? 'bg-primary text-inverted hover:opacity-90 active:opacity-80' : 'bg-muted text-default hover:bg-elevated active:opacity-80'"
                  @click="toggleLocalPaneFromPopover"
                >
                  {{ ui.showLocalPane ? 'Dual-pane' : 'Remote-only' }}
                </button>
              </div>

              <div class="flex items-center justify-between gap-2">
                <span class="inline-flex items-center gap-1 text-default">
                  <span>Tool placement</span>
                  <HelpTooltip tooltip-id="layoutToolPlacement" />
                </span>
                <div class="flex items-center gap-0.5 rounded bg-muted p-0.5">
                  <button
                    v-for="p in toolPlacements"
                    :key="p.value"
                    type="button"
                    :aria-pressed="ui.toolPlacement === p.value"
                    :data-layout-control="`tools-${p.value}`"
                    class="rounded px-1.5 py-0.5 text-2xs font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
                    :class="ui.toolPlacement === p.value ? 'bg-default text-highlighted shadow-xs' : 'text-muted hover:text-highlighted active:opacity-80'"
                    @click="selectToolPlacement(p.value)"
                  >
                    {{ p.label }}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              data-open-layout-picker
              class="w-full rounded border border-muted px-2 py-1 text-center text-2xs font-medium text-default transition-colors hover:bg-muted cursor-pointer focus-visible:outline-2 focus-visible:outline-primary"
              @click="openFullPicker"
            >
              Open visual layout picker…
            </button>
          </div>
        </template>
      </UPopover>
      <NotificationBell side="top" />
    </div>
  </footer>
</template>
