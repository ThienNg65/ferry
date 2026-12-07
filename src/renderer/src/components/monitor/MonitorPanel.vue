<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { FREE_MONITOR_INTERVAL_MS } from '@shared/license'
import { MONITOR_INTERVAL_OPTIONS, useMonitorStore } from '../../stores/monitor.store'
import { useCompanionStore } from '../../stores/companion.store'
import { useSessionsStore } from '../../stores/sessions.store'
import { useTailStreamsStore } from '../../stores/tailStreams.store'
import { useLicenseStore } from '../../stores/license.store'
import { useUpgradeDialog } from '../../composables/useUpgradeDialog'
import { formatBytes, formatElapsed, formatUptime } from '../../utils/format'
import {
  buildSparklineGeometry,
  computeMemoryBreakdown,
  cpuVsAverage,
  toneOnClass,
  formatHistoryWindow,
  loadTone,
  usageTone,
  type MonitorTone
} from '../../utils/monitorHelpers'
import ProcessTable from './ProcessTable.vue'
import FeatureTooltip from '../shell/FeatureTooltip.vue'
import HelpTooltip from '../shell/HelpTooltip.vue'
import ProBadge from '../shell/ProBadge.vue'

const monitor = useMonitorStore()
const companion = useCompanionStore()
const sessions = useSessionsStore()
const tailStreams = useTailStreamsStore()
const license = useLicenseStore()
const upgradeDialog = useUpgradeDialog()

const PREVIEW_PROCESS_ROWS = [
  { pid: 1042, name: 'nginx: worker process', cpu: '12.4%', mem: '4.1%', rss: '168 MB' },
  { pid: 1894, name: 'postgres: main cluster', cpu: '8.7%', mem: '14.2%', rss: '584 MB' },
  { pid: 2210, name: 'node /srv/api/server.js', cpu: '6.3%', mem: '9.8%', rss: '402 MB' },
  { pid: 3108, name: 'redis-server *:6379', cpu: '2.1%', mem: '3.4%', rss: '140 MB' },
  { pid: 4512, name: 'systemd-journald', cpu: '0.9%', mem: '1.2%', rss: '49 MB' }
]
const hasActiveTailForSession = computed(() =>
  Boolean(sessions.activeSessionId && tailStreams.tabs.some((t) => t.sessionId === sessions.activeSessionId))
)

/** Caps the per-core bar strip in the summary card — beyond this a "+N" badge stands in for the rest. */
const MAX_CORE_BARS = 24
const SPARKLINE_W = 180
const SPARKLINE_H = 38

let switchToken = 0

async function switchTo(sessionId: string | null, previous: string | null): Promise<void> {
  const token = ++switchToken
  if (previous && previous !== sessionId) {
    await monitor.stop(previous)
    if (token !== switchToken) return
  }
  if (sessionId && sessions.status === 'connected' && !monitor.bySession[sessionId]?.paused) {
    await monitor.start(sessionId)
    if (token !== switchToken) return
  }
}

watch(
  [() => sessions.activeSessionId, () => sessions.status],
  ([sessionId, status], [previousSessionId, prevStatus]) => {
    if (sessionId !== previousSessionId) {
      void switchTo(sessionId, previousSessionId ?? null)
    } else if (status === 'connected' && prevStatus !== 'connected') {
      void switchTo(sessionId, null)
    }
  }
)

watch(
  () => license.isPro,
  () => {
    const sessionId = sessions.activeSessionId
    if (sessionId && sessions.status === 'connected' && !monitor.bySession[sessionId]?.paused) {
      void monitor.start(sessionId)
    }
  }
)

const now = ref(Date.now())
let ageTicker: ReturnType<typeof setInterval> | null = null

onMounted(() => {
  void switchTo(sessions.activeSessionId, null)
  ageTicker = setInterval(() => {
    now.value = Date.now()
  }, 1000)
})

onBeforeUnmount(() => {
  switchToken++
  if (ageTicker) {
    clearInterval(ageTicker)
    ageTicker = null
  }
  if (sessions.activeSessionId) {
    void monitor.stop(sessions.activeSessionId)
  }
})

const intervalItems = MONITOR_INTERVAL_OPTIONS.map((ms) => ({
  label: `${ms / 1000}s`,
  value: ms
}))

const selectedInterval = computed({
  get: () => monitor.intervalMs,
  set: (ms: number) => void monitor.setIntervalMs(sessions.activeSessionId, ms)
})

function onCorrelateSpike(): void {
  if (!license.guard('resource_monitor')) return
  if (monitor.latest) void companion.correlateSpikeAndLogs(monitor.latest)
}

function onDiagnoseSpike(): void {
  if (!license.guard('resource_monitor')) return
  if (monitor.latest) void companion.diagnoseMonitorSpike(monitor.latest)
}

function togglePause(): void {
  const sessionId = sessions.activeSessionId
  if (!sessionId) return
  if (monitor.paused) {
    void monitor.resume(sessionId)
  } else {
    void monitor.pause(sessionId)
  }
}

function toneTextClass(tone: MonitorTone): string {
  if (tone === 'error') return 'text-error'
  if (tone === 'warning') return 'text-warning'
  return 'text-primary'
}

function toneBgClass(tone: MonitorTone): string {
  if (tone === 'error') return 'bg-error'
  if (tone === 'warning') return 'bg-warning'
  return 'bg-primary'
}


/** Narrower memory segments hide their in-bar label; the tooltip still names them. */
const LABEL_MIN_PCT = 18

const memPercent = computed(() => {
  const mem = monitor.latest?.memory
  return mem && mem.totalBytes > 0 ? Math.round((mem.usedBytes / mem.totalBytes) * 100) : 0
})

const swapPercent = computed(() => {
  const swap = monitor.latest?.swap
  return swap && swap.totalBytes > 0 ? Math.round((swap.usedBytes / swap.totalBytes) * 100) : 0
})

const diskPercent = computed(() => {
  const disk = monitor.latest?.disk
  return disk && disk.totalBytes > 0 ? Math.round((disk.usedBytes / disk.totalBytes) * 100) : 0
})

const memoryBreakdown = computed(() =>
  monitor.latest ? computeMemoryBreakdown(monitor.latest.memory) : null
)

const cpuSamples = computed(() => monitor.history.filter((s) => s.cpuPct !== null))

const cpuSparkline = computed(() =>
  buildSparklineGeometry(
    cpuSamples.value.map((s) => s.cpuPct ?? 0),
    SPARKLINE_W,
    SPARKLINE_H
  )
)

const cpuDeltaLabel = computed(() => {
  const cmp = cpuVsAverage(monitor.history)
  if (!cmp) return ''
  const sign = cmp.deltaPts > 0 ? '+' : ''
  return `${sign}${cmp.deltaPts} pts vs ${formatHistoryWindow(cmp.windowMs)} avg`
})

const hoveredIndex = ref<number | null>(null)

function onSparklineMove(e: PointerEvent): void {
  const coords = cpuSparkline.value.coords
  if (coords.length === 0) return
  const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
  if (rect.width <= 0) return
  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
  hoveredIndex.value = Math.round(ratio * (coords.length - 1))
}

const hoveredCpu = computed(() => {
  if (hoveredIndex.value === null) return null
  const point = cpuSparkline.value.coords[hoveredIndex.value]
  const sample = cpuSamples.value[hoveredIndex.value]
  if (!point || !sample) return null
  const agoSec = Math.max(0, Math.round((now.value - sample.timestamp) / 1000))
  return {
    ...point,
    agoLabel: agoSec <= 1 ? 'now' : `-${agoSec}s`
  }
})

const visibleCores = computed(() => monitor.latest?.cpu?.perCorePct.slice(0, MAX_CORE_BARS) ?? [])
const hiddenCoreCount = computed(() =>
  Math.max(0, (monitor.latest?.cpu?.perCorePct.length ?? 0) - MAX_CORE_BARS)
)

const currentLoadTone = computed(() =>
  loadTone(monitor.latest?.loadAvg[0] ?? 0, monitor.latest?.cpu?.coreCount ?? 1)
)

const sampleAgeLabel = computed(() => {
  if (!monitor.latest) return ''
  const diff = now.value - monitor.latest.timestamp
  return diff < 2500 ? 'just now' : `${formatElapsed(diff)} ago`
})

const hasSpikeAlert = computed(() => {
  const s = monitor.latest
  if (!s) return false
  return (
    (s.cpu?.aggregatePct ?? 0) >= 80 ||
    memPercent.value >= 85 ||
    diskPercent.value >= 90 ||
    currentLoadTone.value !== 'primary'
  )
})

const spikeAlertColor = computed<'error' | 'warning' | 'neutral'>(() => {
  const s = monitor.latest
  if (!s) return 'neutral'
  if ((s.cpu?.aggregatePct ?? 0) >= 90 || memPercent.value >= 95 || diskPercent.value >= 95) {
    return 'error'
  }
  return hasSpikeAlert.value ? 'warning' : 'neutral'
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden">
    <!-- Top Toolbar -->
    <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-muted bg-muted/30 px-3 py-1">
      <div class="flex items-center gap-3 text-xs">
        <div class="flex items-center gap-1.5">
          <span
            class="size-2 shrink-0 rounded-full"
            :class="
              monitor.status === 'error'
                ? 'bg-error'
                : monitor.paused
                  ? 'bg-warning'
                  : monitor.latest
                    ? 'bg-success'
                    : 'bg-primary'
            "
          />
          <span class="font-medium text-default">
            {{
              monitor.status === 'error'
                ? 'Error'
                : monitor.status === 'unsupported'
                  ? 'Unsupported'
                  : monitor.paused
                    ? 'Paused'
                    : monitor.latest
                      ? 'Live'
                      : 'Connecting…'
            }}
          </span>
          <span v-if="sampleAgeLabel" class="text-2xs text-muted tabular-nums">
            · {{ sampleAgeLabel }}
          </span>
        </div>

        <template v-if="monitor.latest">
          <span class="hidden h-3 w-px bg-default/40 sm:inline-block" />
          <FeatureTooltip tooltip-id="monitorLoadAvg">
            <div class="hidden items-center gap-1.5 text-2xs sm:flex">
              <span class="text-muted">Load</span>
              <span class="font-mono font-medium tabular-nums" :class="toneTextClass(currentLoadTone)">
                {{ monitor.latest.loadAvg.map((n) => n.toFixed(2)).join(' / ') }}
              </span>
            </div>
          </FeatureTooltip>
          <span class="hidden h-3 w-px bg-default/40 md:inline-block" />
          <div class="hidden items-center gap-1 text-2xs md:flex">
            <UIcon name="i-lucide-clock" class="size-3.5 text-muted" />
            <span class="text-muted">Up</span>
            <span class="font-mono text-default tabular-nums">{{ formatUptime(monitor.latest.uptimeSec) }}</span>
          </div>
        </template>
      </div>

      <div class="flex items-center gap-1">
        <FeatureTooltip
          v-if="monitor.latest && hasActiveTailForSession"
          tooltip-id="monitorCorrelate"
        >
          <UButton
            label="Correlate Spike + Logs"
            icon="i-lucide-git-compare-arrows"
            :color="hasSpikeAlert ? spikeAlertColor : 'neutral'"
            :variant="hasSpikeAlert ? 'soft' : 'ghost'"
            size="xs"
            data-correlate-spike-logs
            @click="onCorrelateSpike"
          >
            <template v-if="!license.isPro" #trailing><ProBadge /></template>
          </UButton>
        </FeatureTooltip>
        <FeatureTooltip v-if="monitor.latest" tooltip-id="monitorDiagnose">
          <UButton
            label="Diagnose Spike"
            icon="i-lucide-sparkles"
            :color="spikeAlertColor"
            :variant="hasSpikeAlert ? 'soft' : 'ghost'"
            size="xs"
            data-diagnose-spike
            @click="onDiagnoseSpike"
          >
            <template v-if="!license.isPro" #trailing><ProBadge /></template>
          </UButton>
        </FeatureTooltip>
        <UTooltip
          v-if="!license.isPro"
          :text="`Free refreshes every ${FREE_MONITOR_INTERVAL_MS / 1000}s. Upgrade to Pro for faster live polling.`"
        >
          <UButton
            :label="`${FREE_MONITOR_INTERVAL_MS / 1000}s`"
            color="neutral"
            variant="outline"
            size="xs"
            data-monitor-free-interval
            aria-label="Free 30s polling interval, upgrade to Pro for faster refresh"
            @click="upgradeDialog.open('resource_monitor')"
          >
            <template #trailing><ProBadge /></template>
          </UButton>
        </UTooltip>
        <UTooltip v-else text="Polling interval">
          <USelect
            v-model="selectedInterval"
            :items="intervalItems"
            value-key="value"
            size="xs"
            class="w-16"
            aria-label="Polling interval"
            :disabled="!sessions.activeSessionId || sessions.status !== 'connected' || monitor.status === 'unsupported'"
          />
        </UTooltip>
        <UTooltip :text="monitor.paused ? 'Resume monitoring' : 'Pause monitoring'">
          <UButton
            :icon="monitor.paused ? 'i-lucide-play' : 'i-lucide-pause'"
            :color="monitor.paused ? 'primary' : 'neutral'"
            :variant="monitor.paused ? 'soft' : 'ghost'"
            size="xs"
            :aria-label="monitor.paused ? 'Resume monitoring' : 'Pause monitoring'"
            :disabled="!sessions.activeSessionId || monitor.status === 'unsupported'"
            @click="togglePause"
          />
        </UTooltip>
      </div>
    </div>

    <!-- Empty / Error / Loading States -->
    <div
      v-if="monitor.status === 'unsupported'"
      class="flex flex-1 flex-col items-center justify-center gap-2 px-3 py-6 text-center select-none"
    >
      <div class="rounded-full bg-muted/60 p-3 ring-1 ring-default/20">
        <UIcon name="i-lucide-monitor-off" class="size-6 text-muted" />
      </div>
      <p class="text-xs font-semibold text-default">Monitoring unavailable</p>
      <p class="max-w-sm text-2xs text-muted">
        {{ monitor.statusMessage || 'Resource monitoring requires a Linux host with /proc filesystem access.' }}
      </p>
    </div>

    <div
      v-else-if="monitor.status === 'error' && !monitor.latest"
      role="alert"
      class="flex flex-1 flex-col items-center justify-center gap-2 px-3 py-6 text-center select-none"
    >
      <div class="rounded-full bg-error/10 p-3 ring-1 ring-error/25">
        <UIcon name="i-lucide-circle-alert" class="size-6 text-error" />
      </div>
      <p class="text-xs font-semibold text-error">Resource monitoring failed</p>
      <p class="max-w-sm text-2xs text-muted">{{ monitor.statusMessage || 'Unable to collect server metrics.' }}</p>
      <UButton
        label="Retry"
        icon="i-lucide-rotate-cw"
        color="neutral"
        variant="soft"
        size="xs"
        @click="sessions.activeSessionId && monitor.start(sessions.activeSessionId)"
      />
    </div>

    <div
      v-else-if="!monitor.latest"
      class="flex flex-1 flex-col items-center justify-center gap-2 px-3 py-6 text-center select-none"
    >
      <div class="rounded-full bg-muted/60 p-3 ring-1 ring-default/20">
        <UIcon name="i-lucide-activity" class="size-6 text-primary" aria-hidden="true" />
      </div>
      <p class="text-xs font-semibold text-default">Gathering resource samples…</p>
      <p class="text-2xs text-muted">Reading CPU, memory, disk, and active processes from the remote host.</p>
    </div>

    <!-- Main Monitor Dashboard -->
    <div v-else class="@container flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        v-if="monitor.status === 'error'"
        role="alert"
        class="flex shrink-0 items-center justify-between gap-2 border-b border-error/25 bg-error/10 px-3 py-1 text-2xs text-error"
      >
        <div class="flex min-w-0 items-center gap-1.5">
          <UIcon name="i-lucide-circle-alert" class="size-3.5 shrink-0" />
          <span class="truncate">{{ monitor.statusMessage || 'Resource monitoring failed. Showing the last known sample.' }}</span>
        </div>
        <UButton
          label="Retry"
          icon="i-lucide-rotate-cw"
          color="error"
          variant="soft"
          size="xs"
          @click="sessions.activeSessionId && monitor.start(sessions.activeSessionId)"
        />
      </div>
      <div class="grid shrink-0 grid-cols-1 gap-2 px-2.5 py-1.5 @[720px]:grid-cols-3">
        <!-- CPU: the one primary number, with its baseline -->
        <div class="flex min-w-0 flex-col gap-1.5 rounded-md border border-muted bg-muted/20 px-2.5 py-1.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <UIcon name="i-lucide-cpu" class="size-3.5 text-muted" />
              <span class="text-xs font-semibold text-default">CPU</span>
              <UBadge
                v-if="monitor.latest.cpu"
                :label="`${monitor.latest.cpu.coreCount}c`"
                color="neutral"
                variant="soft"
                size="xs"
              />
            </div>
            <span v-if="hoveredCpu" class="font-mono text-2xs text-muted tabular-nums">
              {{ Math.round(hoveredCpu.value) }}% ({{ hoveredCpu.agoLabel }})
            </span>
          </div>

          <div class="flex flex-wrap items-baseline gap-x-2">
            <span
              v-if="monitor.latest.cpu"
              class="text-2xl font-semibold tabular-nums"
              :class="toneTextClass(usageTone(Math.round(monitor.latest.cpu.aggregatePct)))"
            >
              {{ Math.round(monitor.latest.cpu.aggregatePct) }}%
            </span>
            <UBadge v-else label="Sampling…" color="neutral" variant="soft" size="xs" />
            <span v-if="cpuDeltaLabel" class="text-meta text-toned tabular-nums">{{ cpuDeltaLabel }}</span>
          </div>

          <!-- Interactive Area Sparkline & Per-core Utilization -->
          <div class="flex items-center gap-2">
            <div class="relative h-8 min-w-0 flex-1 overflow-hidden rounded bg-default/40 px-1 py-0.5 ring-1 ring-default/20">
              <svg
                v-if="cpuSparkline.linePoints"
                :viewBox="`0 0 ${SPARKLINE_W} ${SPARKLINE_H}`"
                class="h-full w-full cursor-crosshair text-primary"
                preserveAspectRatio="none"
                @pointermove="onSparklineMove"
                @pointerleave="hoveredIndex = null"
              >
                <polygon :points="cpuSparkline.areaPoints" fill="currentColor" fill-opacity="0.12" />
                <!-- 75% = where usageTone turns warning -->
                <line
                  x1="0"
                  :y1="SPARKLINE_H * 0.25"
                  :x2="SPARKLINE_W"
                  :y2="SPARKLINE_H * 0.25"
                  stroke="currentColor"
                  stroke-opacity="0.4"
                  stroke-dasharray="2 2"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
                <polyline
                  vector-effect="non-scaling-stroke"
                  :points="cpuSparkline.linePoints"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linejoin="round"
                  stroke-linecap="round"
                />
                <line
                  v-if="hoveredCpu"
                  :x1="hoveredCpu.x"
                  y1="0"
                  :x2="hoveredCpu.x"
                  :y2="SPARKLINE_H"
                  stroke="currentColor"
                  stroke-opacity="0.35"
                  stroke-dasharray="2 2"
                  stroke-width="1"
                />
                <circle v-if="hoveredCpu" :cx="hoveredCpu.x" :cy="hoveredCpu.y" r="2.5" fill="currentColor" />
              </svg>
              <div v-else class="flex h-full items-center justify-center text-2xs text-muted">
                Collecting CPU history…
              </div>
            </div>

            <div v-if="visibleCores.length > 0" class="flex max-w-[48%] shrink-0 items-end gap-0.5">
              <UTooltip
                v-for="(pct, i) in visibleCores"
                :key="i"
                :text="`Core ${i}: ${Math.round(pct)}%`"
              >
                <div class="h-4 w-1.5 overflow-hidden rounded-xs bg-elevated">
                  <div
                    class="h-full w-full origin-bottom transform-gpu transition-transform duration-500 ease-out motion-reduce:transition-none"
                    :class="toneBgClass(usageTone(pct))"
                    :style="{ transform: `scaleY(${Math.min(1, Math.max(0.08, pct / 100))})` }"
                  />
                </div>
              </UTooltip>
              <span v-if="hiddenCoreCount > 0" class="ml-0.5 text-2xs text-muted tabular-nums">
                +{{ hiddenCoreCount }}
              </span>
            </div>
          </div>
        </div>

        <!-- Memory & Swap Card -->
        <div class="flex min-w-0 flex-col gap-1 rounded-md border border-muted bg-muted/20 px-2.5 py-1.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <UIcon name="i-lucide-memory-stick" class="size-3.5 text-muted" />
              <span class="text-xs font-semibold text-default">Memory</span>
              <HelpTooltip tooltip-id="monitorMemory" />
            </div>
            <div class="flex items-baseline gap-1.5">
              <span class="text-meta text-toned tabular-nums">
                {{ formatBytes(monitor.latest.memory.usedBytes) }} / {{ formatBytes(monitor.latest.memory.totalBytes) }}
              </span>
              <span class="font-mono text-sm font-semibold tabular-nums" :class="toneTextClass(usageTone(memPercent))">
                {{ memPercent }}%
              </span>
            </div>
          </div>

          <!-- Segmented Memory Breakdown Bar: Used and Cache are labeled in place when wide enough, else tooltip only -->
          <template v-if="memoryBreakdown">
            <div class="relative flex h-4 w-full overflow-hidden rounded-full bg-elevated ring-1 ring-default/20">
              <UTooltip :text="`Active used: ${formatBytes(memoryBreakdown.activeBytes)} (${memoryBreakdown.activePct}%)`">
                <div
                  class="flex h-full items-center justify-center overflow-hidden whitespace-nowrap text-2xs font-medium"
                  :class="[toneBgClass(usageTone(memPercent)), toneOnClass(usageTone(memPercent))]"
                  :style="{ width: `${memoryBreakdown.activePct}%` }"
                >
                  <template v-if="memoryBreakdown.activePct >= LABEL_MIN_PCT">Used</template>
                </div>
              </UTooltip>
              <UTooltip :text="`Cached: ${formatBytes(memoryBreakdown.cachedBytes)} (${memoryBreakdown.cachedPct}%)`">
                <div
                  class="flex h-full items-center justify-center overflow-hidden whitespace-nowrap bg-primary/40 text-2xs font-medium text-default"
                  :style="{ width: `${memoryBreakdown.cachedPct}%` }"
                >
                  <template v-if="memoryBreakdown.cachedPct >= LABEL_MIN_PCT">Cache</template>
                </div>
              </UTooltip>
              <UTooltip :text="`Buffers: ${formatBytes(memoryBreakdown.buffersBytes)} (${memoryBreakdown.buffersPct}%)`">
                <div
                  class="h-full bg-primary/20"
                  :style="{ width: `${memoryBreakdown.buffersPct}%` }"
                />
              </UTooltip>
              <span class="pointer-events-none absolute top-0 h-full w-px bg-default/60" style="left: 75%" aria-hidden="true" />
              <span class="pointer-events-none absolute top-0 h-full w-px bg-default/60" style="left: 90%" aria-hidden="true" />
            </div>
            <p class="text-meta text-toned tabular-nums">
              {{ formatBytes(monitor.latest.memory.availableBytes) }} avail
              <template v-if="monitor.latest.swap.totalBytes > 0">
                ·
                <span :title="`Swap: ${formatBytes(monitor.latest.swap.usedBytes)} / ${formatBytes(monitor.latest.swap.totalBytes)}`">
                  swap {{ swapPercent }}%
                </span>
              </template>
            </p>
          </template>
        </div>

        <!-- Storage (/) Card -->
        <div class="flex min-w-0 flex-col gap-1 rounded-md border border-muted bg-muted/20 px-2.5 py-1.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <UIcon name="i-lucide-hard-drive" class="size-3.5 text-muted" />
              <span class="text-xs font-semibold text-default">Storage</span>
              <UBadge label="/" color="neutral" variant="soft" size="xs" />
            </div>
            <span
              v-if="monitor.latest.disk"
              class="font-mono text-sm font-semibold tabular-nums"
              :class="toneTextClass(usageTone(diskPercent))"
            >
              {{ diskPercent }}%
            </span>
          </div>

          <template v-if="monitor.latest.disk">
            <div class="relative">
              <UProgress :model-value="diskPercent" :color="usageTone(diskPercent)" size="xs" />
              <span class="pointer-events-none absolute top-0 h-full w-px bg-default/60" style="left: 75%" aria-hidden="true" />
              <span class="pointer-events-none absolute top-0 h-full w-px bg-default/60" style="left: 90%" aria-hidden="true" />
            </div>
            <div class="flex items-center justify-between text-meta text-toned tabular-nums">
              <span>
                {{ formatBytes(monitor.latest.disk.usedBytes) }} / {{ formatBytes(monitor.latest.disk.totalBytes) }}
              </span>
              <span class="text-default">{{ formatBytes(monitor.latest.disk.availableBytes) }} free</span>
            </div>
          </template>
          <p v-else class="text-meta text-toned">Disk usage unavailable on this host</p>
        </div>
      </div>

      <ProcessTable v-if="license.isPro" class="min-h-0 flex-1 border-t border-muted" />
      <div
        v-else
        class="relative min-h-0 flex-1 overflow-hidden border-t border-muted"
        data-monitor-pro-blur
      >
        <div
          aria-hidden="true"
          class="pointer-events-none flex h-full flex-col select-none blur-[4px] opacity-60"
        >
          <div class="flex items-center gap-3 border-b border-muted bg-muted/40 px-3 py-1.5 text-2xs font-medium text-muted">
            <span class="w-14">PID</span>
            <span class="flex-1">Process</span>
            <span class="w-14 text-right">CPU</span>
            <span class="w-14 text-right">RAM</span>
            <span class="w-16 text-right">RSS</span>
          </div>
          <div class="flex flex-col divide-y divide-muted/60">
            <div
              v-for="row in PREVIEW_PROCESS_ROWS"
              :key="row.pid"
              class="flex items-center gap-3 px-3 py-2 font-mono text-xs text-default"
            >
              <span class="w-14 text-muted tabular-nums">{{ row.pid }}</span>
              <span class="flex-1 truncate">{{ row.name }}</span>
              <span class="w-14 text-right tabular-nums">{{ row.cpu }}</span>
              <span class="w-14 text-right tabular-nums">{{ row.mem }}</span>
              <span class="w-16 text-right text-muted tabular-nums">{{ row.rss }}</span>
            </div>
          </div>
        </div>
        <div class="absolute inset-0 flex items-center justify-center bg-default/45 p-4 backdrop-blur-[1px]">
          <div class="flex max-w-sm flex-col items-center gap-2 rounded-lg border border-default bg-default/95 px-4 py-3 text-center shadow-sm">
            <div class="flex items-center gap-1.5 text-xs font-semibold text-highlighted">
              <UIcon name="i-lucide-crown" class="size-4 text-warning" aria-hidden="true" />
              <span>Upgrade to Pro to view process details</span>
            </div>
            <p class="text-2xs text-muted">
              Free refreshes CPU, Memory, and Storage every 30s. Pro unlocks live 1s to 10s polling, top processes, and spike diagnostics.
            </p>
            <UButton
              size="xs"
              color="primary"
              icon="i-lucide-crown"
              data-monitor-upgrade-btn
              @click="upgradeDialog.open('resource_monitor')"
            >
              Upgrade to Pro
            </UButton>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
