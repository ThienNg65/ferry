import { handle } from './envelope'
import {
  failValidation,
  optionalBoolean,
  requireArray,
  requireBoolean,
  requireEnum,
  requireNonEmptyString,
  requireObject,
  requireString,
  requireStringArray
} from './validation'
import {
  INVOKE_CHANNELS,
  type CompareRequest,
  type CompareRow,
  type FileDiffRequest,
  type FileDiffResult,
  type SyncDirection,
  type SyncOptions,
  type SyncPlan,
  type SyncRunResult,
  type SyncSymlinkPolicy
} from '../../shared/contract'
import { diffLocalAndRemote } from '../diff/FileDiffService'
import { compareTrees, previewSync, runSync, summarizeSync } from '../sync/SyncService'
import { OperationRegistry } from '../operations/OperationRegistry'
import { requirePro } from '../license/LicenseService'

const SYNC_DIRECTIONS: readonly SyncDirection[] = ['push', 'pull']
const SYNC_SYMLINK_POLICIES: readonly SyncSymlinkPolicy[] = ['skip', 'follow']

function validateExcludePatterns(value: unknown, channel: string): string[] | undefined {
  if (value === undefined) return undefined
  const raw = requireStringArray(value, 'excludePatterns', channel)
  if (raw.length > 100) {
    failValidation(channel, `${channel} allows at most 100 excludePatterns`)
  }
  return raw.map((pattern) => {
    const trimmed = pattern.trim()
    if (!trimmed || trimmed.length > 256) {
      failValidation(channel, `${channel} requires each excludePatterns entry to be 1-256 characters`)
    }
    return trimmed
  })
}

function validateSyncOptions(value: unknown, channel: string): SyncOptions {
  const obj = requireObject(value, channel)
  const excludePatterns = validateExcludePatterns(obj.excludePatterns, channel)
  const symlinkPolicy =
    obj.symlinkPolicy === undefined
      ? undefined
      : requireEnum(obj.symlinkPolicy, SYNC_SYMLINK_POLICIES, 'symlinkPolicy', channel)
  return {
    sessionId: requireNonEmptyString(obj.sessionId, 'sessionId', channel),
    localPath: requireNonEmptyString(obj.localPath, 'localPath', channel),
    remotePath: requireNonEmptyString(obj.remotePath, 'remotePath', channel),
    direction: requireEnum(obj.direction, SYNC_DIRECTIONS, 'direction', channel),
    deleteExtras: requireBoolean(obj.deleteExtras, 'deleteExtras', channel),
    ...(excludePatterns !== undefined ? { excludePatterns } : {}),
    ...(symlinkPolicy !== undefined ? { symlinkPolicy } : {})
  }
}

/** Registers one-way directory sync (mirror) handlers. */
export function registerSyncHandlers(): void {
  handle<SyncPlan>(INVOKE_CHANNELS.syncPreview, async (options) => {
    const opts = validateSyncOptions(options, INVOKE_CHANNELS.syncPreview)
    requirePro('folder_sync')
    return previewSync(opts)
  })

  handle<CompareRow[]>(INVOKE_CHANNELS.syncCompare, (req) => {
    const channel = INVOKE_CHANNELS.syncCompare
    const obj = requireObject(req, channel)
    const request: CompareRequest = {
      sessionId: requireNonEmptyString(obj.sessionId, 'sessionId', channel),
      localPath: requireNonEmptyString(obj.localPath, 'localPath', channel),
      remotePath: requireNonEmptyString(obj.remotePath, 'remotePath', channel)
    }
    requirePro('folder_sync')
    return compareTrees(request)
  })

  handle<FileDiffResult>(INVOKE_CHANNELS.syncDiffFiles, (req) => {
    const channel = INVOKE_CHANNELS.syncDiffFiles
    const obj = requireObject(req, channel)
    const request: FileDiffRequest = {
      sessionId: requireNonEmptyString(obj.sessionId, 'sessionId', channel),
      localPath: requireNonEmptyString(obj.localPath, 'localPath', channel),
      remotePath: requireNonEmptyString(obj.remotePath, 'remotePath', channel)
    }
    if (obj.localContent !== undefined) {
      request.localContent = requireString(obj.localContent, 'localContent', channel)
    }
    const viaSudo = optionalBoolean(obj.viaSudo, 'viaSudo', channel)
    if (viaSudo !== undefined) {
      request.viaSudo = viaSudo
    }
    return diffLocalAndRemote(request)
  })

  handle<SyncRunResult>(INVOKE_CHANNELS.syncRun, async (payload) => {
    const channel = INVOKE_CHANNELS.syncRun
    const obj = requireObject(payload, channel)
    const requestId = requireNonEmptyString(obj.requestId, 'requestId', channel)
    const opts = validateSyncOptions(obj.options, channel)
    requirePro('folder_sync')
    const planObj = requireObject(obj.approvedPlan, channel)
    const rawToTransfer = requireArray(planObj.toTransfer, 'approvedPlan.toTransfer', channel)
    const toTransfer: SyncPlan['toTransfer'] = rawToTransfer.map((rawEntry) => {
      const entry = requireObject(rawEntry, channel)
      const relPath = requireNonEmptyString(entry.relPath, 'approvedPlan.toTransfer[].relPath', channel)
      if (typeof entry.size !== 'number' || !Number.isFinite(entry.size) || entry.size < 0) {
        failValidation(channel, `${channel} requires "approvedPlan.toTransfer[].size" to be a non-negative finite number`)
      }
      const action =
        entry.action === undefined
          ? undefined
          : requireEnum(entry.action, ['new', 'overwrite'] as const, 'approvedPlan.toTransfer[].action', channel)
      return {
        relPath,
        size: entry.size,
        ...(action !== undefined ? { action } : {})
      }
    })
    const toDelete = requireStringArray(planObj.toDelete, 'approvedPlan.toDelete', channel).map((p) =>
      requireNonEmptyString(p, 'approvedPlan.toDelete[]', channel)
    )
    if (
      planObj.totalBytes !== undefined &&
      (typeof planObj.totalBytes !== 'number' || !Number.isFinite(planObj.totalBytes) || planObj.totalBytes < 0)
    ) {
      failValidation(channel, `${channel} requires "approvedPlan.totalBytes" to be a non-negative finite number`)
    }
    if (
      planObj.excludedCount !== undefined &&
      (typeof planObj.excludedCount !== 'number' || !Number.isInteger(planObj.excludedCount) || planObj.excludedCount < 0)
    ) {
      failValidation(channel, `${channel} requires "approvedPlan.excludedCount" to be a non-negative integer`)
    }
    const approvedPlan: SyncPlan = {
      toTransfer,
      toDelete,
      totalBytes: typeof planObj.totalBytes === 'number' ? planObj.totalBytes : 0,
      ...(typeof planObj.excludedCount === 'number' ? { excludedCount: planObj.excludedCount } : {})
    }
    const verb = opts.direction === 'push' ? 'local → remote' : 'remote → local'
    return OperationRegistry.getInstance().run(
      { kind: 'sync', sessionId: opts.sessionId, label: `Syncing (${verb})`, cancellable: true, requestId },
      (ctx) => runSync(opts, approvedPlan, ctx),
      summarizeSync
    )
  })
}
