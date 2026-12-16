import { handle } from './envelope'
import { failValidation, optionalBoolean, requireEnum, requireNonEmptyString, requireObject } from './validation'
import { INVOKE_CHANNELS, type TransferEnqueueRequest, type TransferEnqueueResult } from '../../shared/contract'
import { TransferQueue } from '../transfer/TransferQueue'

/** Registers handlers for enqueueing and cancelling transfers. */
export function registerTransferHandlers(): void {
  handle<TransferEnqueueResult>(INVOKE_CHANNELS.transferEnqueue, (req) => {
    const request = requireObject(req, INVOKE_CHANNELS.transferEnqueue) as unknown as TransferEnqueueRequest
    const sessionId = requireNonEmptyString(request.sessionId, 'sessionId', INVOKE_CHANNELS.transferEnqueue)
    const kind = requireEnum(request.kind, ['upload', 'download'] as const, 'kind', INVOKE_CHANNELS.transferEnqueue)
    const localPath = requireNonEmptyString(request.localPath, 'localPath', INVOKE_CHANNELS.transferEnqueue)
    const remotePath = requireNonEmptyString(request.remotePath, 'remotePath', INVOKE_CHANNELS.transferEnqueue)
    const isDir = optionalBoolean(request.isDir, 'isDir', INVOKE_CHANNELS.transferEnqueue) ?? false
    const createParents = optionalBoolean(request.createParents, 'createParents', INVOKE_CHANNELS.transferEnqueue) ?? false
    const selectedLocalDownloadRoot = request.selectedLocalDownloadRoot === undefined
      ? undefined
      : requireNonEmptyString(request.selectedLocalDownloadRoot, 'selectedLocalDownloadRoot', INVOKE_CHANNELS.transferEnqueue)
    if (selectedLocalDownloadRoot !== undefined && (kind !== 'download' || isDir)) {
      failValidation(INVOKE_CHANNELS.transferEnqueue, 'selectedLocalDownloadRoot is only valid for single-file downloads')
    }
    const queue = TransferQueue.getInstance()
    const transferId = isDir
      ? queue.enqueueTree(sessionId, kind, localPath, remotePath)
      : selectedLocalDownloadRoot !== undefined
        ? queue.enqueue(sessionId, kind, localPath, remotePath, createParents, selectedLocalDownloadRoot)
        : createParents
          ? queue.enqueue(sessionId, kind, localPath, remotePath, true)
          : queue.enqueue(sessionId, kind, localPath, remotePath)
    return { transferId }
  })

  handle<void>(INVOKE_CHANNELS.transferCancel, (transferId) => {
    TransferQueue.getInstance().cancel(requireNonEmptyString(transferId, 'transferId', INVOKE_CHANNELS.transferCancel))
  })

  handle<void>(INVOKE_CHANNELS.transferRetry, (transferId, restart) => {
    TransferQueue.getInstance().retry(
      requireNonEmptyString(transferId, 'transferId', INVOKE_CHANNELS.transferRetry),
      optionalBoolean(restart, 'restart', INVOKE_CHANNELS.transferRetry) ?? false
    )
  })

  handle<void>(INVOKE_CHANNELS.transferPause, (transferId) => {
    TransferQueue.getInstance().pause(requireNonEmptyString(transferId, 'transferId', INVOKE_CHANNELS.transferPause))
  })
}
