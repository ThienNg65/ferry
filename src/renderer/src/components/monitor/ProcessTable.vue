<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useVirtualizer } from '@tanstack/vue-virtual'
import ContextMenu, { type ContextMenuItem } from '@nuxt/ui/components/ContextMenu.vue'
import DropdownMenu from '@nuxt/ui/components/DropdownMenu.vue'
import type { MonitorProcessSample, MonitorProcessSignal } from '@shared/contract'
import { FREE_MONITOR_MAX_PROCESSES } from '@shared/license'
import { IpcError } from '../../api'
import { useMonitorStore } from '../../stores/monitor.store'
import { useSessionsStore } from '../../stores/sessions.store'
import { useSitesStore } from '../../stores/sites.store'
import { useLicenseStore } from '../../stores/license.store'
import { useUpgradeDialog } from '../../composables/useUpgradeDialog'
import { useConfirm } from '../../composables/useConfirm'
import { useNotify } from '../../composables/useNotify'
import { onDialogTabKeydown } from '../../composables/useDialogFocusTrap'
import CopyIcon from '../shell/CopyIcon.vue'
import { formatBytes } from '../../utils/format'
import {
  filterAndSortProcesses,
  formatCommandArgs,
  resolveMemPct,
  usageTone,
  type ProcessSortKey,
  type SortDirection
} from '../../utils/monitorHelpers'

const props = withDefaults(defineProps<{ readOnly?: boolean }>(), { readOnly: false })

const monitor = useMonitorStore()
const sessions = useSessionsStore()
const sites = useSitesStore()
const license = useLicenseStore()
const upgradeDialog = useUpgradeDialog()
const confirm = useConfirm()
const notify = useNotify()

const selectedPid = ref<number | null>(null)
const inspectOpen = ref(false)
const inspectedProcess = ref<MonitorProcessSample | null>(null)
const filterInputRef = ref<{ inputRef?: HTMLInputElement | null } | null>(null)

const searchQuery = computed({
  get: () => monitor.processQuery,
  set: (value: string) => monitor.setProcessQuery(sessions.activeSessionId, value)
})

const sortKey = computed<ProcessSortKey>(() => monitor.processSortKey)
const sortDir = computed<SortDirection>(() => monitor.processSortDir)

function toggleSort(key: ProcessSortKey): void {
  if (props.readOnly) return
  if (sortKey.value === key) {
    monitor.setProcessSort(sessions.activeSessionId, key, sortDir.value === 'desc' ? 'asc' : 'desc')
    return
  }
  const nextDir: SortDirection = key === 'name' || key === 'pid' || key === 'user' ? 'asc' : 'desc'
  monitor.setProcessSort(sessions.activeSessionId, key, nextDir)
}

const rawProcesses = computed(() => monitor.latest?.processes ?? [])
const totalMemBytes = computed(() => monitor.latest?.memory.totalBytes ?? 0)

const displayProcesses = computed(() => {
  if (props.readOnly) {
    return rawProcesses.value.slice(0, FREE_MONITOR_MAX_PROCESSES)
  }
  return filterAndSortProcesses(
    rawProcesses.value,
    searchQuery.value,
    sortKey.value,
    sortDir.value,
    totalMemBytes.value
  )
})

const shownCount = computed(() => displayProcesses.value.length)
const capturedCount = computed(() => rawProcesses.value.length)
const totalCount = computed(() => monitor.latest?.processTotalCount ?? 0)

const scrollEl = ref<HTMLElement | null>(null)
const rowVirtualizer = useVirtualizer(
  computed(() => ({
    count: displayProcesses.value.length,
    getScrollElement: () => scrollEl.value,
    estimateSize: () => 32,
    overscan: 8,
    getItemKey: (index: number) => displayProcesses.value[index]?.pid ?? index
  }))
)
const virtualRows = computed(() => rowVirtualizer.value.getVirtualItems())
const totalSize = computed(() => rowVirtualizer.value.getTotalSize())

const menuCache = new Map<number, { key: string; items: ContextMenuItem[] }>()

watch(displayProcesses, (list) => {
  const live = new Set(list.map((p) => p.pid))
  for (const pid of menuCache.keys()) {
    if (!live.has(pid)) {
      menuCache.delete(pid)
    }
  }
})

function sortIcon(key: ProcessSortKey): string {
  if (sortKey.value !== key) return ''
  return sortDir.value === 'asc' ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'
}

function ariaSortFor(key: ProcessSortKey): 'ascending' | 'descending' | 'none' {
  if (sortKey.value !== key) return 'none'
  return sortDir.value === 'asc' ? 'ascending' : 'descending'
}

function barToneClass(pct: number): string {
  const tone = usageTone(pct)
  if (tone === 'error') return 'bg-error/70'
  if (tone === 'warning') return 'bg-warning/70'
  return 'bg-primary/60'
}

function selectRow(pid: number): void {
  selectedPid.value = selectedPid.value === pid ? null : pid
}

function rowTabIndex(proc: MonitorProcessSample, index: number): number {
  if (selectedPid.value !== null) {
    return selectedPid.value === proc.pid ? 0 : -1
  }
  return index === 0 ? 0 : -1
}

function focusRowByIndex(index: number): void {
  const list = displayProcesses.value
  if (list.length === 0) return
  const clamped = Math.max(0, Math.min(list.length - 1, index))
  const target = list[clamped]
  if (!target) return
  selectedPid.value = target.pid
  rowVirtualizer.value.scrollToIndex(clamped, { align: 'auto' })
  void nextTick(() => {
    scrollEl.value?.querySelector<HTMLElement>(`[data-process-row="${target.pid}"]`)?.focus()
  })
}

function onGridKeydown(event: KeyboardEvent): void {
  if (!props.readOnly && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    filterInputRef.value?.inputRef?.focus()
    filterInputRef.value?.inputRef?.select()
    return
  }
  if (event.key === 'Escape' && !inspectOpen.value) {
    if (!props.readOnly && searchQuery.value) {
      event.preventDefault()
      searchQuery.value = ''
    } else if (selectedPid.value !== null) {
      event.preventDefault()
      selectedPid.value = null
    }
  }
}

function onRowKeydown(event: KeyboardEvent, proc: MonitorProcessSample, index: number): void {
  if (event.target !== event.currentTarget) return
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    focusRowByIndex(index + 1)
    return
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault()
    focusRowByIndex(index - 1)
    return
  }
  if (event.key === 'Home') {
    event.preventDefault()
    focusRowByIndex(0)
    return
  }
  if (event.key === 'End') {
    event.preventDefault()
    focusRowByIndex(displayProcesses.value.length - 1)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    inspectProcess(proc)
    return
  }
  if (event.key === ' ') {
    event.preventDefault()
    selectRow(proc.pid)
  }
}

function inspectProcess(proc: MonitorProcessSample): void {
  inspectedProcess.value = proc
  inspectOpen.value = true
}

function formatCpu(cpuPct: number | null): string {
  return cpuPct === null ? '—' : `${cpuPct.toFixed(1)}%`
}

function formatMemPct(proc: MonitorProcessSample): string {
  const pct = resolveMemPct(proc, totalMemBytes.value)
  return pct === null ? '—' : `${pct.toFixed(1)}%`
}

function getMemPctValue(proc: MonitorProcessSample): number {
  return Math.min(100, Math.max(0, resolveMemPct(proc, totalMemBytes.value) ?? 0))
}

function commandArgsFor(proc: MonitorProcessSample): string {
  return formatCommandArgs(proc.name, proc.cmdline)
}

async function copyText(label: string, value: string, copyKey: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    notify.success(`Copied ${label}`, value, { log: false, copyKey })
  } catch {
    notify.error(`Failed to copy ${label}`)
  }
}

async function confirmSignal(proc: MonitorProcessSample, signal: MonitorProcessSignal): Promise<void> {
  if (props.readOnly || !license.isPro) {
    license.guard('resource_monitor')
    return
  }
  const sessionId = sessions.activeSessionId
  if (!sessionId) return
  const tab = sessions.activeTab
  const site = tab?.siteId ? sites.sites.find((s) => s.id === tab.siteId) : undefined
  const prodWarning =
    site?.environment === 'prod'
      ? `You are connected to ${tab?.label || site.name} (Production). Sending SIG${signal} will affect a live server process.`
      : undefined
  const isCritical = proc.pid === 1 || proc.name === 'sshd'
  const criticalWarning = isCritical
    ? ` Warning: stopping ${proc.name} (PID ${proc.pid}) can crash the host or terminate your SSH session.`
    : ''
  const command = proc.cmdline || proc.name
  const isKill = signal === 'KILL'
  let alreadyExited = false
  const confirmed = await confirm({
    title: isKill ? `Force kill PID ${proc.pid}?` : `Stop PID ${proc.pid}?`,
    body:
      (isKill
        ? 'Send SIGKILL to immediately terminate this process without cleanup.'
        : 'Send SIGTERM to request a graceful shutdown for this process.') + criticalWarning,
    prodWarning,
    items: [`PID: ${proc.pid}${proc.user ? ` · User: ${proc.user}` : ''}`, `Command: ${command}`],
    confirmLabel: isKill ? 'Force Kill (SIGKILL)' : 'Graceful Stop (SIGTERM)',
    confirmColor: isKill ? 'error' : 'warning',
    destructive: true,
    secondaryLabel: 'Copy sudo kill',
    secondaryAction: () => void copyText('sudo kill command', `sudo kill -${signal} ${proc.pid}`, `sudo-${proc.pid}`),
    action: async () => {
      try {
        await monitor.killProcess(sessionId, proc.pid, signal)
      } catch (err) {
        if (err instanceof IpcError && err.code === 'NOT_FOUND') {
          alreadyExited = true
          return
        }
        throw err
      }
    }
  })
  if (confirmed) {
    if (alreadyExited) {
      notify.success('Process already exited', `PID ${proc.pid} is no longer running. List refreshed.`)
    } else {
      notify.success('Signal sent', `Sent SIG${signal} to PID ${proc.pid}`)
    }
  }
}

function rowMenuItems(proc: MonitorProcessSample): ContextMenuItem[] {
  const key = `${proc.cmdline ?? ''}|${proc.name}|${proc.user ?? ''}|${props.readOnly}`
  const cached = menuCache.get(proc.pid)
  if (cached && cached.key === key) {
    return cached.items
  }
  const command = proc.cmdline || proc.name
  const items: ContextMenuItem[] = [
    {
      label: `Copy PID (${proc.pid})`,
      icon: 'i-lucide-hash',
      onSelect: () => void copyText('PID', String(proc.pid), `pid-${proc.pid}`)
    },
    {
      label: 'Copy Command',
      icon: 'i-lucide-copy',
      onSelect: () => void copyText('command', command, `cmd-${proc.pid}`)
    },
    {
      label: 'Inspect Command…',
      icon: 'i-lucide-terminal',
      onSelect: () => inspectProcess(proc)
    },
    { type: 'separator' }
  ]
  if (!props.readOnly) {
    items.push(
      {
        label: 'Graceful Stop (SIGTERM)',
        icon: 'i-lucide-circle-stop',
        color: 'warning',
        onSelect: () => void confirmSignal(proc, 'TERM')
      },
      {
        label: 'Force Kill (SIGKILL)',
        icon: 'i-lucide-octagon-x',
        color: 'error',
        onSelect: () => void confirmSignal(proc, 'KILL')
      }
    )
  } else {
    items.push({
      label: 'Unlock SIGTERM / SIGKILL (Pro)',
      icon: 'i-lucide-crown',
      onSelect: () => upgradeDialog.open('resource_monitor')
    })
  }
  menuCache.set(proc.pid, { key, items })
  return items
}
</script>

<template>
  <div class="@container flex min-h-0 flex-1 flex-col">
    <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-muted bg-muted/20 px-3 py-1">
      <div v-if="props.readOnly" class="flex min-w-0 items-center gap-2 text-2xs">
        <span class="font-medium text-default">Top {{ shownCount }} processes</span>
        <span class="text-muted">Read-only · 30s</span>
      </div>
      <div v-else class="flex min-w-0 flex-1 items-center gap-1.5">
        <UInput
          ref="filterInputRef"
          v-model="searchQuery"
          icon="i-lucide-search"
          placeholder="Filter by PID, user, or command…"
          size="xs"
          class="w-full max-w-60 min-w-36"
          aria-label="Filter processes"
        />
        <UTooltip v-if="searchQuery" text="Clear process filter">
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="ghost"
            size="xs"
            aria-label="Clear process filter"
            @click="searchQuery = ''"
          />
        </UTooltip>
      </div>

      <span class="shrink-0 text-2xs text-muted tabular-nums">
        <template v-if="!props.readOnly && searchQuery.trim()">
          {{ shownCount }} matching · top {{ capturedCount }} of {{ totalCount }}
        </template>
        <template v-else-if="props.readOnly && totalCount > shownCount">
          Top {{ shownCount }} of {{ totalCount }} processes
        </template>
        <template v-else-if="totalCount > capturedCount">
          Top {{ capturedCount }} of {{ totalCount }} processes
        </template>
        <template v-else>
          {{ totalCount }} processes
        </template>
      </span>
    </div>

    <div
      role="grid"
      :aria-rowcount="displayProcesses.length + 1"
      aria-label="Remote processes"
      class="flex min-h-0 flex-1 flex-col"
      @keydown="onGridKeydown"
    >
      <div
        role="row"
        aria-rowindex="1"
        class="flex shrink-0 items-center gap-2 border-b border-default bg-[var(--ferry-surface-recessed)] py-1 pl-3 pr-[22px] text-meta font-medium text-muted select-none"
      >
        <template v-if="props.readOnly">
          <div role="columnheader" class="w-12 shrink-0 text-right @[480px]:w-16">PID</div>
          <div role="columnheader" class="hidden w-24 shrink-0 text-left @[560px]:flex">User</div>
          <div role="columnheader" class="min-w-20 flex-1 text-left">Command</div>
          <div role="columnheader" class="flex w-14 shrink-0 items-center justify-end gap-1.5 @[560px]:w-24">CPU%</div>
          <div role="columnheader" class="flex w-14 shrink-0 items-center justify-end gap-1.5 @[560px]:w-28 @[720px]:w-40">MEM%</div>
        </template>
        <template v-else>
          <div
            role="columnheader"
            :aria-sort="ariaSortFor('pid')"
            class="flex w-12 shrink-0 justify-end @[480px]:w-16"
          >
            <button
              type="button"
              class="flex items-center justify-end gap-0.5 transition-colors hover:text-highlighted"
              :class="sortKey === 'pid' ? 'text-highlighted' : ''"
              @click="toggleSort('pid')"
            >
              <UIcon v-if="sortIcon('pid')" :name="sortIcon('pid')" class="size-3.5 text-primary" aria-hidden="true" />
              <span>PID</span>
            </button>
          </div>
          <div
            role="columnheader"
            :aria-sort="ariaSortFor('user')"
            class="hidden w-24 shrink-0 @[560px]:flex"
          >
            <button
              type="button"
              class="flex items-center gap-1 truncate text-left transition-colors hover:text-highlighted"
              :class="sortKey === 'user' ? 'text-highlighted' : ''"
              @click="toggleSort('user')"
            >
              <span>User</span>
              <UIcon v-if="sortIcon('user')" :name="sortIcon('user')" class="size-3.5 text-primary" aria-hidden="true" />
            </button>
          </div>
          <div
            role="columnheader"
            :aria-sort="ariaSortFor('name')"
            class="flex min-w-20 flex-1"
          >
            <button
              type="button"
              class="flex items-center gap-1 truncate text-left transition-colors hover:text-highlighted"
              :class="sortKey === 'name' ? 'text-highlighted' : ''"
              @click="toggleSort('name')"
            >
              <span>Command</span>
              <UIcon v-if="sortIcon('name')" :name="sortIcon('name')" class="size-3.5 text-primary" aria-hidden="true" />
            </button>
          </div>
          <div
            role="columnheader"
            :aria-sort="ariaSortFor('cpuPct')"
            class="flex w-14 shrink-0 justify-end @[560px]:w-24"
          >
            <button
              type="button"
              class="flex items-center justify-end gap-1.5 transition-colors hover:text-highlighted"
              :class="sortKey === 'cpuPct' ? 'text-highlighted' : ''"
              @click="toggleSort('cpuPct')"
            >
              <span class="flex items-center gap-0.5">
                <UIcon v-if="sortIcon('cpuPct')" :name="sortIcon('cpuPct')" class="size-3.5 text-primary" aria-hidden="true" />
                <span>CPU%</span>
              </span>
              <span class="hidden w-8 shrink-0 @[560px]:inline" aria-hidden="true" />
            </button>
          </div>
          <div
            role="columnheader"
            :aria-sort="ariaSortFor('memPct')"
            class="flex w-14 shrink-0 justify-end @[560px]:w-28 @[720px]:w-40"
          >
            <button
              type="button"
              class="flex items-center justify-end gap-1.5 transition-colors hover:text-highlighted"
              :class="sortKey === 'memPct' ? 'text-highlighted' : ''"
              @click="toggleSort('memPct')"
            >
              <span class="flex items-center gap-0.5">
                <UIcon v-if="sortIcon('memPct')" :name="sortIcon('memPct')" class="size-3.5 text-primary" aria-hidden="true" />
                <span>MEM%</span>
              </span>
              <span class="hidden w-12 shrink-0 @[560px]:inline" aria-hidden="true" />
              <span class="hidden w-8 shrink-0 @[720px]:inline" aria-hidden="true" />
            </button>
          </div>
        </template>
        <div role="columnheader" :class="props.readOnly ? 'w-14 shrink-0' : 'w-7 shrink-0 @[480px]:w-32'">
          <span class="sr-only">Actions</span>
        </div>
      </div>

      <div ref="scrollEl" role="rowgroup" class="min-h-0 flex-1 overflow-y-auto px-1 py-1 [scrollbar-gutter:stable]">
        <div v-if="displayProcesses.length === 0" class="flex flex-col items-center gap-2 px-3 py-6 text-center">
          <UIcon name="i-lucide-search-x" class="size-4 text-muted" aria-hidden="true" />
          <p class="text-xs text-muted">
            {{ !props.readOnly && searchQuery.trim() ? `No processes matching "${searchQuery.trim()}"` : 'No process data yet' }}
          </p>
          <UButton
            v-if="!props.readOnly && searchQuery.trim()"
            label="Clear filter"
            size="xs"
            color="neutral"
            variant="soft"
            data-process-clear-filter
            @click="searchQuery = ''"
          />
        </div>
        <div v-else class="relative w-full" :style="{ height: `${totalSize}px` }">
          <div
            v-for="virtualRow in virtualRows"
            :key="virtualRow.key as string | number"
            class="absolute left-0 top-0 w-full"
            :style="{ height: '32px', transform: `translateY(${virtualRow.start}px)` }"
          >
            <ContextMenu :items="rowMenuItems(displayProcesses[virtualRow.index])">
              <div
                role="row"
                :aria-rowindex="virtualRow.index + 2"
                :aria-selected="selectedPid === displayProcesses[virtualRow.index].pid"
                :data-process-row="displayProcesses[virtualRow.index].pid"
                :tabindex="rowTabIndex(displayProcesses[virtualRow.index], virtualRow.index)"
                class="group flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-xs transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                :class="
                  selectedPid === displayProcesses[virtualRow.index].pid
                    ? 'bg-primary/18 text-highlighted shadow-[inset_2px_0_0_var(--ui-primary)]'
                    : 'border-b border-muted/30 text-default hover:bg-muted/60'
                "
                @click="selectRow(displayProcesses[virtualRow.index].pid)"
                @dblclick="inspectProcess(displayProcesses[virtualRow.index])"
                @keydown="onRowKeydown($event, displayProcesses[virtualRow.index], virtualRow.index)"
              >
                <div role="gridcell" class="w-12 shrink-0 text-right font-mono text-muted tabular-nums @[480px]:w-16">
                  {{ displayProcesses[virtualRow.index].pid }}
                </div>

                <div
                  role="gridcell"
                  class="hidden w-24 shrink-0 truncate text-muted @[560px]:block"
                  :title="displayProcesses[virtualRow.index].user || undefined"
                >
                  {{ displayProcesses[virtualRow.index].user || '—' }}
                </div>

                <div role="gridcell" class="flex min-w-20 flex-1 items-center gap-1.5 overflow-hidden">
                  <span
                    class="shrink-0 truncate font-medium"
                    :title="displayProcesses[virtualRow.index].cmdline || displayProcesses[virtualRow.index].name"
                  >
                    {{ displayProcesses[virtualRow.index].name }}
                  </span>
                  <span
                    v-if="commandArgsFor(displayProcesses[virtualRow.index])"
                    class="hidden min-w-0 flex-1 truncate font-mono text-2xs text-muted @[400px]:inline"
                    :title="displayProcesses[virtualRow.index].cmdline || displayProcesses[virtualRow.index].name"
                  >
                    {{ commandArgsFor(displayProcesses[virtualRow.index]) }}
                  </span>
                </div>

                <div role="gridcell" class="flex w-14 shrink-0 items-center justify-end gap-1.5 tabular-nums @[560px]:w-24">
                  <span class="font-mono">
                    {{ formatCpu(displayProcesses[virtualRow.index].cpuPct) }}
                  </span>
                  <div class="hidden h-1.5 w-8 shrink-0 overflow-hidden rounded-full bg-elevated @[560px]:block">
                    <div
                      v-if="displayProcesses[virtualRow.index].cpuPct !== null"
                      class="h-full w-full origin-left transform-gpu rounded-full transition-transform duration-500 ease-out motion-reduce:transition-none"
                      :class="barToneClass(displayProcesses[virtualRow.index].cpuPct ?? 0)"
                      :style="{ transform: `scaleX(${Math.min(100, Math.max(0, displayProcesses[virtualRow.index].cpuPct ?? 0)) / 100})` }"
                    />
                  </div>
                </div>

                <div role="gridcell" class="flex w-14 shrink-0 items-center justify-end gap-1.5 tabular-nums @[560px]:w-28 @[720px]:w-40">
                  <span class="font-mono text-default">
                    {{ formatMemPct(displayProcesses[virtualRow.index]) }}
                  </span>
                  <span
                    v-if="displayProcesses[virtualRow.index].rssBytes > 0"
                    class="hidden w-12 shrink-0 whitespace-nowrap text-right font-mono text-2xs text-muted @[560px]:inline"
                  >
                    {{ formatBytes(displayProcesses[virtualRow.index].rssBytes) }}
                  </span>
                  <div class="hidden h-1.5 w-8 shrink-0 overflow-hidden rounded-full bg-elevated @[720px]:block">
                    <div
                      v-if="resolveMemPct(displayProcesses[virtualRow.index], totalMemBytes) !== null"
                      class="h-full w-full origin-left transform-gpu rounded-full transition-transform duration-500 ease-out motion-reduce:transition-none"
                      :class="barToneClass(getMemPctValue(displayProcesses[virtualRow.index]))"
                      :style="{ transform: `scaleX(${getMemPctValue(displayProcesses[virtualRow.index]) / 100})` }"
                    />
                  </div>
                </div>

                <div
                  role="gridcell"
                  class="flex shrink-0 items-center justify-end gap-0.5 transition-opacity"
                  :class="[
                    props.readOnly ? 'w-14' : 'w-7 @[480px]:w-32',
                    selectedPid === displayProcesses[virtualRow.index].pid
                      ? 'opacity-100'
                      : 'opacity-100 [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                  ]"
                  @click.stop
                >
                  <template v-if="!props.readOnly">
                    <div class="flex @[480px]:hidden">
                      <DropdownMenu :items="rowMenuItems(displayProcesses[virtualRow.index])">
                        <UTooltip text="Process actions">
                          <UButton
                            icon="i-lucide-ellipsis"
                            color="neutral"
                            variant="ghost"
                            size="xs"
                            :tabindex="selectedPid === displayProcesses[virtualRow.index].pid ? 0 : -1"
                            aria-label="Process actions"
                            data-process-more-actions
                          />
                        </UTooltip>
                      </DropdownMenu>
                    </div>
                    <div class="hidden items-center gap-0.5 @[480px]:flex">
                      <UTooltip text="Copy PID">
                        <UButton
                          color="neutral"
                          variant="ghost"
                          size="xs"
                          :tabindex="selectedPid === displayProcesses[virtualRow.index].pid ? 0 : -1"
                          aria-label="Copy PID"
                          data-process-copy-pid
                          @click="copyText('PID', String(displayProcesses[virtualRow.index].pid), `pid-${displayProcesses[virtualRow.index].pid}`)"
                        >
                          <template #leading>
                            <CopyIcon :copy-key="`pid-${displayProcesses[virtualRow.index].pid}`" icon="i-lucide-hash" icon-class="size-3.5" />
                          </template>
                        </UButton>
                      </UTooltip>
                      <UTooltip text="Copy full command">
                        <UButton
                          color="neutral"
                          variant="ghost"
                          size="xs"
                          :tabindex="selectedPid === displayProcesses[virtualRow.index].pid ? 0 : -1"
                          aria-label="Copy full command"
                          data-process-copy-cmd
                          @click="
                            copyText(
                              'command',
                              displayProcesses[virtualRow.index].cmdline || displayProcesses[virtualRow.index].name,
                              `cmd-${displayProcesses[virtualRow.index].pid}`
                            )
                          "
                        >
                          <template #leading>
                            <CopyIcon :copy-key="`cmd-${displayProcesses[virtualRow.index].pid}`" icon-class="size-3.5" />
                          </template>
                        </UButton>
                      </UTooltip>
                      <span class="mx-0.5 h-3.5 w-px bg-[var(--ferry-panel-border)]" aria-hidden="true" />
                      <UTooltip text="Graceful Stop (SIGTERM)">
                        <UButton
                          icon="i-lucide-circle-stop"
                          color="neutral"
                          variant="ghost"
                          size="xs"
                          :tabindex="selectedPid === displayProcesses[virtualRow.index].pid ? 0 : -1"
                          aria-label="Send SIGTERM (Graceful Stop)"
                          data-process-sigterm
                          @click="confirmSignal(displayProcesses[virtualRow.index], 'TERM')"
                        />
                      </UTooltip>
                      <UTooltip text="Force Kill (SIGKILL)">
                        <UButton
                          icon="i-lucide-octagon-x"
                          color="error"
                          variant="ghost"
                          size="xs"
                          :tabindex="selectedPid === displayProcesses[virtualRow.index].pid ? 0 : -1"
                          aria-label="Send SIGKILL (Force Kill)"
                          data-process-sigkill
                          @click="confirmSignal(displayProcesses[virtualRow.index], 'KILL')"
                        />
                      </UTooltip>
                    </div>
                  </template>
                  <template v-else>
                    <UTooltip text="Copy PID">
                      <UButton
                        color="neutral"
                        variant="ghost"
                        size="xs"
                        :tabindex="selectedPid === displayProcesses[virtualRow.index].pid ? 0 : -1"
                        aria-label="Copy PID"
                        data-process-copy-pid
                        @click="copyText('PID', String(displayProcesses[virtualRow.index].pid), `pid-${displayProcesses[virtualRow.index].pid}`)"
                      >
                        <template #leading>
                          <CopyIcon :copy-key="`pid-${displayProcesses[virtualRow.index].pid}`" icon="i-lucide-hash" icon-class="size-3.5" />
                        </template>
                      </UButton>
                    </UTooltip>
                    <UTooltip text="Copy full command">
                      <UButton
                        color="neutral"
                        variant="ghost"
                        size="xs"
                        :tabindex="selectedPid === displayProcesses[virtualRow.index].pid ? 0 : -1"
                        aria-label="Copy full command"
                        data-process-copy-cmd
                        @click="
                          copyText(
                            'command',
                            displayProcesses[virtualRow.index].cmdline || displayProcesses[virtualRow.index].name,
                            `cmd-${displayProcesses[virtualRow.index].pid}`
                          )
                        "
                      >
                        <template #leading>
                          <CopyIcon :copy-key="`cmd-${displayProcesses[virtualRow.index].pid}`" icon-class="size-3.5" />
                        </template>
                      </UButton>
                    </UTooltip>
                  </template>
                </div>
              </div>
            </ContextMenu>
          </div>
        </div>
      </div>
    </div>

    <div
      v-if="props.readOnly"
      data-monitor-free-banner
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-muted bg-[var(--ferry-surface-recessed)] px-3 py-1.5 text-2xs text-muted"
    >
      <span>
        Showing top {{ shownCount }} of {{ totalCount || shownCount }} processes. Pro unlocks full search, sort, live polling, and SIGTERM / SIGKILL controls.
      </span>
      <UButton
        size="xs"
        color="primary"
        variant="outline"
        icon="i-lucide-crown"
        data-monitor-upgrade-btn
        @click="upgradeDialog.open('resource_monitor')"
      >
        Upgrade to Pro
      </UButton>
    </div>

    <UModal
      v-model:open="inspectOpen"
      :title="inspectedProcess ? `Process ${inspectedProcess.pid}` : 'Inspect process'"
      :ui="{ content: 'max-w-lg', footer: 'justify-end' }"
    >
      <template #body>
        <div v-if="inspectedProcess" class="flex flex-col gap-3" @keydown.tab="onDialogTabKeydown">
          <div class="grid grid-cols-2 gap-2 text-2xs sm:grid-cols-4">
            <div class="rounded-md bg-[var(--ferry-surface-recessed)] px-2.5 py-1.5">
              <div class="text-muted">PID</div>
              <div class="font-mono font-medium text-default tabular-nums">{{ inspectedProcess.pid }}</div>
            </div>
            <div class="rounded-md bg-[var(--ferry-surface-recessed)] px-2.5 py-1.5">
              <div class="text-muted">User</div>
              <div class="truncate font-mono font-medium text-default">{{ inspectedProcess.user || '—' }}</div>
            </div>
            <div class="rounded-md bg-[var(--ferry-surface-recessed)] px-2.5 py-1.5">
              <div class="text-muted">CPU%</div>
              <div class="font-mono font-medium text-default tabular-nums">{{ formatCpu(inspectedProcess.cpuPct) }}</div>
            </div>
            <div class="rounded-md bg-[var(--ferry-surface-recessed)] px-2.5 py-1.5">
              <div class="text-muted">MEM%</div>
              <div class="font-mono font-medium text-default tabular-nums">
                {{ formatMemPct(inspectedProcess) }}
                <span v-if="inspectedProcess.rssBytes > 0" class="text-muted">({{ formatBytes(inspectedProcess.rssBytes) }})</span>
              </div>
            </div>
          </div>
          <div class="flex flex-col gap-1">
            <span class="text-2xs font-medium text-muted">Command</span>
            <pre class="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md border border-[var(--ferry-panel-border)] bg-[var(--ferry-surface-recessed)] p-2.5 font-mono text-xs text-default select-text">{{ inspectedProcess.cmdline || inspectedProcess.name }}</pre>
          </div>
        </div>
      </template>
      <template #footer>
        <div class="flex items-center gap-2" @keydown.tab="onDialogTabKeydown">
          <UButton
            v-if="inspectedProcess"
            color="neutral"
            variant="outline"
            size="xs"
            icon="i-lucide-hash"
            @click="copyText('PID', String(inspectedProcess.pid), `pid-${inspectedProcess.pid}`)"
          >
            Copy PID
          </UButton>
          <UButton
            v-if="inspectedProcess"
            color="neutral"
            variant="outline"
            size="xs"
            icon="i-lucide-copy"
            @click="copyText('command', inspectedProcess.cmdline || inspectedProcess.name, `cmd-${inspectedProcess.pid}`)"
          >
            Copy Command
          </UButton>
          <UButton color="primary" size="xs" @click="inspectOpen = false">Close</UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
