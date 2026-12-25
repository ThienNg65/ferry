/**
 * Pure parsers for the Monitor tick command's output — no Node/host
 * imports so everything here is unit-testable without a server (the
 * regQuery.ts/keyboardInteractive.ts precedent).
 *
 * The tick command concatenates /proc/stat, /proc/meminfo, /proc/loadavg and
 * /proc/uptime separated by a `@@@` marker line; each section parser is
 * tolerant of garbage and returns null/[] so MonitorManager can distinguish
 * "not Linux / no procfs" from a transient failure.
 */

import type { MonitorProcessSample, MonitorSample } from '../../shared/contract'

/** Marker line the tick command echoes between /proc sections. */
export const SECTION_MARKER = '@@@'

/** Cumulative CPU times for one /proc/stat `cpu*` row. */
export interface CpuTimes {
  /** 'cpu' for the aggregate row, 'cpu0'/'cpu1'/... per core. */
  label: string
  /** idle + iowait — time the core did no useful work. */
  idle: number
  /** Sum of every column — the full time base for percentage deltas. */
  total: number
}

/** Memory + swap figures parsed from /proc/meminfo. */
export type MemInfo = MonitorSample['memory'] & { swap: MonitorSample['swap'] }

/**
 * Splits the combined tick output into exactly `count` section strings —
 * missing trailing sections come back as empty strings rather than being
 * absent.
 */
export function splitSections(output: string, count: number, marker: string = SECTION_MARKER): string[] {
  const parts = output.split(new RegExp(`^${marker}\\s*$`, 'm')).map((s) => s.trim())
  while (parts.length < count) {
    parts.push('')
  }
  return parts.slice(0, count)
}

/**
 * Parses /proc/stat's `cpu*` rows into cumulative times. Index 0 is the
 * aggregate `cpu` row, the rest are per-core in order. Returns [] when no cpu
 * row is present (no procfs — the "unsupported" signal).
 */
export function parseProcStat(text: string): CpuTimes[] {
  const rows: CpuTimes[] = []
  for (const line of text.split('\n')) {
    const match = /^(cpu\d*)\s+(.*)$/.exec(line.trim())
    if (!match) {
      continue
    }
    const fields = match[2].split(/\s+/).map(Number)
    if (fields.length < 4 || fields.some((n) => !Number.isFinite(n))) {
      continue
    }
    // Columns: user nice system idle [iowait irq softirq steal guest guest_nice]
    // Linux proc(5): guest and guest_nice are already included in user and nice, so sum only the first 8 columns.
    const idle = fields[3] + (fields[4] ?? 0)
    const total = fields.slice(0, 8).reduce((sum, n) => sum + n, 0)
    rows.push({ label: match[1], idle, total })
  }
  // The aggregate 'cpu' row always sorts before 'cpu0' in real /proc/stat, but
  // don't rely on it — put it first explicitly.
  rows.sort((a, b) => {
    if (a.label === 'cpu') {
      return -1
    }
    if (b.label === 'cpu') {
      return 1
    }
    return Number(a.label.slice(3)) - Number(b.label.slice(3))
  })
  return rows
}

/**
 * Computes busy percentages from two consecutive /proc/stat readings.
 * Returns null when the readings aren't comparable (core count changed —
 * CPU hotplug — or a zero total delta).
 */
export function cpuPercentages(
  prev: CpuTimes[],
  curr: CpuTimes[]
): { aggregatePct: number; perCorePct: number[] } | null {
  if (prev.length === 0 || prev.length !== curr.length) {
    return null
  }
  const pct = (p: CpuTimes, c: CpuTimes): number | null => {
    const totalDelta = c.total - p.total
    if (totalDelta <= 0) {
      return null
    }
    const idleDelta = c.idle - p.idle
    const busy = ((totalDelta - idleDelta) / totalDelta) * 100
    return Math.min(100, Math.max(0, busy))
  }
  const aggregatePct = pct(prev[0], curr[0])
  if (aggregatePct === null) {
    return null
  }
  const perCorePct: number[] = []
  for (let i = 1; i < curr.length; i++) {
    const core = pct(prev[i], curr[i])
    perCorePct.push(core === null ? 0 : Math.round(core * 10) / 10)
  }
  return { aggregatePct: Math.round(aggregatePct * 10) / 10, perCorePct }
}

const KB = 1024

function meminfoValueKb(lines: Map<string, number>, key: string): number | null {
  const value = lines.get(key)
  if (value === undefined) {
    return null
  }
  return value
}

/**
 * Parses /proc/meminfo (kB values → bytes). Falls back to
 * MemFree + Buffers + Cached when MemAvailable is missing (pre-3.14 kernels).
 * Returns null when the section is unparseable.
 */
export function parseMeminfo(text: string): MemInfo | null {
  const lines = new Map<string, number>()
  for (const line of text.split('\n')) {
    const match = /^(\w+):\s+(\d+)\s*kB?\s*$/.exec(line.trim())
    if (match) {
      lines.set(match[1], Number(match[2]))
    }
  }
  const totalKb = meminfoValueKb(lines, 'MemTotal')
  const freeKb = meminfoValueKb(lines, 'MemFree')
  if (totalKb === null || freeKb === null || totalKb <= 0) {
    return null
  }
  const buffersKb = meminfoValueKb(lines, 'Buffers') ?? 0
  const cachedKb = meminfoValueKb(lines, 'Cached') ?? 0
  const availableKb = meminfoValueKb(lines, 'MemAvailable') ?? freeKb + buffersKb + cachedKb
  const swapTotalKb = meminfoValueKb(lines, 'SwapTotal') ?? 0
  const swapFreeKb = meminfoValueKb(lines, 'SwapFree') ?? 0
  return {
    totalBytes: totalKb * KB,
    usedBytes: Math.max(0, (totalKb - availableKb) * KB),
    availableBytes: availableKb * KB,
    buffersBytes: buffersKb * KB,
    cachedBytes: cachedKb * KB,
    swap: {
      totalBytes: swapTotalKb * KB,
      usedBytes: Math.max(0, (swapTotalKb - swapFreeKb) * KB)
    }
  }
}

/** Parses /proc/loadavg's first three fields. Returns null on garbage. */
export function parseLoadAvg(text: string): [number, number, number] | null {
  const fields = text.trim().split(/\s+/).slice(0, 3).map(Number)
  if (fields.length < 3 || fields.some((n) => !Number.isFinite(n))) {
    return null
  }
  return [fields[0], fields[1], fields[2]]
}

/** Parses /proc/uptime's first field (seconds since boot). Returns null on garbage. */
export function parseUptime(text: string): number | null {
  const first = text.trim().split(/\s+/)[0]
  if (!first) {
    return null
  }
  const value = Number(first)
  if (!Number.isFinite(value) || value < 0) {
    return null
  }
  return value
}

/** Filesystem usage figures parsed from `df -Pk` (and optional `df -Pi`). */
export interface DiskUsage {
  totalBytes: number
  usedBytes: number
  availableBytes: number
  mountPoint?: string
  inodesTotal?: number
  inodesUsed?: number
  inodesAvailable?: number
}

/** Parses `df -Pi`'s inode columns (`Inodes`, `IUsed`, `IFree`). Returns null if unavailable or unsupported. */
export function parseInodeUsage(text: string): {
  inodesTotal: number
  inodesUsed: number
  inodesAvailable: number
} | null {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  if (lines.length < 2) {
    return null
  }
  const tokens = lines.slice(1).join(' ').split(/\s+/)
  if (tokens.length < 5) {
    return null
  }
  const total = Number(tokens[tokens.length - 5])
  const used = Number(tokens[tokens.length - 4])
  const available = Number(tokens[tokens.length - 3])
  if (![total, used, available].every(Number.isFinite) || total <= 0) {
    return null
  }
  return { inodesTotal: total, inodesUsed: used, inodesAvailable: available }
}

/**
 * Parses `df -Pk`'s output (POSIX format, 1024-byte blocks — stable across
 * GNU coreutils and BusyBox) plus optional `df -Pi` inode output.
 */
export function parseDiskUsage(text: string, dfPiText?: string): DiskUsage | null {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  if (lines.length < 2) {
    return null
  }
  const tokens = lines.slice(1).join(' ').split(/\s+/)
  if (tokens.length < 5) {
    return null
  }
  const totalKb = Number(tokens[tokens.length - 5])
  const usedKb = Number(tokens[tokens.length - 4])
  const availableKb = Number(tokens[tokens.length - 3])
  const mountPoint = tokens[tokens.length - 1]
  if (![totalKb, usedKb, availableKb].every(Number.isFinite) || totalKb <= 0) {
    return null
  }
  const inodes = dfPiText ? parseInodeUsage(dfPiText) : null
  return {
    totalBytes: totalKb * KB,
    usedBytes: usedKb * KB,
    availableBytes: availableKb * KB,
    ...(mountPoint ? { mountPoint } : {}),
    ...(inodes ?? {})
  }
}

/** Marker prefixing each per-process cmdline record (`@C@<pid>\t<cmdline>`). */
export const CMDLINE_MARKER = '@C@'

/** Parses batched `@C@<pid>\t<cmdline>` records into a map of pid -> trimmed cmdline. */
export function parseProcessCmdlines(text: string): Map<number, string> {
  const map = new Map<number, string>()
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line.startsWith(CMDLINE_MARKER)) continue
    const body = line.slice(CMDLINE_MARKER.length)
    const tabIdx = body.indexOf('\t')
    if (tabIdx <= 0) continue
    const pid = Number(body.slice(0, tabIdx).trim())
    const cmdline = body.slice(tabIdx + 1).replace(/\s+/g, ' ').trim().slice(0, 180)
    if (Number.isInteger(pid) && pid > 0 && cmdline) {
      map.set(pid, cmdline)
    }
  }
  return map
}

/** Marker prefixing each per-process record, followed by the raw /proc/[pid]/stat line. */
export const PROCESS_MARKER = '@P@'

/** Raw per-process figures parsed straight from one /proc/[pid]/stat line. */
export interface ProcessSnapshot {
  pid: number
  /** comm — process name, parsed via the first '(' / last ')' to tolerate spaces/parens in the name itself. */
  comm: string
  utime: number
  stime: number
  /** RSS in pages; convert using the remote host's base page size. */
  rssPages: number
}

/**
 * Fallback for minimal remote systems where `getconf PAGE_SIZE` is unavailable.
 * This preserves Ferry's previous 4 KiB assumption; non-4-KiB hosts need getconf
 * to report their actual base page size.
 */
export const DEFAULT_PAGE_SIZE_BYTES = 4096

/**
 * Parses the positive integer byte count returned by `getconf PAGE_SIZE`.
 * Invalid or missing output returns null so callers can apply an explicit fallback.
 */
export function parsePageSizeBytes(text: string): number | null {
  const value = text.trim()
  if (!/^\d+$/.test(value)) {
    return null
  }
  const pageSizeBytes = Number(value)
  if (!Number.isSafeInteger(pageSizeBytes) || pageSizeBytes <= 0) {
    return null
  }
  return pageSizeBytes
}

/** Uses the documented 4 KiB fallback when remote page-size discovery is unavailable. */
export function resolvePageSizeBytes(text: string): number {
  return parsePageSizeBytes(text) ?? DEFAULT_PAGE_SIZE_BYTES
}

/**
 * Parses the @P@-delimited process-stat dump into one entry per pid. Skips
 * any record whose /proc/[pid]/stat line is missing, malformed, or too short
 * (minimal busybox stat, or a pid that raced away between listing and read)
 * rather than throwing.
 */
export function parseProcessSnapshot(text: string, marker: string = PROCESS_MARKER): ProcessSnapshot[] {
  const snapshots: ProcessSnapshot[] = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim().startsWith(marker)) {
      continue
    }
    const statLine = (lines[i + 1] ?? '').trim()
    const open = statLine.indexOf('(')
    const close = statLine.lastIndexOf(')')
    if (open === -1 || close === -1 || close < open) {
      continue
    }
    const pid = Number(statLine.slice(0, open).trim())
    const comm = statLine.slice(open + 1, close)
    // Fields after "pid (comm) " start at stat's field 3 (state) as index 0:
    // utime is field 14 -> index 11, stime is field 15 -> index 12, rss is field 24 -> index 21.
    const rest = statLine.slice(close + 1).trim().split(/\s+/)
    if (!Number.isFinite(pid) || rest.length < 22) {
      continue
    }
    const utime = Number(rest[11])
    const stime = Number(rest[12])
    const rssPages = Number(rest[21])
    if (![utime, stime, rssPages].every(Number.isFinite)) {
      continue
    }
    snapshots.push({ pid, comm, utime, stime, rssPages })
  }
  return snapshots
}

/** One process's resolved figures for a single Monitor tick — mirrors {@link MonitorProcessSample}. */
export type ProcessSample = MonitorProcessSample

/**
 * Computes each process's CPU% by reusing the SAME aggregate 'cpu' row total
 * delta that {@link cpuPercentages} already computes as the denominator:
 * `cpuPct = ((utimeDelta + stimeDelta) / aggregateTotalDelta) * 100`. This
 * needs no CLK_TCK/HZ constant and no wall-clock elapsed time — utime/stime
 * and /proc/stat's aggregate row are measured in the same tick units on the
 * same machine, so the ratio is unit-independent — and it keeps per-process
 * % directly comparable to/summable against the aggregate % already shown
 * (100 = all cores fully busy for the interval). Returns `cpuPct: null` for
 * a pid with no prior sample yet (new process, or the first tick overall).
 */
export function processCpuPercentages(
  prev: Map<number, ProcessSnapshot> | null,
  curr: ProcessSnapshot[],
  aggregateTotalDelta: number | null,
  pageSizeBytes: number = DEFAULT_PAGE_SIZE_BYTES
): ProcessSample[] {
  return curr.map((snap) => {
    const name = snap.comm
    const rssBytes = snap.rssPages * pageSizeBytes
    const prevSnap = prev?.get(snap.pid)
    if (!prevSnap || aggregateTotalDelta === null || aggregateTotalDelta <= 0) {
      return { pid: snap.pid, name, rssBytes, cpuPct: null }
    }
    const busyDelta = snap.utime + snap.stime - (prevSnap.utime + prevSnap.stime)
    const cpuPct = Math.max(0, (busyDelta / aggregateTotalDelta) * 100)
    return { pid: snap.pid, name, rssBytes, cpuPct: Math.round(cpuPct * 10) / 10 }
  })
}

/** Result of capping the process list before transmission. */
export interface CappedProcesses {
  processes: ProcessSample[]
  /** Full count before capping, so the UI can show "showing top N of M". */
  totalCount: number
}

/**
 * Bounds the transmitted process list — collection always walks every pid;
 * this only bounds the IPC payload against pathological process counts
 * (e.g. a fork bomb).
 */
export const MAX_PROCESSES = 200

/**
 * Sorts by a combined 0–100-scale score (cpuPct + rss-as-%-of-total-memory)
 * so neither a CPU-heavy nor a memory-heavy process is systematically
 * excluded from the transmitted top-N, then slices to `max`.
 */
export function parseRssToBytes(token: string): number {
  const match = /^(\d+(?:\.\d+)?)([kmgb])?$/i.exec(token.trim())
  if (!match) {
    return 0
  }
  const value = Number(match[1])
  if (!Number.isFinite(value) || value < 0) {
    return 0
  }
  const suffix = (match[2] ?? 'k').toLowerCase()
  const multiplier =
    suffix === 'g'
      ? 1024 * 1024 * 1024
      : suffix === 'm'
        ? 1024 * 1024
        : suffix === 'b'
          ? 1
          : 1024
  return Math.round(value * multiplier)
}

export function deriveProcessName(args: string): string {
  const trimmed = args.trim()
  if (!trimmed) {
    return 'unknown'
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed
  }
  const first = trimmed.split(/\s+/)[0]
  const withoutDash = first.startsWith('-') ? first.slice(1) : first
  const segments = withoutDash.split('/').filter((s) => s.length > 0)
  const base = segments.length > 0 ? segments[segments.length - 1] : withoutDash
  const cleaned = base.replace(/:+$/, '')
  return cleaned || first
}

function findHeaderIndex(headers: string[], candidates: string[]): number {
  return headers.findIndex((h) => candidates.includes(h))
}

function splitTokensWithTail(line: string, tokenCount: number): { tokens: string[]; tail: string } | null {
  const tokens: string[] = []
  let idx = 0
  const len = line.length
  while (tokens.length < tokenCount) {
    while (idx < len && /\s/.test(line[idx])) idx++
    if (idx >= len) return null
    const start = idx
    while (idx < len && !/\s/.test(line[idx])) idx++
    tokens.push(line.slice(start, idx))
  }
  while (idx < len && /\s/.test(line[idx])) idx++
  const tail = line.slice(idx).trim()
  if (!tail) return null
  return { tokens, tail }
}

const SELF_PROBE_RE = /(?:^|\s)ps\s+(?:-ww\s+)?(?:-[eA]?o\s+pid,user)|cat \/proc\/stat 2>\/dev\/null; echo @@@/

export function parsePsOutput(text: string, memTotalBytes: number = 0): ProcessSample[] {
  const lines = text.split('\n')
  let headerIdx = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim().length > 0) {
      headerIdx = i
      break
    }
  }
  if (headerIdx === -1) {
    return []
  }
  const headers = lines[headerIdx].trim().split(/\s+/).map((h) => h.toUpperCase())
  const pidIdx = findHeaderIndex(headers, ['PID'])
  const userIdx = findHeaderIndex(headers, ['USER', 'UNAME', 'RUSER', 'EUSER'])
  const cpuIdx = findHeaderIndex(headers, ['%CPU', 'CPU', 'PCPU'])
  const memIdx = findHeaderIndex(headers, ['%MEM', 'MEM', 'PMEM'])
  const rssIdx = findHeaderIndex(headers, ['RSS', 'RES'])
  const cmdIdx = findHeaderIndex(headers, ['COMMAND', 'ARGS', 'CMD'])
  if (pidIdx < 0 || cmdIdx < 0 || cmdIdx !== headers.length - 1) {
    return []
  }

  const samples: ProcessSample[] = []
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i].trimStart()
    if (!line) continue
    const parsed = splitTokensWithTail(line, cmdIdx)
    if (!parsed) continue
    const { tokens, tail } = parsed
    const pidToken = tokens[pidIdx]
    if (!/^[1-9]\d*$/.test(pidToken)) continue
    const pid = Number(pidToken)
    if (!Number.isSafeInteger(pid)) continue

    const cmdline = tail.slice(0, 512)
    if (SELF_PROBE_RE.test(cmdline)) {
      continue
    }

    const user = userIdx >= 0 ? tokens[userIdx] : undefined
    let cpuPct: number | null = null
    if (cpuIdx >= 0) {
      const cpuVal = Number(tokens[cpuIdx].replace(',', '.'))
      if (Number.isFinite(cpuVal) && cpuVal >= 0) {
        cpuPct = Math.round(cpuVal * 10) / 10
      }
    }
    const rssBytes = rssIdx >= 0 ? parseRssToBytes(tokens[rssIdx]) : 0
    let memPct: number | null = null
    if (memIdx >= 0) {
      const memVal = Number(tokens[memIdx].replace(',', '.'))
      if (Number.isFinite(memVal) && memVal >= 0) {
        memPct = Math.round(memVal * 10) / 10
      }
    } else if (memTotalBytes > 0 && rssBytes > 0) {
      memPct = Math.min(100, Math.round((rssBytes / memTotalBytes) * 1000) / 10)
    }

    samples.push({
      pid,
      name: deriveProcessName(cmdline),
      ...(user ? { user } : {}),
      cmdline,
      cpuPct,
      memPct,
      rssBytes
    })
  }
  return samples
}

export function capProcesses(
  samples: ProcessSample[],
  memTotalBytes: number,
  max: number = MAX_PROCESSES
): CappedProcesses {
  const score = (s: ProcessSample): number => {
    const memScore = s.memPct != null ? s.memPct : memTotalBytes > 0 ? (s.rssBytes / memTotalBytes) * 100 : 0
    return (s.cpuPct ?? 0) + memScore
  }
  const sorted = [...samples].sort(
    (a, b) => score(b) - score(a) || (b.cpuPct ?? -1) - (a.cpuPct ?? -1) || b.rssBytes - a.rssBytes || a.pid - b.pid
  )
  return { processes: sorted.slice(0, max), totalCount: samples.length }
}
