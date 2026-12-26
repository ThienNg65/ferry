import { host } from '../host/host'
import { SessionManager } from '../ssh/SessionManager'
import { shellEscape } from '../ssh/shellEscape'
import { SshError } from '../ssh/errors'
import {
  DEFAULT_PAGE_SIZE_BYTES,
  MAX_PROCESSES,
  PROCESS_MARKER,
  capProcesses,
  cpuPercentages,
  parseDiskUsage,
  parseLoadAvg,
  parseMeminfo,
  parseProcessCmdlines,
  parseProcessSnapshot,
  parseProcStat,
  parsePsOutput,
  parseUptime,
  processCpuPercentages,
  resolvePageSizeBytes,
  splitSections,
  type CpuTimes,
  type ProcessSnapshot
} from './procParse'
import {
  EVENT_CHANNELS,
  type MonitorProcessSignal,
  type MonitorSample,
  type MonitorStatusEvent
} from '../../shared/contract'

/** Default/clamped bounds for the polling interval — an IPC-sourced numeric field must never be trusted as-is (see TailManager's sanitizeHistoryLines). */
const DEFAULT_INTERVAL_MS = 2000
const MIN_INTERVAL_MS = 1000
const MAX_INTERVAL_MS = 30_000
/** Consecutive failed ticks (after a previously-working loop) before giving up. */
const MAX_CONSECUTIVE_FAILURES = 3
/** Per-tick exec timeout — generous but bounded so a hung shell can't wedge the loop. */
const TICK_TIMEOUT_MS = 10_000

const TICK_SECTION_COUNT = 8
const INITIAL_TICK_SECTION_COUNT = TICK_SECTION_COUNT + 1
const SUMMARY_TICK_SECTION_COUNT = 6
const TICK_MAX_OUTPUT_BYTES = 2 * 1024 * 1024
const TERM_FOLLOWUP_REFRESH_MS = 450
const MAX_PID = 4_194_304
const KILL_TIMEOUT_MS = 10_000
const CMDLINE_ENRICH_TOP_N = 15
const CMDLINE_TIMEOUT_MS = 2_000

const PROC_STAT_DELTA_COMMAND =
  '[ -r /proc/stat ] && { for d in /proc/[0-9]*; do p=${d#/proc/}; if IFS= read -r s < "$d/stat" 2>/dev/null; then printf "@P@%s\\n%s\\n" "$p" "$s"; fi; done; } || true'

const PORTABLE_PROCESS_COMMAND =
  'ps -ww -eo pid,user:32,%cpu,%mem,rss,args --sort=-%cpu 2>/dev/null || ' +
  'ps -ww -Ao pid,user,%cpu,%mem,rss,args 2>/dev/null || ' +
  'ps -Ao pid,user,%cpu,%mem,args 2>/dev/null || ' +
  'ps -o pid,user,rss,args 2>/dev/null || ' +
  'ps -o pid,user,args 2>/dev/null || ' +
  '{ for d in /proc/[0-9]*; do p=${d#/proc/}; if IFS= read -r s < "$d/stat" 2>/dev/null; then printf "@P@%s\\n%s\\n" "$p" "$s"; fi; done; }'

const SUMMARY_TICK_COMMAND =
  `/bin/sh -c ${shellEscape(
    'cat /proc/stat 2>/dev/null; echo @@@; cat /proc/meminfo 2>/dev/null; echo @@@; ' +
    'cat /proc/loadavg 2>/dev/null; echo @@@; cat /proc/uptime 2>/dev/null; echo @@@; ' +
    'df -Pk / 2>/dev/null; echo @@@; ' +
    'df -Pi / 2>/dev/null || true'
  )}`

const TICK_COMMAND =
  `/bin/sh -c ${shellEscape(
    'LC_ALL=C; export LC_ALL; ' +
    'cat /proc/stat 2>/dev/null; echo @@@; cat /proc/meminfo 2>/dev/null; echo @@@; ' +
    'cat /proc/loadavg 2>/dev/null; echo @@@; cat /proc/uptime 2>/dev/null; echo @@@; ' +
    'df -Pk / 2>/dev/null; echo @@@; ' +
    'df -Pi / 2>/dev/null || true; echo @@@; ' +
    PORTABLE_PROCESS_COMMAND + '; echo @@@; ' +
    PROC_STAT_DELTA_COMMAND
  )}`

const INITIAL_TICK_COMMAND =
  `/bin/sh -c ${shellEscape(
    'LC_ALL=C; export LC_ALL; ' +
    'cat /proc/stat 2>/dev/null; echo @@@; cat /proc/meminfo 2>/dev/null; echo @@@; ' +
    'cat /proc/loadavg 2>/dev/null; echo @@@; cat /proc/uptime 2>/dev/null; echo @@@; ' +
    'df -Pk / 2>/dev/null; echo @@@; ' +
    'df -Pi / 2>/dev/null || true; echo @@@; ' +
    PORTABLE_PROCESS_COMMAND + '; echo @@@; ' +
    PROC_STAT_DELTA_COMMAND + '; ' +
    'echo @@@; getconf PAGE_SIZE 2>/dev/null || true'
  )}`

function clampMaxProcesses(value: number | undefined): number {
  if (value === undefined) {
    return MAX_PROCESSES
  }
  const n = Math.trunc(Number(value))
  if (!Number.isFinite(n) || n <= 0) {
    return MAX_PROCESSES
  }
  return Math.min(n, MAX_PROCESSES)
}

export function sanitizeIntervalMs(value: number | undefined): number {
  if (value === undefined) {
    return DEFAULT_INTERVAL_MS
  }
  const n = Math.trunc(Number(value))
  if (!Number.isFinite(n) || n <= 0) {
    return DEFAULT_INTERVAL_MS
  }
  return Math.min(Math.max(n, MIN_INTERVAL_MS), MAX_INTERVAL_MS)
}

interface MonitorEntry {
  sessionId: string
  intervalMs: number
  includeProcesses: boolean
  maxProcesses: number
  prevStat: CpuTimes[] | null
  prevProcesses: Map<number, ProcessSnapshot> | null
  cmdlineCache: Map<number, { comm: string; cmdline: string }>
  pageSizeBytes: number | null
  consecutiveFailures: number
  timer: ReturnType<typeof setTimeout> | null
  followupTimer: ReturnType<typeof setTimeout> | null
  controller: AbortController
  inFlight: boolean
  refreshPending: boolean
  stopped: boolean
}

/**
 * Polls a connected session's server for CPU/memory/load stats, feeding the
 * Monitor dock tab. Modeled on TailManager's shape (singleton, one entry per
 * key, broadcast helpers) but simpler: each tick is a self-contained buffered
 * `exec` on a self-rescheduling `setTimeout` chain rather than a long-lived
 * streaming command, so there is no remote process to track/kill and no
 * reconnect-with-backoff machinery — a dropped tick just misses one sample.
 *
 * Keyed directly by sessionId (unlike tails, there is nothing to multiplex —
 * one monitor per session at most).
 */
export class MonitorManager {
  private static instance: MonitorManager | null = null

  static getInstance(): MonitorManager {
    if (!MonitorManager.instance) {
      MonitorManager.instance = new MonitorManager()
    }
    return MonitorManager.instance
  }

  private readonly entries = new Map<string, MonitorEntry>()
  private readonly pausedFollowupTimers = new Map<string, ReturnType<typeof setTimeout>>()

  private clearPausedFollowupTimer(sessionId: string): void {
    const timer = this.pausedFollowupTimers.get(sessionId)
    if (timer !== undefined) {
      clearTimeout(timer)
      this.pausedFollowupTimers.delete(sessionId)
    }
  }

  start(sessionId: string, intervalMs?: number, options?: { includeProcesses?: boolean; maxProcesses?: number }): void {
    this.stop(sessionId)
    const entry: MonitorEntry = {
      sessionId,
      intervalMs: sanitizeIntervalMs(intervalMs),
      includeProcesses: options?.includeProcesses ?? true,
      maxProcesses: clampMaxProcesses(options?.maxProcesses),
      prevStat: null,
      prevProcesses: null,
      cmdlineCache: new Map(),
      pageSizeBytes: null,
      consecutiveFailures: 0,
      timer: null,
      followupTimer: null,
      controller: new AbortController(),
      inFlight: false,
      refreshPending: false,
      stopped: false
    }
    this.entries.set(sessionId, entry)
    this.broadcastStatus(sessionId, 'started')
    void this.tick(entry)
  }

  downgradeAll(intervalMs: number, maxProcesses?: number): void {
    for (const entry of this.entries.values()) {
      entry.intervalMs = sanitizeIntervalMs(intervalMs)
      if (maxProcesses === undefined || maxProcesses <= 0) {
        entry.includeProcesses = false
        entry.prevProcesses = null
      } else {
        entry.includeProcesses = true
        entry.maxProcesses = clampMaxProcesses(maxProcesses)
      }
    }
  }

  refreshNow(sessionId: string): void {
    const entry = this.entries.get(sessionId)
    if (!entry || entry.stopped) {
      return
    }
    if (entry.inFlight) {
      entry.refreshPending = true
      return
    }
    if (entry.timer) {
      clearTimeout(entry.timer)
      entry.timer = null
    }
    void this.tick(entry)
  }

  async refreshOnce(sessionId: string, options?: { maxProcesses?: number }): Promise<void> {
    const existing = this.entries.get(sessionId)
    if (existing && !existing.stopped) {
      this.refreshNow(sessionId)
      return
    }
    const transientEntry: MonitorEntry = {
      sessionId,
      intervalMs: DEFAULT_INTERVAL_MS,
      includeProcesses: true,
      maxProcesses: clampMaxProcesses(options?.maxProcesses),
      prevStat: null,
      prevProcesses: null,
      cmdlineCache: new Map(),
      pageSizeBytes: null,
      consecutiveFailures: 0,
      timer: null,
      followupTimer: null,
      controller: new AbortController(),
      inFlight: false,
      refreshPending: false,
      stopped: false
    }
    await this.tick(transientEntry, { reschedule: false })
  }

  async killProcess(sessionId: string, pid: number, signal: MonitorProcessSignal): Promise<void> {
    if (!Number.isSafeInteger(pid) || pid < 1 || pid > MAX_PID) {
      throw new SshError('VALIDATION', 'PID must be a positive integer')
    }
    if (signal !== 'TERM' && signal !== 'KILL') {
      throw new SshError('VALIDATION', 'Signal must be TERM or KILL')
    }
    const shell = SessionManager.getInstance().shell(sessionId)
    const result = await shell.exec(`/bin/sh -c ${shellEscape(`kill -${signal} ${pid}`)}`, {
      timeoutMs: KILL_TIMEOUT_MS
    })
    if (result.code !== 0) {
      const stderr = result.stderr.trim()
      if (/operation not permitted|permission denied|eperm/i.test(stderr)) {
        throw new SshError(
          'PERMISSION_DENIED',
          `Permission denied sending SIG${signal} to PID ${pid}. Owned by another user — run 'sudo kill -${signal} ${pid}' in the SSH Terminal or reconnect with elevated privileges.`
        )
      }
      if (/no such process|esrch/i.test(stderr)) {
        void this.refreshOnce(sessionId, { maxProcesses: MAX_PROCESSES }).catch(() => {})
        throw new SshError('NOT_FOUND', `Process ${pid} no longer exists.`)
      }
      throw new SshError('SSH_EXEC', stderr || `Failed to send SIG${signal} to PID ${pid} (exit ${result.code})`)
    }
    void this.refreshOnce(sessionId, { maxProcesses: MAX_PROCESSES }).catch(() => {})
    if (signal === 'TERM') {
      const entry = this.entries.get(sessionId)
      if (entry && !entry.stopped) {
        if (entry.followupTimer) {
          clearTimeout(entry.followupTimer)
        }
        entry.followupTimer = setTimeout(() => {
          entry.followupTimer = null
          if (!entry.stopped) {
            this.refreshNow(sessionId)
          }
        }, TERM_FOLLOWUP_REFRESH_MS)
      } else {
        this.clearPausedFollowupTimer(sessionId)
        const timer = setTimeout(() => {
          if (this.pausedFollowupTimers.get(sessionId) === timer) {
            this.pausedFollowupTimers.delete(sessionId)
          }
          void this.refreshOnce(sessionId, { maxProcesses: MAX_PROCESSES }).catch(() => {})
        }, TERM_FOLLOWUP_REFRESH_MS)
        this.pausedFollowupTimers.set(sessionId, timer)
      }
    }
  }

  stop(sessionId: string): void {
    this.clearPausedFollowupTimer(sessionId)
    const entry = this.entries.get(sessionId)
    if (!entry) {
      return
    }
    entry.stopped = true
    entry.controller.abort()
    if (entry.timer) {
      clearTimeout(entry.timer)
      entry.timer = null
    }
    if (entry.followupTimer) {
      clearTimeout(entry.followupTimer)
      entry.followupTimer = null
    }
    this.entries.delete(sessionId)
    this.broadcastStatus(sessionId, 'stopped')
  }

  /** Alias of stop() — hooked into SessionManager.close(). */
  stopAllForSession(sessionId: string): void {
    this.stop(sessionId)
  }

  private async tick(entry: MonitorEntry, options?: { reschedule?: boolean }): Promise<void> {
    const shouldReschedule = options?.reschedule ?? true
    if (entry.stopped) {
      return
    }
    let shell
    try {
      shell = SessionManager.getInstance().shell(entry.sessionId)
    } catch {
      if (shouldReschedule) {
        this.stop(entry.sessionId)
      }
      return
    }

    entry.inFlight = true
    entry.refreshPending = false
    try {
      const discoveringPageSize = entry.includeProcesses && entry.pageSizeBytes === null
      const command = !entry.includeProcesses
        ? SUMMARY_TICK_COMMAND
        : discoveringPageSize
          ? INITIAL_TICK_COMMAND
          : TICK_COMMAND
      const result = await shell.exec(command, {
        timeoutMs: TICK_TIMEOUT_MS,
        signal: entry.controller.signal,
        maxOutputBytes: TICK_MAX_OUTPUT_BYTES
      })
      if (entry.stopped || entry.controller.signal.aborted) {
        return
      }
      const sectionCount = !entry.includeProcesses
        ? SUMMARY_TICK_SECTION_COUNT
        : discoveringPageSize
          ? INITIAL_TICK_SECTION_COUNT
          : TICK_SECTION_COUNT
      const sections = splitSections(result.stdout, sectionCount)
      const [statText, memText, loadText, uptimeText, diskText, inodeText, procText = '', procStatText = ''] = sections
      if (discoveringPageSize) {
        entry.pageSizeBytes = resolvePageSizeBytes(sections[TICK_SECTION_COUNT] ?? '')
      }
      const currStat = parseProcStat(statText)
      const isProcFallback = procText.trimStart().startsWith(PROCESS_MARKER)

      if (currStat.length === 0) {
        const psProcs = entry.includeProcesses && !isProcFallback ? parsePsOutput(procText, 0) : []
        if (psProcs.length > 0) {
          const capped = capProcesses(psProcs, 0, entry.maxProcesses)
          const sample: MonitorSample = {
            sessionId: entry.sessionId,
            timestamp: Date.now(),
            cpu: null,
            memory: {
              totalBytes: 0,
              usedBytes: 0,
              availableBytes: 0,
              buffersBytes: 0,
              cachedBytes: 0
            },
            swap: { totalBytes: 0, usedBytes: 0 },
            disk: parseDiskUsage(diskText, inodeText),
            processes: capped.processes,
            processTotalCount: capped.totalCount,
            loadAvg: [0, 0, 0],
            uptimeSec: 0,
            hostMetricsUnavailable: true
          }
          entry.prevStat = null
          entry.prevProcesses = null
          entry.consecutiveFailures = 0
          this.broadcastSample(sample)
        } else {
          this.broadcastStatus(entry.sessionId, 'unsupported', 'Resource monitoring requires a Linux /proc filesystem')
          this.stop(entry.sessionId)
          return
        }
      } else {
        const mem = parseMeminfo(memText)
        const loadAvg = parseLoadAvg(loadText)
        const uptimeSec = parseUptime(uptimeText)
        if (!mem || !loadAvg || uptimeSec === null) {
          throw new Error('Unparseable /proc output')
        }

        const cpu = entry.prevStat ? cpuPercentages(entry.prevStat, currStat) : null
        let enrichedProcesses: MonitorSample['processes'] = []
        let totalCount = 0
        let currProcesses: ProcessSnapshot[] = []
        if (entry.includeProcesses) {
          if (isProcFallback) {
            const aggregateTotalDelta = entry.prevStat ? currStat[0].total - entry.prevStat[0].total : null
            currProcesses = parseProcessSnapshot(procText)
            const livePids = new Set(currProcesses.map((p) => p.pid))
            for (const cachedPid of entry.cmdlineCache.keys()) {
              if (!livePids.has(cachedPid)) entry.cmdlineCache.delete(cachedPid)
            }
            const processSamples = processCpuPercentages(
              entry.prevProcesses,
              currProcesses,
              aggregateTotalDelta,
              entry.pageSizeBytes ?? DEFAULT_PAGE_SIZE_BYTES
            )
            const capped = capProcesses(processSamples, mem.totalBytes, entry.maxProcesses)
            totalCount = capped.totalCount

            const topSlice = capped.processes.slice(0, CMDLINE_ENRICH_TOP_N)
            const missingPids = topSlice
              .filter((p) => {
                const cached = entry.cmdlineCache.get(p.pid)
                return !cached || cached.comm !== p.name
              })
              .map((p) => p.pid)
            if (missingPids.length > 0 && !entry.stopped) {
              try {
                const innerCmd = `for p in ${missingPids.join(' ')}; do if [ -r "/proc/$p/cmdline" ]; then printf '@C@%s\\t' "$p"; tr '\\0' ' ' < "/proc/$p/cmdline" 2>/dev/null | head -c 180; printf '\\n'; fi; done`
                const cmd = `/bin/sh -c ${shellEscape(innerCmd)}`
                const cmdRes = await shell.exec(cmd, { timeoutMs: CMDLINE_TIMEOUT_MS, signal: entry.controller.signal })
                if (!entry.stopped && cmdRes.stdout) {
                  const parsed = parseProcessCmdlines(cmdRes.stdout)
                  for (const p of topSlice) {
                    if (missingPids.includes(p.pid)) {
                      entry.cmdlineCache.set(p.pid, { comm: p.name, cmdline: parsed.get(p.pid) ?? '' })
                    }
                  }
                }
              } catch {
              }
            }
            if (entry.stopped) {
              return
            }
            enrichedProcesses = capped.processes.map((p) => {
              const cached = entry.cmdlineCache.get(p.pid)
              const memPct = mem.totalBytes > 0 ? Math.min(100, Math.round((p.rssBytes / mem.totalBytes) * 1000) / 10) : null
              return {
                ...p,
                memPct,
                ...(cached && cached.comm === p.name && cached.cmdline ? { cmdline: cached.cmdline } : {})
              }
            })
          } else {
            const psSamples = parsePsOutput(procText, mem.totalBytes)
            currProcesses = procStatText ? parseProcessSnapshot(procStatText) : []
            let mergedSamples = psSamples
            if (currProcesses.length > 0 && entry.prevStat && entry.prevProcesses) {
              const aggregateTotalDelta = currStat[0].total - entry.prevStat[0].total
              const deltaSamples = processCpuPercentages(
                entry.prevProcesses,
                currProcesses,
                aggregateTotalDelta,
                entry.pageSizeBytes ?? DEFAULT_PAGE_SIZE_BYTES
              )
              const deltaByPid = new Map<number, number>()
              for (const d of deltaSamples) {
                if (d.cpuPct !== null) {
                  deltaByPid.set(d.pid, d.cpuPct)
                }
              }
              mergedSamples = psSamples.map((p) =>
                deltaByPid.has(p.pid) ? { ...p, cpuPct: deltaByPid.get(p.pid)! } : p
              )
            }
            const capped = capProcesses(mergedSamples, mem.totalBytes, entry.maxProcesses)
            enrichedProcesses = capped.processes
            totalCount = capped.totalCount
          }
        }

        const sample: MonitorSample = {
          sessionId: entry.sessionId,
          timestamp: Date.now(),
          cpu: cpu ? { ...cpu, coreCount: currStat.length - 1 } : null,
          memory: {
            totalBytes: mem.totalBytes,
            usedBytes: mem.usedBytes,
            availableBytes: mem.availableBytes,
            buffersBytes: mem.buffersBytes,
            cachedBytes: mem.cachedBytes
          },
          swap: mem.swap,
          disk: parseDiskUsage(diskText, inodeText),
          processes: enrichedProcesses,
          processTotalCount: totalCount,
          loadAvg,
          uptimeSec
        }
        entry.prevStat = currStat
        entry.prevProcesses = entry.includeProcesses && currProcesses.length > 0
          ? new Map(currProcesses.map((p) => [p.pid, p]))
          : null
        entry.consecutiveFailures = 0
        this.broadcastSample(sample)
      }
    } catch (e) {
      if (!shouldReschedule) {
        throw e
      }
      if (entry.stopped || this.entries.get(entry.sessionId) !== entry) {
        return
      }
      entry.consecutiveFailures += 1
      if (entry.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        this.broadcastStatus(entry.sessionId, 'error', e instanceof Error ? e.message : String(e))
        this.stop(entry.sessionId)
        return
      }
    } finally {
      entry.inFlight = false
    }

    if (shouldReschedule && !entry.stopped) {
      if (entry.refreshPending) {
        entry.refreshPending = false
        entry.timer = setTimeout(() => void this.tick(entry), 0)
      } else {
        entry.timer = setTimeout(() => void this.tick(entry), entry.intervalMs)
      }
    }
  }

  private broadcastSample(sample: MonitorSample): void {
    host().broadcast(EVENT_CHANNELS.monitorSample, sample)
  }

  private broadcastStatus(sessionId: string, state: MonitorStatusEvent['state'], message?: string): void {
    const payload: MonitorStatusEvent = { sessionId, state, message }
    host().broadcast(EVENT_CHANNELS.monitorStatus, payload)
  }
}
