import { defineStore } from 'pinia'
import { EVENT_CHANNELS, INVOKE_CHANNELS } from '@shared/contract'
import type { TransferEnqueueResult, TransferEvent, TransferKind, TransferState } from '@shared/contract'
import { invoke, onEvent } from '../api'
import { useNotify } from '../composables/useNotify'
import { useDockState } from '../composables/useDockState'
import { useLocalFsStore } from './localFs.store'
import { useRemoteFsStore } from './remoteFs.store'
import { useReviewPromptStore } from './reviewPrompt.store'

const REFRESH_DEBOUNCE_MS = 100
export const TRANSFER_BATCH_SETTLE_MS = 1000
const refreshTimers = new Map<string, ReturnType<typeof setTimeout>>()
const batches = new Map<string, Map<string, TransferItemState>>()
const batchTimers = new Map<string, ReturnType<typeof setTimeout>>()
const IN_FLIGHT_STATES: TransferState[] = ['queued', 'started', 'progress', 'paused']
const SETTLE_BLOCKING_STATES: TransferState[] = ['queued', 'started', 'progress']
const summaryExcludedIds = new Set<string>()

function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function parentPosixDir(remotePath: string): string {
  const trimmed = remotePath.replace(/\/+$/, '')
  const idx = trimmed.lastIndexOf('/')
  if (idx < 0) return ''
  return idx === 0 ? '/' : trimmed.slice(0, idx)
}

function parentLocalDir(localPath: string): string {
  const trimmed = localPath.replace(/[/\\]+$/, '')
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (idx < 0) return ''
  if (idx === 0) return '/'
  if (idx === 2 && /^[A-Za-z]:/.test(trimmed)) return trimmed.slice(0, 3)
  return trimmed.slice(0, idx)
}

function scheduleDestinationRefresh(key: string, fn: () => Promise<void>): void {
  const prev = refreshTimers.get(key)
  if (prev) clearTimeout(prev)
  refreshTimers.set(
    key,
    setTimeout(() => {
      refreshTimers.delete(key)
      void fn()
    }, REFRESH_DEBOUNCE_MS)
  )
}

function destinationDir(item: TransferItemState): string {
  return item.kind === 'upload' ? parentPosixDir(item.remotePath) : parentLocalDir(item.localPath)
}

function emitBatchSummary(allOutcomes: TransferItemState[], notify: ReturnType<typeof useNotify>): void {
  const outcomes = allOutcomes.filter((i) => i.state === 'error' || !summaryExcludedIds.has(i.transferId))
  for (const item of allOutcomes) summaryExcludedIds.delete(item.transferId)
  const failed = outcomes.filter((i) => i.state === 'error')
  const done = outcomes.filter((i) => i.state === 'done')
  const total = outcomes.length
  if (failed.length > 0) {
    try {
      useReviewPromptStore().recordTechnicalError()
    } catch {
    }
    const action = { label: 'Show', onClick: () => useDockState().openDock('transfers') }
    if (total === 1) {
      const only = failed[0]
      const name = basename(only.remotePath || only.localPath)
      notify.error(
        only.kind === 'download' ? 'Download failed' : 'Upload failed',
        name && only.error ? `${name}: ${only.error}` : (only.error ?? name),
        { action }
      )
    } else {
      notify.error(`${failed.length} of ${total} transfers failed`, failed[0].error, { action })
    }
  }
  if (done.length === 0) return
  if (failed.length === 0) {
    try {
      useReviewPromptStore().recordTransferBatchSuccess(done.length)
    } catch {
    }
  }
  if (done.length === 1) {
    const only = done[0]
    notify.success(
      only.kind === 'download' ? 'Download complete' : 'Upload complete',
      basename(only.remotePath || only.localPath),
      { unread: true }
    )
    return
  }
  const kind = done[0].kind
  if (done.some((i) => i.kind !== kind)) {
    notify.success(`${done.length} transfers complete`, undefined, { unread: true })
    return
  }
  const noun = done.some((i) => i.isDir) ? 'items' : 'files'
  const verb = kind === 'upload' ? 'uploaded' : 'downloaded'
  const dirs = new Set(done.map(destinationDir))
  const dir = dirs.size === 1 ? [...dirs][0] : ''
  notify.success(`${done.length} ${noun} ${verb}`, dir ? `to ${dir}` : undefined, { unread: true })
}

function recordBatchOutcome(
  item: TransferItemState,
  items: Map<string, TransferItemState>,
  notify: ReturnType<typeof useNotify>
): void {
  const sessionId = item.sessionId
  let batch = batches.get(sessionId)
  if (item.state === 'cancelled') {
    batch?.delete(item.transferId)
  } else {
    if (!batch) {
      batch = new Map()
      batches.set(sessionId, batch)
    }
    batch.set(item.transferId, item)
  }
  scheduleBatchSettle(sessionId, items, notify)
}

function scheduleBatchSettle(
  sessionId: string,
  items: Map<string, TransferItemState>,
  notify: ReturnType<typeof useNotify>
): void {
  const prev = batchTimers.get(sessionId)
  if (prev) clearTimeout(prev)
  batchTimers.set(
    sessionId,
    setTimeout(() => {
      batchTimers.delete(sessionId)
      for (const other of items.values()) {
        if (other.sessionId === sessionId && SETTLE_BLOCKING_STATES.includes(other.state)) return
      }
      const outcomes = batches.get(sessionId)
      batches.delete(sessionId)
      if (outcomes && outcomes.size > 0) emitBatchSummary([...outcomes.values()], notify)
    }, TRANSFER_BATCH_SETTLE_MS)
  )
}

export interface TransferItemState {
  transferId: string
  sessionId: string
  kind: TransferKind
  state: TransferState
  localPath: string
  remotePath: string
  isDir: boolean
  bytesTransferred: number
  totalBytes: number
  bytesPerSec: number
  etaMs: number
  filesDone: number
  filesTotal: number
  error?: string
  reconnectRequired?: boolean
  restartRequired?: boolean
}

interface TransferQueueState {
  items: Map<string, TransferItemState>
  unsubscribe: (() => void) | null
  unsubscribeSidecarDisconnected: (() => void) | null
}

function waitingFirst(items: Map<string, TransferItemState>): TransferItemState[] {
  const moving = (item: TransferItemState): number => Number(item.state === 'started' || item.state === 'progress')
  return [...items.values()].sort((a, b) => moving(a) - moving(b))
}

export const useTransferQueueStore = defineStore('transferQueue', {
  state: (): TransferQueueState => ({
    items: new Map(),
    unsubscribe: null,
    unsubscribeSidecarDisconnected: null
  }),

  getters: {
    list: (state): TransferItemState[] => Array.from(state.items.values()).reverse(),
    summary(): {
      filesDone: number
      filesTotal: number
      percent: number
      running: number
      waiting: number
      failed: number
      timeLeftMs: number
    } {
      let running = 0
      let waiting = 0
      let failed = 0
      let bytesLeft = 0
      let bytesPerSec = 0
      let filesDone = 0
      let filesTotal = 0
      let bytes = 0
      let totalBytes = 0
      for (const item of this.items.values()) {
        if (item.state === 'cancelled') continue
        if (item.state === 'started' || item.state === 'progress') running += 1
        else if (item.state === 'queued' || item.state === 'paused') waiting += 1
        else if (item.state === 'error') failed += 1
        if (item.state === 'queued' || item.state === 'started' || item.state === 'progress') {
          bytesLeft += Math.max(0, item.totalBytes - item.bytesTransferred)
          bytesPerSec += item.bytesPerSec ?? 0
        }
        filesDone += item.filesDone
        filesTotal += item.filesTotal
        bytes += item.bytesTransferred
        totalBytes += item.totalBytes
      }
      return {
        filesDone,
        filesTotal,
        percent: totalBytes > 0 ? Math.min(100, Math.round((bytes / totalBytes) * 100)) : 0,
        running,
        waiting,
        failed,
        timeLeftMs: bytesPerSec > 0 ? Math.round((bytesLeft / bytesPerSec) * 1000) : 0
      }
    },
    /** Transfers currently queued or moving bytes — drives the dock tab badge. */
    activeCount: (state): number => {
      let count = 0
      for (const item of state.items.values()) {
        if (item.state === 'queued' || item.state === 'started' || item.state === 'progress') {
          count += 1
        }
      }
      return count
    }
  },

  actions: {
    ensureSubscription(): void {
      const notify = useNotify()
      if (!this.unsubscribeSidecarDisconnected) {
        this.unsubscribeSidecarDisconnected = onEvent(EVENT_CHANNELS.sidecarDisconnected, () => {
          for (const item of this.items.values()) {
            if (IN_FLIGHT_STATES.includes(item.state)) {
              item.state = 'error'
              item.bytesPerSec = 0
              item.etaMs = 0
              item.error = 'Background service disconnected'
              item.reconnectRequired = true
              recordBatchOutcome({ ...item }, this.items, notify)
            }
          }
        })
      }
      if (this.unsubscribe) {
        return
      }
      for (const timer of batchTimers.values()) clearTimeout(timer)
      batchTimers.clear()
      batches.clear()
      summaryExcludedIds.clear()
      this.unsubscribe = onEvent<TransferEvent>(EVENT_CHANNELS.transferEvent, (evt) => {
        const existing = this.items.get(evt.transferId)
        const item: TransferItemState = {
          transferId: evt.transferId,
          sessionId: evt.sessionId ?? existing?.sessionId ?? '',
          kind: evt.kind,
          state: evt.state,
          localPath: evt.localPath ?? existing?.localPath ?? '',
          remotePath: evt.remotePath ?? existing?.remotePath ?? '',
          isDir: evt.isDir ?? existing?.isDir ?? false,
          bytesTransferred: evt.bytesTransferred ?? existing?.bytesTransferred ?? 0,
          totalBytes: evt.totalBytes ?? existing?.totalBytes ?? 0,
          bytesPerSec: evt.bytesPerSec ?? 0,
          etaMs: evt.etaMs ?? 0,
          filesDone: evt.filesDone ?? existing?.filesDone ?? 0,
          filesTotal: evt.filesTotal ?? existing?.filesTotal ?? 0,
          error: evt.error,
          reconnectRequired: evt.reconnectRequired,
          restartRequired: evt.restartRequired
        }
        this.items.set(evt.transferId, item)
        if (evt.state === 'done' || evt.state === 'error' || evt.state === 'cancelled') {
          recordBatchOutcome({ ...item }, this.items, notify)
        } else if (evt.state === 'paused' && batches.has(item.sessionId)) {
          scheduleBatchSettle(item.sessionId, this.items, notify)
        }
        if (evt.state === 'done') {
          if (item.kind === 'upload' && item.sessionId && item.remotePath) {
            const targetDir = parentPosixDir(item.remotePath)
            if (targetDir) {
              const remoteFs = useRemoteFsStore()
              scheduleDestinationRefresh(`remote:${item.sessionId}:${targetDir}`, () =>
                remoteFs.refreshSessionIfViewing(item.sessionId, targetDir)
              )
            }
          } else if (item.kind === 'download' && item.localPath) {
            const targetDir = parentLocalDir(item.localPath)
            if (targetDir) {
              const localFs = useLocalFsStore()
              scheduleDestinationRefresh(`local:${targetDir}`, () => localFs.refreshIfViewing(targetDir))
            }
          }
        }
      })
    },

    excludeFromSummary(transferIds: string[]): void {
      for (const id of transferIds) summaryExcludedIds.add(id)
    },

    async enqueue(
      sessionId: string,
      kind: TransferKind,
      localPath: string,
      remotePath: string,
      isDir = false,
      createParents?: boolean,
      selectedLocalDownloadRoot?: string
    ): Promise<void> {
      this.ensureSubscription()
      const result = await invoke<TransferEnqueueResult>(INVOKE_CHANNELS.transferEnqueue, {
        sessionId,
        kind,
        localPath,
        remotePath,
        isDir,
        ...(createParents ? { createParents } : {}),
        ...(selectedLocalDownloadRoot ? { selectedLocalDownloadRoot } : {})
      })
      // Main-side push()/run() can broadcast 'queued'/'started' transfer
      // events synchronously before this invoke() resolves. Only seed the
      // initial snapshot if nothing has arrived yet, or if it hasn't
      // progressed past 'queued' — never clobber state that's already moved
      // on (started/progress/done/error), which for a fast/small transfer
      // could otherwise permanently erase a terminal state no further event
      // will ever correct.
      const existing = this.items.get(result.transferId)
      if (!existing || existing.state === 'queued') {
        this.items.set(result.transferId, {
          transferId: result.transferId,
          sessionId,
          kind,
          state: 'queued',
          localPath,
          remotePath,
          isDir,
          bytesTransferred: 0,
          totalBytes: 0,
          bytesPerSec: 0,
          etaMs: 0,
          filesDone: 0,
          filesTotal: 0
        })
      } else {
        existing.sessionId ||= sessionId
        existing.localPath ||= localPath
        existing.remotePath ||= remotePath
        existing.isDir ||= isDir
      }
    },

    async cancel(transferId: string): Promise<void> {
      try {
        await invoke<void>(INVOKE_CHANNELS.transferCancel, transferId)
      } catch (error) {
        useNotify().error('Cancel transfer failed', error instanceof Error ? error.message : String(error))
      }
    },

    async pause(transferId: string): Promise<void> {
      try {
        await invoke<void>(INVOKE_CHANNELS.transferPause, transferId)
      } catch (error) {
        useNotify().error('Pause transfer failed', error instanceof Error ? error.message : String(error))
      }
    },

    async retry(transferId: string, restart = false): Promise<void> {
      try {
        await invoke<void>(INVOKE_CHANNELS.transferRetry, transferId, restart)
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        const item = this.items.get(transferId)
        if (item) item.error = msg
        useNotify().error('Retry transfer failed', msg)
      }
    },

    async retryAllFailed(): Promise<void> {
      for (const item of [...this.items.values()]) {
        if (item.state === 'error' && !item.reconnectRequired) {
          await this.retry(item.transferId, Boolean(item.restartRequired))
        }
      }
    },

    async pauseAll(): Promise<void> {
      for (const item of waitingFirst(this.items)) {
        if (item.state === 'queued' || item.state === 'started' || item.state === 'progress') {
          await this.pause(item.transferId)
        }
      }
    },

    async cancelAll(): Promise<void> {
      for (const item of waitingFirst(this.items)) {
        if (['queued', 'started', 'progress', 'paused'].includes(item.state)) {
          await this.cancel(item.transferId)
        }
      }
    },

    /** Removes completed, failed, and cancelled transfers from the in-memory queue view. */
    clearFinished(): void {
      for (const [id, item] of this.items.entries()) {
        if (item.state === 'done' || item.state === 'error' || item.state === 'cancelled') {
          this.items.delete(id)
        }
      }
    }
  }
})
