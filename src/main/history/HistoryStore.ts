import type Conf from 'conf'
import { randomUUID } from 'crypto'
import { logAppEvent } from '../host/appLog'
import { host } from '../host/host'
import { openSafeConf } from '../host/storeHelpers'
import type { HistoryEntry, HistoryQuery } from '../../shared/contract'

/** Ring-buffer cap — oldest entries are dropped once exceeded, so this file never grows unbounded for a heavy user. */
const MAX_HISTORY_ENTRIES = 2000

/**
 * How long to wait after the last `record()` call before actually writing to
 * disk. `conf` writes synchronously (`fs.writeFileSync`) on
 * every `.set()` — without this debounce, a bulk sync enqueueing hundreds or
 * thousands of individual file transfers would trigger that many blocking
 * full-file rewrites on the main process in quick succession. Batching them
 * into one write per burst trades a small, bounded risk (entries recorded in
 * the last `FLUSH_DEBOUNCE_MS` before an ungraceful crash/kill are lost —
 * `flush()` covers the graceful-quit path) for materially better
 * responsiveness during exactly the workload most likely to generate a lot
 * of history at once.
 */
const FLUSH_DEBOUNCE_MS = 1000

type StoreSchema = {
  schemaVersion?: number
  entries: HistoryEntry[]
}

/**
 * Persists completed transfers/operations to `history.json` under the OS
 * userData directory — populated automatically by HistoryRecorder, not
 * written to directly by IPC handlers.
 */
export class HistoryStore {
  private static instance: HistoryStore | null = null
  private _store: Conf<StoreSchema> | null = null
  /** In-memory mirror — record()/list()/clear() all read/write this directly so they never observe a stale pre-flush disk state; only the disk write itself is debounced. */
  private _entries: HistoryEntry[] | null = null
  private flushTimer: ReturnType<typeof setTimeout> | null = null

  private get store(): Conf<StoreSchema> {
    if (!this._store) {
      this._store = openSafeConf<StoreSchema>({
        cwd: host().dataDir,
        configName: 'history',
        schemaVersion: 1,
        defaults: { schemaVersion: 1, entries: [] }
      })
    }
    return this._store
  }

  private get entries(): HistoryEntry[] {
    if (!this._entries) {
      const stored = this.store.get('entries')
      this._entries = Array.isArray(stored) ? stored : []
    }
    return this._entries
  }

  private set entries(val: HistoryEntry[]) {
    this._entries = val
  }

  static getInstance(): HistoryStore {
    if (HistoryStore.instance === null) {
      HistoryStore.instance = new HistoryStore()
    }
    return HistoryStore.instance
  }

  record(entry: Omit<HistoryEntry, 'id'>, retentionDays?: number | null): void {
    this.entries.push({ ...entry, id: randomUUID() })
    if (retentionDays !== undefined) {
      this.pruneExpired(retentionDays)
    }
    // Drop oldest first — entries are appended in chronological order.
    if (this.entries.length > MAX_HISTORY_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_HISTORY_ENTRIES)
    }
    this.scheduleFlush()
  }

  list(query?: HistoryQuery): HistoryEntry[] {
    let entries = this.entries
    if (query?.status) {
      entries = entries.filter((e) => e.status === query.status)
    }
    if (query?.search) {
      const needle = query.search.toLowerCase()
      entries = entries.filter(
        (e) => e.label.toLowerCase().includes(needle) || e.siteName?.toLowerCase().includes(needle)
      )
    }
    // Newest first.
    entries = [...entries].sort((a, b) => b.finishedAt - a.finishedAt)
    return query?.limit ? entries.slice(0, query.limit) : entries
  }

  clear(): void {
    const previous = [...this.entries]
    this.entries = []
    try {
      // Immediate, not debounced — a deliberate, rare user action, not a burst.
      this.flush(true)
    } catch (err) {
      this.entries = previous
      throw err
    }
  }

  /** Drops history entries older than `retentionDays` (no-op when `retentionDays` is null or <= 0). */
  pruneExpired(retentionDays: number | null, nowMs = Date.now()): number {
    if (retentionDays === null || retentionDays <= 0) {
      return 0
    }
    const cutoff = nowMs - retentionDays * 86_400_000
    const before = this.entries.length
    const kept = this.entries.filter((e) => e.finishedAt >= cutoff)
    const removed = before - kept.length
    if (removed > 0) {
      this.entries = kept
      this.flush()
    }
    return removed
  }

  private writeEntries(rethrow = false): void {
    if (this._entries === null) {
      return
    }
    try {
      this.store.set('entries', this._entries)
    } catch (err) {
      logAppEvent('error', 'history.flush_failed', {
        entryCount: this._entries.length,
        message: err instanceof Error ? err.message : String(err)
      })
      if (rethrow) {
        throw err
      }
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) {
      return
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null
      this.writeEntries()
    }, FLUSH_DEBOUNCE_MS)
    this.flushTimer.unref?.()
  }

  /** Forces any pending debounced write to disk immediately — call before app quit so a just-recorded burst isn't silently lost. */
  flush(rethrow = false): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    this.writeEntries(rethrow)
  }
}
