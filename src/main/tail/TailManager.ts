import { host } from '../host/host'
import { BoundedLineBuffer } from '../ssh/BoundedLineBuffer'
import { SessionManager } from '../ssh/SessionManager'
import { isTransient } from '../ssh/errors'
import { shellEscape } from '../ssh/shellEscape'
import {
  EVENT_CHANNELS,
  type TailEndEvent,
  type TailLineEvent,
  type TailNoticeEvent,
  type TailReadyEvent
} from '../../shared/contract'

interface TailEntry {
  controller: AbortController
  sessionId: string
  remotePath: string
  /** PID of the remote `tail` process, captured from its first output line. */
  remotePid: number | null
  /** Pending reconnect timer handle, cleared on stop/supersede. */
  reconnectTimer: ReturnType<typeof setTimeout> | null
  /** Pending line-batch flush timer handle. */
  batchTimer: ReturnType<typeof setTimeout> | null
  /** Buffered lines awaiting batch flush. */
  lineBatch: string[]
  /** Approximate UTF-8 byte size of `lineBatch`. */
  lineBatchBytes: number
  /** Stream backpressure controls exposed by RemoteShell.execLines. */
  streamControls: { pause: () => void; resume: () => void } | null
  /** True while the SSH stream is paused due to downstream backpressure. */
  streamPaused: boolean
  /** Dispatched lines awaiting renderer acknowledgment. */
  unackedLines: number
  /** Approximate UTF-8 bytes of dispatched lines awaiting renderer acknowledgment. */
  unackedBytes: number
  /** Incremented on each follow() attempt so stale acks cannot resume a replacement stream. */
  generation: number
  /** Last non-empty stderr line observed for this stream. */
  lastStderr: string | null
  /** Ensures `tail:end` is emitted at most once per entry. */
  ended: boolean
}

/** Marker line the remote command prints first to report the tail's PID. */
const PID_MARKER = 'FERRYPID:'
/** Reconnect attempts before giving up and ending the stream. */
const MAX_RECONNECT_ATTEMPTS = 5
const LINE_BATCH_WINDOW_MS = 16
const LINE_BATCH_MAX_LINES = 200
const LINE_BATCH_MAX_BYTES = 64 * 1024
const BACKPRESSURE_LOW_LINES = 50
const BACKPRESSURE_LOW_BYTES = 16 * 1024
const KILL_REMOTE_TIMEOUT_MS = 750

/**
 * Clamps `historyLines` to a safe non-negative integer. This value is
 * interpolated directly (unquoted) into a remote shell command as `tail -n
 * ${historyLines}`, and the IPC boundary only casts the incoming request to
 * its TypeScript type without runtime validation — so a compromised or buggy
 * renderer could otherwise smuggle arbitrary shell syntax through this field.
 */
export function sanitizeHistoryLines(value: unknown): number {
  if (typeof value !== 'number') {
    return 200
  }
  const n = Math.trunc(value)
  if (!Number.isFinite(n) || n < 0) {
    return 200
  }
  return Math.min(n, 100_000)
}

/**
 * TailManager — `tail -F` multiplexer over the SSH exec channel.
 *
 * Uses `-F` (retry + follow-by-name), not plain `-f`, so a rotated/truncated
 * remote log file is followed correctly — this is the core differentiator
 * versus WinSCP's non-tailing log panel. A PID-capture trick lets `stop()`
 * kill the exact remote `tail` process; closing the SSH channel alone does
 * not reliably kill a backgrounded remote process without a PTY.
 *
 * Auto-reconnects on transient drops (unlike file-browsing sessions, where
 * silent reconnect would be unsafe) with capped exponential backoff.
 * A tail stays active until its tab, SSH session or the sidecar closes.
 */
export class TailManager {
  private static instance: TailManager | null = null
  private readonly tails = new Map<string, TailEntry>()

  static getInstance(): TailManager {
    if (TailManager.instance === null) {
      TailManager.instance = new TailManager()
    }
    return TailManager.instance
  }

  /** Number of live or reconnecting tail streams currently tracked by the sidecar. */
  activeCount(): number {
    return this.tails.size
  }

  private broadcastReady(tailId: string): void {
    const payload: TailReadyEvent = { tailId }
    host().broadcast(EVENT_CHANNELS.tailReady, payload)
  }

  private broadcastLines(tailId: string, lines: string[], generation: number): void {
    if (lines.length === 0) return
    const payload: TailLineEvent =
      lines.length === 1
        ? generation > 1
          ? { tailId, line: lines[0], generation }
          : { tailId, line: lines[0] }
        : generation > 1
          ? { tailId, line: lines[0], lines, generation }
          : { tailId, line: lines[0], lines }
    host().broadcast(EVENT_CHANNELS.tailLine, payload)
  }

  private broadcastNotice(tailId: string, message: string): void {
    const payload: TailNoticeEvent = { tailId, message }
    host().broadcast(EVENT_CHANNELS.tailNotice, payload)
  }

  private broadcastEnd(tailId: string, error?: string): void {
    const payload: TailEndEvent = { tailId, error }
    host().broadcast(EVENT_CHANNELS.tailEnd, payload)
  }

  private clearBatchTimer(entry: TailEntry): void {
    if (entry.batchTimer) {
      clearTimeout(entry.batchTimer)
      entry.batchTimer = null
    }
  }

  private flushLineBatch(tailId: string, entry: TailEntry): void {
    this.clearBatchTimer(entry)
    if (entry.lineBatch.length === 0) {
      return
    }
    const batch = entry.lineBatch
    const batchBytes = entry.lineBatchBytes
    entry.lineBatch = []
    entry.lineBatchBytes = 0
    entry.unackedLines += batch.length
    entry.unackedBytes += batchBytes
    if (
      !entry.ended &&
      !entry.controller.signal.aborted &&
      !entry.streamPaused &&
      entry.streamControls &&
      (entry.unackedLines >= LINE_BATCH_MAX_LINES || entry.unackedBytes >= LINE_BATCH_MAX_BYTES)
    ) {
      entry.streamPaused = true
      entry.streamControls.pause()
    }
    this.broadcastLines(tailId, batch, entry.generation)
  }

  private enqueueLine(tailId: string, entry: TailEntry, line: string): void {
    entry.lineBatch.push(line)
    entry.lineBatchBytes += Buffer.byteLength(line, 'utf8')
    if (entry.lineBatch.length >= LINE_BATCH_MAX_LINES || entry.lineBatchBytes >= LINE_BATCH_MAX_BYTES) {
      this.flushLineBatch(tailId, entry)
      return
    }
    if (!entry.batchTimer) {
      entry.batchTimer = setTimeout(() => {
        entry.batchTimer = null
        this.flushLineBatch(tailId, entry)
      }, LINE_BATCH_WINDOW_MS)
    }
  }

  ack(tailId: string, lines: number, generation?: number): void {
    if (!Number.isFinite(lines) || lines <= 0) {
      return
    }
    const entry = this.tails.get(tailId)
    if (!entry || entry.ended || entry.controller.signal.aborted) {
      return
    }
    if (generation !== undefined && generation !== entry.generation) {
      return
    }
    const acked = Math.trunc(lines)
    if (acked <= 0) {
      return
    }
    const prevLines = entry.unackedLines
    const nextLines = Math.max(0, prevLines - acked)
    entry.unackedLines = nextLines
    entry.unackedBytes =
      prevLines === 0 || nextLines === 0 ? 0 : Math.floor((entry.unackedBytes * nextLines) / prevLines)
    if (
      entry.streamPaused &&
      entry.unackedLines <= BACKPRESSURE_LOW_LINES &&
      entry.unackedBytes <= BACKPRESSURE_LOW_BYTES
    ) {
      entry.streamPaused = false
      entry.streamControls?.resume()
    }
  }

  private finishEntry(tailId: string, entry: TailEntry, error?: string): void {
    if (entry.ended) {
      return
    }
    this.flushLineBatch(tailId, entry)
    entry.ended = true
    if (entry.reconnectTimer) {
      clearTimeout(entry.reconnectTimer)
      entry.reconnectTimer = null
    }
    if (this.tails.get(tailId) === entry) {
      this.tails.delete(tailId)
    }
    this.broadcastEnd(tailId, error)
  }

  /** Starts following a remote file. `tailId` is caller-chosen (used to route lines and to stop). */
  start(tailId: string, sessionId: string, remotePath: string, historyLines = 200): void {
    // Validate the session synchronously before registering or returning so an
    // invalid/disconnected session rejects `tail:start` instead of emitting
    // `tail:end` before the IPC reply arrives.
    SessionManager.getInstance().shell(sessionId)
    void this.stop(tailId)
    const controller = new AbortController()
    this.tails.set(tailId, {
      controller,
      sessionId,
      remotePath,
      remotePid: null,
      reconnectTimer: null,
      batchTimer: null,
      lineBatch: [],
      lineBatchBytes: 0,
      streamControls: null,
      streamPaused: false,
      unackedLines: 0,
      unackedBytes: 0,
      generation: 0,
      lastStderr: null,
      ended: false
    })
    void this.follow(tailId, sanitizeHistoryLines(historyLines), 0)
  }

  /** Runs one `tail -F` attempt and reconnects on transient end. */
  private async follow(tailId: string, historyLines: number, attempt: number): Promise<void> {
    const entry = this.tails.get(tailId)
    if (!entry || entry.ended || entry.controller.signal.aborted) {
      return
    }
    entry.generation += 1
    let currentAttempt = attempt
    let readyEmitted = false
    let pidConsumed = false
    let sawLogLine = false
    const attemptStartMs = Date.now()
    const stderrLines = new BoundedLineBuffer()
    const handleStderrLine = (raw: string): void => {
      const line = raw.replace(/\r$/, '').trim()
      if (line.length > 0) {
        entry.lastStderr = line
        this.broadcastNotice(tailId, line)
      }
    }
    const flushStderr = (): void => stderrLines.flush(handleStderrLine)
    const markHealthy = (): void => {
      currentAttempt = 0
      if (!readyEmitted) {
        readyEmitted = true
        this.broadcastReady(tailId)
      }
    }
    try {
      const shell = SessionManager.getInstance().shell(entry.sessionId)
      const command = `printf '${PID_MARKER}%s\\n' $$; exec tail -n ${historyLines} -F -- ${shellEscape(entry.remotePath)}`
      const exitCode = await shell.execLines(command, {
        signal: entry.controller.signal,
        timeoutMs: null,
        onStream: (controls) => {
          entry.streamControls = controls
        },
        onLine: (line) => {
          if (entry.ended || entry.controller.signal.aborted || this.tails.get(tailId) !== entry) {
            return
          }
          if (!pidConsumed) {
            pidConsumed = true
            if (line.startsWith(PID_MARKER)) {
              const pid = parseInt(line.slice(PID_MARKER.length).trim(), 10)
              if (!Number.isNaN(pid) && pid > 0) {
                entry.remotePid = pid
              }
              markHealthy()
              return
            }
          }
          sawLogLine = true
          markHealthy()
          this.enqueueLine(tailId, entry, line)
        },
        onStderr: (chunk) => {
          if (entry.ended || entry.controller.signal.aborted || this.tails.get(tailId) !== entry) {
            return
          }
          stderrLines.push(chunk, handleStderrLine)
        }
      })
      entry.streamControls = null
      entry.streamPaused = false
      entry.unackedLines = 0
      entry.unackedBytes = 0
      if (entry.ended || entry.controller.signal.aborted || this.tails.get(tailId) !== entry) {
        return
      }
      this.flushLineBatch(tailId, entry)
      flushStderr()
      if (exitCode !== null && exitCode !== 0) {
        this.finishEntry(tailId, entry, entry.lastStderr || `tail exited with code ${exitCode}`)
        return
      }
      entry.remotePid = null
      const nextAttempt = !sawLogLine && Date.now() - attemptStartMs < 5_000 ? attempt : currentAttempt
      await this.reconnect(tailId, historyLines, nextAttempt)
    } catch (e) {
      entry.streamControls = null
      entry.streamPaused = false
      entry.unackedLines = 0
      entry.unackedBytes = 0
      if (entry.ended || entry.controller.signal.aborted || this.tails.get(tailId) !== entry) {
        return
      }
      this.flushLineBatch(tailId, entry)
      flushStderr()
      if (!isTransient(e)) {
        const msg = e instanceof Error ? e.message : String(e)
        this.finishEntry(tailId, entry, msg)
        return
      }
      entry.remotePid = null
      const nextAttempt = !sawLogLine && Date.now() - attemptStartMs < 5_000 ? attempt : currentAttempt
      await this.reconnect(tailId, historyLines, nextAttempt, e)
    }
  }

  private async reconnect(
    tailId: string,
    historyLines: number,
    attempt: number,
    lastError?: unknown
  ): Promise<void> {
    const entry = this.tails.get(tailId)
    if (!entry || entry.ended || entry.controller.signal.aborted) {
      return
    }
    if (attempt >= MAX_RECONNECT_ATTEMPTS) {
      const msg =
        lastError instanceof Error
          ? lastError.message
          : lastError
            ? String(lastError)
            : entry.lastStderr || 'stream ended'
      this.finishEntry(tailId, entry, msg)
      return
    }
    const backoff = Math.min(2000 * Math.pow(2, attempt), 15_000)
    // Capture the entry reference (not just the tailId string) so the timer can detect
    // if it's stale by the time it fires. If `start(tailId, ...)` is called again on this
    // same tailId before the timer runs (e.g. the user closes and reopens the same tail
    // panel during a transient-drop retry), `start()` calls `stop(tailId)` then installs a
    // brand-new entry under the same key — without this check, `follow()` would re-fetch
    // the NEW entry (whose controller isn't aborted), pass the abort-check guard, and start
    // a second concurrent remote tail that `stop()` never learns about.
    entry.reconnectTimer = setTimeout(() => {
      entry.reconnectTimer = null
      if (this.tails.get(tailId) !== entry || entry.ended || entry.controller.signal.aborted) {
        return
      }
      // Re-tail with 0 history lines so we don't replay the whole buffer.
      void this.follow(tailId, 0, attempt + 1)
    }, backoff)
  }

  /**
   * Stops a stream, kills its remote `tail` (bounded to 750ms), and notifies the renderer.
   */
  stop(tailId: string, opts?: { skipRemoteKill?: boolean }): Promise<void> {
    const entry = this.tails.get(tailId)
    if (!entry) {
      return Promise.resolve()
    }
    entry.controller.abort()
    this.finishEntry(tailId, entry)
    if (opts?.skipRemoteKill) {
      return Promise.resolve()
    }
    return this.killRemoteTail(entry)
  }

  /** Stops every tail bound to a session — called when that session closes. */
  stopAllForSession(sessionId: string, opts?: { skipRemoteKill?: boolean }): Promise<void> {
    const stops: Promise<void>[] = []
    for (const [tailId, entry] of [...this.tails.entries()]) {
      if (entry.sessionId === sessionId) {
        stops.push(this.stop(tailId, opts))
      }
    }
    return stops.length > 0 ? Promise.all(stops).then(() => undefined) : Promise.resolve()
  }

  /** Stops all active tail streams (e.g. on sidecar shutdown). */
  stopAll(): Promise<void> {
    const stops = [...this.tails.keys()].map((tailId) => this.stop(tailId))
    return stops.length > 0 ? Promise.all(stops).then(() => undefined) : Promise.resolve()
  }

  /** Best-effort bounded kill of the remote tail process captured for a stream. */
  private killRemoteTail(entry: TailEntry): Promise<void> {
    if (entry.remotePid === null) {
      return Promise.resolve()
    }
    try {
      const shell = SessionManager.getInstance().shell(entry.sessionId)
      const killPromise = shell
        .exec(`kill ${entry.remotePid} 2>/dev/null || true`, { attempts: 1, timeoutMs: KILL_REMOTE_TIMEOUT_MS })
        .then(() => undefined, () => undefined)
      let timer: ReturnType<typeof setTimeout> | null = null
      const deadline = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, KILL_REMOTE_TIMEOUT_MS)
        timer.unref?.()
      })
      return Promise.race([killPromise, deadline]).finally(() => {
        if (timer) clearTimeout(timer)
      })
    } catch {
      // Session already disconnected — the tail dies with the connection anyway.
      return Promise.resolve()
    }
  }
}
