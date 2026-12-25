import type { MonitorProcessSample, MonitorSample } from '@shared/contract'

export type MonitorTone = 'primary' | 'warning' | 'error'
export type ProcessSortKey = 'name' | 'pid' | 'user' | 'cpuPct' | 'memPct' | 'rssBytes'
export type SortDirection = 'asc' | 'desc'

export interface SparklinePoint {
  x: number
  y: number
  value: number
  index: number
}

export interface SparklineGeometry {
  linePoints: string
  areaPoints: string
  coords: SparklinePoint[]
}

export interface MemoryBreakdown {
  activeBytes: number
  buffersBytes: number
  cachedBytes: number
  availableBytes: number
  activePct: number
  buffersPct: number
  cachedPct: number
  availablePct: number
}

/** Maps a 0–100 usage percentage to a semantic status tone. */
export function usageTone(pct: number): MonitorTone {
  if (pct >= 90) return 'error'
  if (pct >= 75) return 'warning'
  return 'primary'
}

/** Maps 1-minute load average relative to core count to a semantic status tone. */
export function loadTone(load1m: number, coreCount: number): MonitorTone {
  const cores = Math.max(1, coreCount)
  if (load1m >= cores * 1.5) return 'error'
  if (load1m >= cores) return 'warning'
  return 'primary'
}

/** Builds SVG polyline, closed area polygon, and point coordinates for a 0–100 series. */
export function buildSparklineGeometry(
  values: number[],
  width: number,
  height: number
): SparklineGeometry {
  if (values.length < 2 || width <= 0 || height <= 0) {
    return { linePoints: '', areaPoints: '', coords: [] }
  }
  const step = width / (values.length - 1)
  const coords: SparklinePoint[] = values.map((raw, index) => {
    const value = Math.min(100, Math.max(0, raw))
    const x = Number((index * step).toFixed(1))
    const y = Number((height - (value / 100) * height).toFixed(1))
    return { x, y, value, index }
  })
  const linePoints = coords.map((p) => `${p.x},${p.y}`).join(' ')
  const areaPoints = `0,${height} ${linePoints} ${width},${height}`
  return { linePoints, areaPoints, coords }
}

/** Splits `/proc/meminfo` fields into non-overlapping segments for stacked bar display. */
export function computeMemoryBreakdown(memory: MonitorSample['memory']): MemoryBreakdown {
  const total = Math.max(0, memory.totalBytes)
  if (total === 0) {
    return {
      activeBytes: 0,
      buffersBytes: 0,
      cachedBytes: 0,
      availableBytes: 0,
      activePct: 0,
      buffersPct: 0,
      cachedPct: 0,
      availablePct: 0
    }
  }
  const availableBytes = Math.min(total, Math.max(0, memory.availableBytes))
  const usedBytes = Math.min(total, Math.max(0, memory.usedBytes))
  // Active memory excludes reclaimable buffers/cached; clamp so segments never exceed total.
  const buffersBytes = Math.min(total - usedBytes, Math.max(0, memory.buffersBytes))
  const cachedBytes = Math.min(total - usedBytes - buffersBytes, Math.max(0, memory.cachedBytes))
  const freeRemainder = Math.max(0, total - usedBytes - buffersBytes - cachedBytes)

  const toPct = (bytes: number): number => Number(((bytes / total) * 100).toFixed(1))
  return {
    activeBytes: usedBytes,
    buffersBytes,
    cachedBytes,
    availableBytes: Math.max(availableBytes, freeRemainder),
    activePct: toPct(usedBytes),
    buffersPct: toPct(buffersBytes),
    cachedPct: toPct(cachedBytes),
    availablePct: toPct(freeRemainder)
  }
}

export function formatCommandArgs(name: string, cmdline?: string): string {
  const trimmed = cmdline?.trim() ?? ''
  if (!trimmed || trimmed === name) {
    return ''
  }
  if (trimmed.startsWith(`${name}:`)) {
    return trimmed.slice(name.length + 1).trim()
  }
  const spaceIdx = trimmed.search(/\s/)
  if (spaceIdx === -1) {
    return trimmed
  }
  const first = trimmed.slice(0, spaceIdx)
  const withoutDash = first.startsWith('-') ? first.slice(1) : first
  const segments = withoutDash.split('/').filter((s) => s.length > 0)
  const base = (segments.length > 0 ? segments[segments.length - 1] : withoutDash).replace(/:+$/, '')
  if (base === name) {
    return trimmed.slice(spaceIdx + 1).trim()
  }
  return trimmed
}

export function resolveMemPct(proc: MonitorProcessSample, totalMemBytes: number): number | null {
  if (proc.memPct !== undefined && proc.memPct !== null) {
    return proc.memPct
  }
  if (totalMemBytes > 0) {
    return Math.min(100, (proc.rssBytes / totalMemBytes) * 100)
  }
  return null
}

export function filterAndSortProcesses(
  processes: MonitorProcessSample[],
  query: string,
  sortKey: ProcessSortKey,
  sortDir: SortDirection,
  totalMemBytes: number = 0
): MonitorProcessSample[] {
  const needle = query.trim().toLowerCase()
  const filtered = needle
    ? processes.filter(
        (p) =>
          p.name.toLowerCase().includes(needle) ||
          String(p.pid).includes(needle) ||
          (p.user?.toLowerCase().includes(needle) ?? false) ||
          (p.cmdline?.toLowerCase().includes(needle) ?? false)
      )
    : processes

  const dir = sortDir === 'asc' ? 1 : -1
  return [...filtered].sort((a, b) => {
    if (sortKey === 'name') {
      return a.name.localeCompare(b.name) * dir
    }
    if (sortKey === 'user') {
      return (a.user ?? '').localeCompare(b.user ?? '') * dir || a.pid - b.pid
    }
    if (sortKey === 'pid') {
      return (a.pid - b.pid) * dir
    }
    if (sortKey === 'memPct') {
      const av = resolveMemPct(a, totalMemBytes) ?? -1
      const bv = resolveMemPct(b, totalMemBytes) ?? -1
      return (av - bv) * dir || (a.rssBytes - b.rssBytes) * dir
    }
    const av = sortKey === 'cpuPct' ? (a.cpuPct ?? -1) : a.rssBytes
    const bv = sortKey === 'cpuPct' ? (b.cpuPct ?? -1) : b.rssBytes
    return (av - bv) * dir
  })
}

/** Latest CPU sample vs the average of the earlier non-null samples; null until there is something to compare. */
export function cpuVsAverage(
  history: { timestamp: number; cpuPct: number | null }[]
): { deltaPts: number; windowMs: number } | null {
  const last = history[history.length - 1]
  if (!last || last.cpuPct === null) return null
  const earlier = history.slice(0, -1).filter((s) => s.cpuPct !== null)
  if (earlier.length === 0) return null
  const avg = earlier.reduce((sum, s) => sum + (s.cpuPct as number), 0) / earlier.length
  return { deltaPts: Math.round(last.cpuPct - avg), windowMs: last.timestamp - earlier[0].timestamp }
}

/** "45s" under a minute, "3m" after. */
export function formatHistoryWindow(ms: number): string {
  const s = ms / 1000
  return s < 60 ? `${Math.round(s)}s` : `${Math.round(s / 60)}m`
}

/** Text color for a label on a solid tone fill; amber and red (red-500 is only ~3.8:1 with white) take dark text. */
export function toneOnClass(tone: MonitorTone): string {
  return tone === 'primary' ? 'text-inverted' : 'text-neutral-950'
}
