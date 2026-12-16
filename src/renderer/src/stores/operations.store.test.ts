import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { EVENT_CHANNELS, type OperationEvent } from '@shared/contract'
import { useOperationsStore } from './operations.store'
import { useIpcActivityStore } from './ipcActivity.store'
import { useSessionsStore } from './sessions.store'
import { useTransferQueueStore } from './transferQueue.store'
import { useGlobalActivity } from '../composables/useGlobalActivity'

const eventHandlers = new Map<string, Set<(evt: unknown) => void>>()

vi.mock('../api', () => ({
  invoke: vi.fn().mockResolvedValue(undefined),
  onEvent: vi.fn((channel: string, cb: (evt: unknown) => void) => {
    let set = eventHandlers.get(channel)
    if (!set) {
      set = new Set()
      eventHandlers.set(channel, set)
    }
    set.add(cb)
    return () => {
      set?.delete(cb)
    }
  }),
  IpcError: class IpcError extends Error {
    code: string
    constructor(code: string, message: string) {
      super(message)
      this.code = code
    }
  }
}))

vi.mock('../composables/useNotify', () => ({
  useNotify: () => ({
    success: vi.fn(),
    error: vi.fn(),
    prompt: vi.fn()
  })
}))

vi.mock('./remoteFs.store', () => ({
  useRemoteFsStore: () => ({
    loading: false,
    clearSession: vi.fn(),
    loadForSession: vi.fn(),
    refreshSessionIfViewing: vi.fn()
  })
}))

vi.mock('./localFs.store', () => ({
  useLocalFsStore: () => ({
    loading: false,
    currentPath: '',
    error: null,
    load: vi.fn(),
    refreshIfViewing: vi.fn()
  })
}))

vi.mock('./terminalStreams.store', () => ({
  useTerminalStreamsStore: () => ({
    ensureTerminal: vi.fn().mockResolvedValue('term-1'),
    disposeForSession: vi.fn().mockResolvedValue(undefined)
  })
}))

vi.mock('./tailStreams.store', () => ({
  useTailStreamsStore: () => ({
    closeForSession: vi.fn().mockResolvedValue(undefined),
    rebindSession: vi.fn()
  })
}))

vi.mock('./monitor.store', () => ({
  useMonitorStore: () => ({
    clearSession: vi.fn()
  })
}))

function emit(channel: string, payload: unknown): void {
  for (const cb of [...(eventHandlers.get(channel) ?? [])]) {
    cb(payload)
  }
}

describe('operations.store & global activity disconnect recovery', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    eventHandlers.clear()
    vi.clearAllMocks()
  })

  it('transitions started/progress operations to error on sidecar:disconnected while keeping done/cancelled untouched', () => {
    const operations = useOperationsStore()
    operations.ensureSubscription()

    emit(EVENT_CHANNELS.operationEvent, {
      operationId: 'op-started',
      kind: 'extract-remote',
      state: 'started',
      label: 'Extracting a.zip',
      startedAt: 1000,
      cancellable: true
    } satisfies OperationEvent)
    emit(EVENT_CHANNELS.operationEvent, {
      operationId: 'op-progress',
      kind: 'sync',
      state: 'progress',
      label: 'Syncing files',
      startedAt: 1100,
      cancellable: true,
      progressCurrent: 5,
      progressTotal: 10,
      progressUnit: 'items'
    } satisfies OperationEvent)
    emit(EVENT_CHANNELS.operationEvent, {
      operationId: 'op-done',
      kind: 'compress-local',
      state: 'done',
      label: 'Compressed b.zip',
      startedAt: 1200,
      cancellable: false
    } satisfies OperationEvent)
    emit(EVENT_CHANNELS.operationEvent, {
      operationId: 'op-cancelled',
      kind: 'delete-remote',
      state: 'cancelled',
      label: 'Deleted old',
      startedAt: 1300,
      cancellable: true
    } satisfies OperationEvent)

    expect(operations.runningCount).toBe(2)

    emit(EVENT_CHANNELS.sidecarDisconnected, { reason: 'Sidecar crashed' })

    expect(operations.runningCount).toBe(0)
    expect(operations.items.get('op-started')?.state).toBe('error')
    expect(operations.items.get('op-started')?.error).toBe('Background service disconnected')
    expect(operations.items.get('op-progress')?.state).toBe('error')
    expect(operations.items.get('op-progress')?.error).toBe('Background service disconnected')
    expect(operations.items.get('op-done')?.state).toBe('done')
    expect(operations.items.get('op-cancelled')?.state).toBe('cancelled')
  })

  it('clears useGlobalActivity().isBusy when sidecar:disconnected fires across ipcActivity, sessions, transferQueue, and operations', () => {
    const ipcActivity = useIpcActivityStore()
    const sessions = useSessionsStore()
    const transfers = useTransferQueueStore()
    const operations = useOperationsStore()

    sessions.ensureStatusSubscription()
    transfers.ensureSubscription()
    operations.ensureSubscription()

    const { isBusy } = useGlobalActivity()
    expect(isBusy.value).toBe(false)

    ipcActivity.increment()
    sessions.activeTab.connecting = true
    sessions.activeTab.status = 'connecting'
    sessions.activeTab.sessionId = 'sess-1'

    emit(EVENT_CHANNELS.transferEvent, {
      transferId: 'tx-1',
      kind: 'upload',
      state: 'progress',
      sessionId: 'sess-1',
      localPath: '/tmp/a.txt',
      remotePath: '/srv/a.txt'
    })
    emit(EVENT_CHANNELS.operationEvent, {
      operationId: 'op-1',
      kind: 'extract-remote',
      state: 'progress',
      label: 'Extracting',
      sessionId: 'sess-1',
      startedAt: 1000,
      cancellable: true
    } satisfies OperationEvent)

    expect(isBusy.value).toBe(true)

    emit(EVENT_CHANNELS.sidecarDisconnected, { reason: 'Sidecar exited unexpectedly' })

    expect(ipcActivity.isBusy).toBe(false)
    expect(sessions.activeTab.connecting).toBe(false)
    expect(transfers.activeCount).toBe(0)
    expect(operations.runningCount).toBe(0)
    expect(isBusy.value).toBe(false)
  })
})
