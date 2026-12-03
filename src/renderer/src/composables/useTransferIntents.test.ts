// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia'
import { effectScope } from 'vue'
import { INVOKE_CHANNELS, type FileEntry } from '@shared/contract'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke, IpcError } from '../api'
import { useCompanionStore } from '../stores/companion.store'
import { useTransferQueueStore } from '../stores/transferQueue.store'
import { useTransferIntents, type TransferIntent } from './useTransferIntents'

const notifyError = vi.hoisted(() => vi.fn())
const confirm = vi.hoisted(() => vi.fn(async () => true))

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {})
}))
vi.mock('./useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: notifyError, prompt: vi.fn() })
}))
vi.mock('./useConfirm', () => ({
  useConfirm: () => confirm
}))

function stagedIntent(name: string, staged = true): TransferIntent {
  return {
    sessionId: 'sess-1',
    direction: 'upload',
    localPath: `/tmp/staged/${name}`,
    remotePath: `/remote/${name}`,
    isDir: false,
    targetName: name,
    sourceSize: 10,
    sourceModifiedAt: null,
    staged
  }
}

describe('useTransferIntents', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useCompanionStore().quietMode = true
    vi.mocked(invoke).mockResolvedValue(undefined)
  })

  it('cleans up only un-handed-off staged files when enqueueIntents fails partway through', async () => {
    const transfers = useTransferQueueStore()
    vi.spyOn(transfers, 'enqueue')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new IpcError('UNKNOWN', 'queue full'))

    const scope = effectScope()
    const api = scope.run(() => useTransferIntents())!

    const first = stagedIntent('first.txt', true)
    const second = stagedIntent('second.txt', true)
    const thirdNonStaged = stagedIntent('third.txt', false)

    await expect(api.enqueueIntents([first, second, thirdNonStaged])).rejects.toThrow('queue full')

    expect(invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.fsLocalCleanupStagedDrop, {
      paths: [second.localPath]
    })
    scope.stop()
  })

  it('cleans up skipped staged files and catches enqueue errors in resolveTransferConflict', async () => {
    const transfers = useTransferQueueStore()
    vi.spyOn(transfers, 'enqueue').mockRejectedValueOnce(new IpcError('UNKNOWN', 'enqueue failed'))

    const scope = effectScope()
    const api = scope.run(() => useTransferIntents())!

    const existing: FileEntry = { name: 'a.txt', path: '/remote/a.txt', isDir: false, isSymlink: false, size: 5, modifiedAt: null }
    const a = stagedIntent('a.txt', true)
    const b = stagedIntent('b.txt', true)

    await api.checkAndQueueTransfers([a, b], { entries: [existing] })
    expect(api.transferConflict.value).not.toBeNull()

    await expect(api.resolveTransferConflict('skip')).resolves.toBeUndefined()
    expect(invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.fsLocalCleanupStagedDrop, { paths: [a.localPath] })
    expect(invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.fsLocalCleanupStagedDrop, { paths: [b.localPath] })
    expect(notifyError).toHaveBeenCalledWith('Transfer failed', 'enqueue failed')
    scope.stop()
  })

  it('cleans up pending conflict staged files on scope dispose', async () => {
    const scope = effectScope()
    const api = scope.run(() => useTransferIntents())!

    const existing: FileEntry = { name: 'a.txt', path: '/remote/a.txt', isDir: false, isSymlink: false, size: 5, modifiedAt: null }
    const a = stagedIntent('a.txt', true)
    const nonStaged = stagedIntent('b.txt', false)

    await api.checkAndQueueTransfers([a, nonStaged], { entries: [existing] })
    expect(api.transferConflict.value).not.toBeNull()

    scope.stop()

    expect(invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.fsLocalCleanupStagedDrop, { paths: [a.localPath] })
    expect(api.transferConflict.value).toBeNull()
  })

  it('retains staged paths when enqueue fails with a non-IpcError transport/timeout error', async () => {
    const transfers = useTransferQueueStore()
    vi.spyOn(transfers, 'enqueue').mockRejectedValueOnce(new Error('Sidecar RPC timed out'))

    const scope = effectScope()
    const api = scope.run(() => useTransferIntents())!
    const staged = stagedIntent('upload.txt', true)

    await expect(api.enqueueIntents([staged])).rejects.toThrow('Sidecar RPC timed out')
    expect(invoke).not.toHaveBeenCalledWith(
      INVOKE_CHANNELS.fsLocalCleanupStagedDrop,
      expect.anything()
    )
    scope.stop()
  })
})
