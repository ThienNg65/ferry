import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { INVOKE_CHANNELS, type TransferState } from '@shared/contract'
import * as api from '../../api'
import { useTransferTitle } from '../../composables/useTransferTitle'
import { useTransferQueueStore } from '../transferQueue.store'

vi.mock('../../api', () => ({ invoke: vi.fn(async () => undefined), onEvent: vi.fn(() => () => {}) }))

function add(id: string, state: TransferState, extra: Record<string, unknown> = {}): void {
  useTransferQueueStore().items.set(id, {
    transferId: id,
    state,
    bytesTransferred: 0,
    totalBytes: 100,
    bytesPerSec: 0,
    filesDone: 0,
    filesTotal: 1,
    ...extra
  } as never)
}

describe('transfer panel summary and bulk actions', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('counts running, waiting and failed transfers and the time left', () => {
    add('a', 'progress', { bytesTransferred: 50, bytesPerSec: 10 })
    add('b', 'queued')
    add('c', 'paused')
    add('d', 'error')
    add('e', 'done', { bytesTransferred: 100 })

    expect(useTransferQueueStore().summary).toMatchObject({ running: 1, waiting: 2, failed: 1, timeLeftMs: 15000 })
  })

  it('retries every failure that does not need a reconnect', async () => {
    add('a', 'error')
    add('b', 'error', { reconnectRequired: true })
    add('c', 'done')

    await useTransferQueueStore().retryAllFailed()

    expect(vi.mocked(api.invoke).mock.calls).toEqual([[INVOKE_CHANNELS.transferRetry, 'a', false]])
  })

  it('pauses the running ones and cancels everything unfinished', async () => {
    add('a', 'progress')
    add('b', 'paused')
    add('c', 'done')
    add('q', 'queued')

    await useTransferQueueStore().pauseAll()
    await useTransferQueueStore().cancelAll()

    expect(vi.mocked(api.invoke).mock.calls).toEqual([
      [INVOKE_CHANNELS.transferPause, 'q'],
      [INVOKE_CHANNELS.transferPause, 'a'],
      [INVOKE_CHANNELS.transferCancel, 'b'],
      [INVOKE_CHANNELS.transferCancel, 'q'],
      [INVOKE_CHANNELS.transferCancel, 'a']
    ])
  })

  it('shows progress in the window title and restores it', async () => {
    const scope = effectScope()
    scope.run(() => useTransferTitle())
    add('a', 'progress', { bytesTransferred: 42 })
    await nextTick()
    expect(api.invoke).toHaveBeenLastCalledWith(INVOKE_CHANNELS.windowSetTitle, '42% · Ferry')

    useTransferQueueStore().items.get('a')!.state = 'done'
    await nextTick()
    expect(api.invoke).toHaveBeenLastCalledWith(INVOKE_CHANNELS.windowSetTitle, 'Ferry')
    scope.stop()
  })
})
