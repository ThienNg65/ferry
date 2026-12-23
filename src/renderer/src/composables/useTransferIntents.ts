import { onScopeDispose, ref } from 'vue'
import {
  INVOKE_CHANNELS,
  type FileEntry,
  type LocalUploadScanResult,
  type MonitorDiskUsage
} from '@shared/contract'
import { invoke, IpcError } from '../api'
import { useCompanionStore } from '../stores/companion.store'
import { useLocalFsStore } from '../stores/localFs.store'
import { useMonitorStore } from '../stores/monitor.store'
import { useRemoteFsStore } from '../stores/remoteFs.store'
import { useSessionsStore } from '../stores/sessions.store'
import { useTransferQueueStore } from '../stores/transferQueue.store'
import { evaluateTransferPreFlight } from '../utils/companionGuardrails'
import { resolveConflicts, type ConflictChoice } from '../utils/resolveConflicts'
import { useConfirm } from './useConfirm'
import { useNotify } from './useNotify'

export interface TransferIntent {
  sessionId: string
  direction: 'upload' | 'download'
  localPath: string
  remotePath: string
  isDir: boolean
  targetName: string
  sourceSize: number | null
  sourceModifiedAt: string | null
  createParents?: boolean
  selectedLocalDownloadRoot?: string
  staged?: boolean
}

export function useTransferIntents() {
  const companion = useCompanionStore()
  const localFs = useLocalFsStore()
  const remoteFs = useRemoteFsStore()
  const sessions = useSessionsStore()
  const transfers = useTransferQueueStore()
  const monitor = useMonitorStore()
  const notify = useNotify()
  const confirm = useConfirm()

  const transferConflict = ref<{
    intents: TransferIntent[]
    targets: FileEntry[]
    conflicts: Array<{ intent: TransferIntent; target: FileEntry }>
  } | null>(null)

  function buildTransferIntent(sourceSide: 'local' | 'remote', entry: { path: string; name: string; isDir: boolean; size?: number; modifiedAt?: string | null }, sessionId: string, targetDir?: string): TransferIntent | null {
    if (entry.name.includes('/') || entry.name.includes('\\') || entry.name === '..' || entry.name === '.') {
      notify.error('Security warning', 'Invalid file name detected. Transfer aborted.')
      return null
    }
    const source = { sourceSize: entry.size ?? null, sourceModifiedAt: entry.modifiedAt ?? null }
    if (sourceSide === 'local') {
      const remoteBase = targetDir ?? remoteFs.currentPath
      if (!remoteBase) {
        return null
      }
      const remoteTarget = `${remoteBase.replace(/\/+$/, '')}/${entry.name}`
      return { sessionId, direction: 'upload', localPath: entry.path, remotePath: remoteTarget, isDir: entry.isDir, targetName: entry.name, ...source }
    } else {
      const localBase = targetDir ?? localFs.currentPath
      if (!localBase) {
        return null
      }
      const localDir = localBase.replace(/[/\\]+$/, '')
      const sep = localBase.includes('\\') ? '\\' : '/'
      const localTarget = `${localDir}${sep}${entry.name}`
      return { sessionId, direction: 'download', localPath: localTarget, remotePath: entry.path, isDir: entry.isDir, targetName: entry.name, ...source }
    }
  }

  async function checkAndQueueTransfers(intents: TransferIntent[], targetStore: { entries: FileEntry[] }, onQueued?: () => void): Promise<void> {
    const conflicts: Array<{ intent: TransferIntent; target: FileEntry }> = []
    for (const intent of intents) {
      const caseInsensitive = intent.direction === 'download' && intent.localPath.includes('\\')
      const needle = caseInsensitive ? intent.targetName.toLowerCase() : intent.targetName
      const target = targetStore.entries.find((e) => (caseInsensitive ? e.name.toLowerCase() : e.name) === needle)
      if (target) {
        conflicts.push({ intent, target })
      }
    }
    if (conflicts.length > 0) {
      if (transferConflict.value) {
        cleanupUnusedStagedPaths(transferConflict.value.intents, [])
      }
      transferConflict.value = { intents, targets: [...targetStore.entries], conflicts }
      return
    }
    await enqueueIntents(intents, onQueued)
  }

  async function enqueueIntents(intents: TransferIntent[], onQueued?: () => void): Promise<void> {
    if (intents.length === 0) return
    const uploads = intents.filter((i) => i.direction === 'upload')
    let nestedScan: LocalUploadScanResult | null = null
    let remoteDisk: MonitorDiskUsage | null | undefined = monitor.latest?.disk

    if (uploads.length > 0 && !companion.quietMode) {
      const dirPaths = uploads.filter((u) => u.isDir).map((u) => u.localPath)
      const firstUpload = uploads[0]
      const targetDir = firstUpload.remotePath.slice(0, Math.max(1, firstUpload.remotePath.lastIndexOf('/'))) || remoteFs.currentPath || '/'

      const [scanRes, diskRes] = await Promise.all([
        dirPaths.length > 0
          ? invoke<LocalUploadScanResult>(INVOKE_CHANNELS.fsLocalScanUploadPaths, { paths: dirPaths }).catch(() => null)
          : Promise.resolve(null),
        firstUpload.sessionId
          ? invoke<MonitorDiskUsage | null>(INVOKE_CHANNELS.fsRemoteDiskUsage, firstUpload.sessionId, targetDir).catch(() => null)
          : Promise.resolve(null)
      ])
      nestedScan = scanRes
      if (diskRes) {
        remoteDisk = diskRes
      }
    }

    const handedOff = new Set<TransferIntent>()
    try {
      const preFlight = evaluateTransferPreFlight(intents, remoteDisk, nestedScan)
      if (preFlight.warnings.length > 0 && !companion.quietMode) {
        const proceed = await confirm({
          title: 'Ferry Companion: pre-flight safety check',
          body: preFlight.warnings.join('\n\n'),
          items: preFlight.sensitiveFiles.length > 0 ? preFlight.sensitiveFiles : undefined,
          confirmLabel: 'Transfer anyway',
          confirmColor: 'warning'
        })
        if (!proceed) {
          cleanupUnusedStagedPaths(intents, [])
          return
        }
      }
      for (const intent of intents) {
        try {
          await transfers.enqueue(
            intent.sessionId,
            intent.direction,
            intent.localPath,
            intent.remotePath,
            intent.isDir,
            intent.createParents,
            intent.selectedLocalDownloadRoot
          )
          handedOff.add(intent)
          onQueued?.()
        } catch (err) {
          // If the IPC timed out or the sidecar disconnected, the backend may have already queued this item.
          // Retain its staged source rather than deleting a file an active upload could still be reading.
          if (isAmbiguousEnqueueError(err)) {
            handedOff.add(intent)
          }
          throw err
        }
      }
    } catch (e) {
      cleanupUnusedStagedPaths(intents, [...handedOff])
      throw e
    }
  }

  function isAmbiguousEnqueueError(err: unknown): boolean {
    // invoke() throws IpcError only when main/sidecar returned an explicit { ok: false } refusal.
    // Plain Errors (RPC timeout, sidecar disconnect, transport failure) may have already queued the transfer.
    return !(err instanceof IpcError)
  }

  function cleanupUnusedStagedPaths(allIntents: TransferIntent[], keptIntents: TransferIntent[]): void {
    const keptPaths = new Set(keptIntents.map((i) => i.localPath))
    const unusedPaths = allIntents
      .filter((i) => i.direction === 'upload' && i.staged === true && !keptPaths.has(i.localPath))
      .map((i) => i.localPath)
    if (unusedPaths.length > 0) {
      void invoke<void>(INVOKE_CHANNELS.fsLocalCleanupStagedDrop, { paths: unusedPaths }).catch(() => undefined)
    }
  }

  function dismissTransferConflict(): void {
    const conflict = transferConflict.value
    if (!conflict) return
    transferConflict.value = null
    cleanupUnusedStagedPaths(conflict.intents, [])
  }

  async function resolveTransferConflict(choice: ConflictChoice): Promise<void> {
    const conflict = transferConflict.value
    if (!conflict) return
    transferConflict.value = null
    const resolved = resolveConflicts(conflict.intents, conflict.targets, choice)
    cleanupUnusedStagedPaths(conflict.intents, resolved)
    try {
      await enqueueIntents(resolved)
    } catch (e) {
      notify.error('Transfer failed', e instanceof Error ? e.message : String(e))
    }
  }

  async function withStartReport(total: number, start: (onQueued: () => void) => Promise<void>): Promise<void> {
    let queued = 0
    try {
      await start(() => queued++)
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e)
      notify.error('Could not start transfer', total > 1 ? `${queued} of ${total} were queued. ${reason}` : reason)
    }
  }

  onScopeDispose(() => {
    if (transferConflict.value) {
      cleanupUnusedStagedPaths(transferConflict.value.intents, [])
      transferConflict.value = null
    }
  })

  /** Uploads or downloads `entries`, which belong to `sourceSide`, into the other pane's current directory. */
  async function transferEntries(sourceSide: 'local' | 'remote', entries: FileEntry[]): Promise<void> {
    const sessionId = sessions.activeSessionId
    if (!sessionId) return
    const intents: TransferIntent[] = []
    for (const entry of entries) {
      const intent = buildTransferIntent(sourceSide, entry, sessionId)
      if (intent) intents.push(intent)
    }
    if (intents.length === 0) return
    const targetStore = sourceSide === 'local' ? remoteFs : localFs
    await withStartReport(intents.length, (onQueued) => checkAndQueueTransfers(intents, targetStore, onQueued))
  }

  return {
    transferConflict,
    buildTransferIntent,
    checkAndQueueTransfers,
    enqueueIntents,
    dismissTransferConflict,
    resolveTransferConflict,
    withStartReport,
    transferEntries
  }
}
