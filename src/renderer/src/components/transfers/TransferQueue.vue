<script setup lang="ts">
import { computed, onMounted, ref, watch, type ComponentPublicInstance } from 'vue'
import { useVirtualizer } from '@tanstack/vue-virtual'
import { useNotify } from '../../composables/useNotify'
import { useCompanionStore } from '../../stores/companion.store'
import { useSettingsStore } from '../../stores/settings.store'
import { useTransferQueueStore } from '../../stores/transferQueue.store'
import { BANDWIDTH_PRESETS, formatBandwidthCap } from '../../utils/bandwidth'
import { formatTimeLeft } from '../../utils/format'
import TransferItem from './TransferItem.vue'

const store = useTransferQueueStore()
const companion = useCompanionStore()
const settings = useSettingsStore()
const notify = useNotify()

onMounted(() => {
  store.ensureSubscription()
  if (!settings.loaded) {
    void settings.fetch().catch((err) => {
      notify.error('Failed to load settings', err instanceof Error ? err.message : String(err))
    })
  }
})

const failedOnly = ref(false)
watch(
  () => store.summary.failed,
  (failed) => {
    if (failed === 0) failedOnly.value = false
  }
)
const rows = computed(() => (failedOnly.value ? store.list.filter((item) => item.state === 'error') : store.list))

const headline = computed(() => {
  const { running, waiting, failed, timeLeftMs, filesDone, filesTotal, percent } = store.summary
  const parts = [
    running ? `${running} running` : '',
    waiting ? `${waiting} waiting` : '',
    failed ? `${failed} failed` : '',
    running ? formatTimeLeft(timeLeftMs) : ''
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : `${filesDone} of ${filesTotal} · ${percent}%`
})

const scrollEl = ref<HTMLElement | null>(null)
const rowVirtualizer = useVirtualizer(
  computed(() => ({
    count: rows.value.length,
    getScrollElement: () => scrollEl.value,
    estimateSize: () => 36,
    overscan: 6,
    getItemKey: (index: number) => rows.value[index]?.transferId ?? index
  }))
)
const virtualRows = computed(() => rowVirtualizer.value.getVirtualItems())

function measureRow(el: Element | ComponentPublicInstance | null): void {
  if (el instanceof Element) {
    rowVirtualizer.value.measureElement(el)
  }
}

const hasFinished = computed(() =>
  store.list.some((item) => item.state === 'done' || item.state === 'error' || item.state === 'cancelled')
)

const isBandwidthCapped = computed(() => settings.bandwidthLimitKBps !== null && settings.bandwidthLimitKBps > 0)
const bandwidthLabel = computed(() => formatBandwidthCap(settings.bandwidthLimitKBps))

async function applyBandwidthLimit(limitKBps: number | null): Promise<void> {
  try {
    await settings.setBandwidthLimitKBps(limitKBps)
  } catch (err) {
    notify.error('Failed to update speed limit', err instanceof Error ? err.message : String(err))
  }
}

const bandwidthMenuItems = computed(() => {
  const current = settings.bandwidthLimitKBps
  const hasCustom = current !== null && !BANDWIDTH_PRESETS.some((p) => p.limitKBps === current)
  const items = BANDWIDTH_PRESETS.map((preset) => ({
    type: 'checkbox' as const,
    label: preset.label,
    checked: current === preset.limitKBps,
    onSelect: () => void applyBandwidthLimit(preset.limitKBps)
  }))
  if (hasCustom) {
    items.push({
      type: 'checkbox' as const,
      label: `Custom (${formatBandwidthCap(current)})`,
      checked: true,
      onSelect: () => {}
    })
  }
  return [items]
})
</script>

<template>
  <div class="flex h-full flex-col">
    <div class="flex shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-muted px-2 py-1">
      <span class="truncate text-xs text-muted">
        <template v-if="store.list.length > 0">{{ headline }}</template>
      </span>
      <div class="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
        <UButton
          v-if="store.summary.failed"
          label="Failed only"
          :color="failedOnly ? 'primary' : 'neutral'"
          :variant="failedOnly ? 'soft' : 'ghost'"
          :aria-pressed="failedOnly"
          size="xs"
          @click="failedOnly = !failedOnly"
        />
        <UButton v-if="store.summary.failed" label="Retry all" color="neutral" variant="ghost" size="xs" @click="store.retryAllFailed()" />
        <UButton v-if="store.activeCount" label="Pause all" color="neutral" variant="ghost" size="xs" @click="store.pauseAll()" />
        <UButton v-if="store.summary.running || store.summary.waiting" label="Cancel all" color="neutral" variant="ghost" size="xs" @click="store.cancelAll()" />
        <UDropdownMenu :items="bandwidthMenuItems" :content="{ align: 'end' }">
          <UButton
            icon="i-lucide-gauge"
            :label="`Speed: ${bandwidthLabel}`"
            :color="isBandwidthCapped ? 'primary' : 'neutral'"
            :variant="isBandwidthCapped ? 'soft' : 'ghost'"
            size="xs"
            :aria-label="`Transfer speed limit: ${bandwidthLabel}`"
          />
        </UDropdownMenu>
        <UButton
          v-if="hasFinished"
          label="Clear finished"
          color="neutral"
          variant="ghost"
          size="xs"
          @click="store.clearFinished()"
        />
      </div>
    </div>
    <div ref="scrollEl" class="min-h-0 flex-1 overflow-y-auto">
      <div v-if="store.list.length === 0" class="flex h-full flex-col items-center justify-center gap-1.5 px-3 py-6 text-center select-none">
        <div class="rounded-full bg-muted/50 p-2.5 ring-1 ring-default/15">
          <UIcon name="i-lucide-arrow-down-up" class="size-8 text-muted" />
        </div>
        <p class="text-xs font-medium text-default">No transfers yet</p>
        <p class="max-w-sm text-2xs text-muted">Drag files between panes or press F5 on selected items to upload or download.</p>
      </div>
      <div v-else class="relative w-full" :style="{ height: `${rowVirtualizer.getTotalSize()}px` }">
        <div
          v-for="row in virtualRows"
          :key="row.key as string | number"
          :ref="measureRow"
          :data-index="row.index"
          class="absolute left-0 top-0 w-full"
          :style="{ transform: `translateY(${row.start}px)` }"
        >
          <TransferItem
            v-if="rows[row.index]"
            :kind="rows[row.index].kind"
            :state="rows[row.index].state"
            :local-path="rows[row.index].localPath"
            :remote-path="rows[row.index].remotePath"
            :bytes-transferred="rows[row.index].bytesTransferred"
            :total-bytes="rows[row.index].totalBytes"
            :bytes-per-sec="rows[row.index].bytesPerSec"
            :eta-ms="rows[row.index].etaMs"
            :error="rows[row.index].error"
            :reconnect-required="rows[row.index].reconnectRequired"
            :restart-required="rows[row.index].restartRequired"
            @cancel="store.cancel(rows[row.index].transferId)"
            @retry="store.retry(rows[row.index].transferId, rows[row.index].restartRequired)"
            @pause="store.pause(rows[row.index].transferId)"
            @troubleshoot="companion.troubleshootWorkspaceError({
              scopeKey: rows[row.index].sessionId,
              category: 'transfer',
              direction: rows[row.index].kind,
              localPath: rows[row.index].localPath,
              remotePath: rows[row.index].remotePath,
              error: rows[row.index].error || 'Transfer failed'
            })"
          />
        </div>
      </div>
    </div>
  </div>
</template>
