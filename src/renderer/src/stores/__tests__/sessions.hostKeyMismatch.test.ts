import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { INVOKE_CHANNELS } from '@shared/contract'
import * as api from '../../api'

vi.mock('../../api', () => ({
  invoke: vi.fn(),
  onEvent: vi.fn(() => () => {}),
  IpcError: class IpcError extends Error {
    code: string
    hostKey?: unknown
    constructor(code: string, message: string, hostKey?: unknown) {
      super(message)
      this.code = code
      this.hostKey = hostKey
    }
  }
}))

vi.mock('../../composables/useNotify', () => ({
  useNotify: () => ({
    success: vi.fn(),
    error: vi.fn(),
    prompt: vi.fn()
  })
}))

vi.mock('../remoteFs.store', () => ({
  useRemoteFsStore: () => ({
    loadForSession: vi.fn().mockResolvedValue(undefined),
    clearSession: vi.fn()
  })
}))

vi.mock('../terminalStreams.store', () => ({
  useTerminalStreamsStore: () => ({
    ensureTerminal: vi.fn().mockResolvedValue('term-1'),
    disposeForSession: vi.fn().mockResolvedValue(undefined)
  })
}))

vi.mock('../tailStreams.store', () => ({
  useTailStreamsStore: () => ({
    closeForSession: vi.fn().mockResolvedValue(undefined),
    rebindSession: vi.fn()
  })
}))

vi.mock('../monitor.store', () => ({
  useMonitorStore: () => ({
    clearSession: vi.fn()
  })
}))

vi.mock('../sites.store', () => ({
  useSitesStore: () => ({
    sites: [],
    fetchSites: vi.fn().mockResolvedValue(undefined)
  })
}))

describe('sessions.store host-key mismatch flow', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('captures side-by-side mismatch metadata and handles cancel vs replace retry', async () => {
    const { useSessionsStore } = await import('../sessions.store')
    const store = useSessionsStore()

    const mismatchDetails = {
      host: 'prod.example.com',
      port: 22,
      expectedFingerprint: 'SHA256:old-trusted',
      presentedFingerprint: 'SHA256:new-incoming',
      expectedAlgorithm: 'ssh-ed25519',
      presentedAlgorithm: 'rsa-sha2-512',
      expectedRecordedAt: '2026-11-01T00:00:00.000Z',
      role: 'target' as const
    }

    vi.mocked(api.invoke).mockRejectedValueOnce(
      new api.IpcError('HOST_KEY_MISMATCH', 'Host key changed', mismatchDetails)
    )

    await expect(
      store.connect({
        name: 'Prod',
        host: 'prod.example.com',
        port: 22,
        username: 'deploy',
        authMethod: 'password',
        password: 'secret'
      })
    ).rejects.toThrow('Host key changed')

    expect(store.pendingHostKeyMismatch?.hostKey).toEqual(mismatchDetails)

    store.dismissHostKeyMismatch(store.activeTabId)
    expect(store.pendingHostKeyMismatch).toBeNull()

    vi.mocked(api.invoke).mockRejectedValueOnce(
      new api.IpcError('HOST_KEY_MISMATCH', 'Host key changed', mismatchDetails)
    )
    await expect(
      store.connect({
        name: 'Prod',
        host: 'prod.example.com',
        port: 22,
        username: 'deploy',
        authMethod: 'password',
        password: 'secret'
      })
    ).rejects.toThrow('Host key changed')
    expect(store.pendingHostKeyMismatch?.hostKey?.presentedFingerprint).toBe('SHA256:new-incoming')

    vi.mocked(api.invoke).mockResolvedValueOnce({ sessionId: store.activeTab.sessionId, status: 'connected' })
    await store.acceptHostKeyAndRetry(store.activeTabId)

    expect(store.pendingHostKeyMismatch).toBeNull()
    expect(api.invoke).toHaveBeenLastCalledWith(
      INVOKE_CHANNELS.sessionOpen,
      expect.objectContaining({
        trustedHostKey: { host: 'prod.example.com', port: 22 }
      })
    )
  })
})
