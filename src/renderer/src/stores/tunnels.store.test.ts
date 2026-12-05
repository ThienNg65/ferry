import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EVENT_CHANNELS, INVOKE_CHANNELS, type ActiveTunnelInfo } from '@shared/contract'
import { invoke, onEvent } from '../api'
import { useTunnelsStore } from './tunnels.store'

vi.mock('../api', () => ({
  invoke: vi.fn(),
  onEvent: vi.fn()
}))

vi.mock('../composables/useNotify', () => ({
  useNotify: () => ({ success: vi.fn(), error: vi.fn(), prompt: vi.fn() })
}))

describe('tunnels.store', () => {
  const listeners = new Map<string, Array<(payload: unknown) => void>>()

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    listeners.clear()
    vi.mocked(onEvent).mockImplementation((channel: string, cb: (payload: unknown) => void) => {
      const list = listeners.get(channel) ?? []
      list.push(cb)
      listeners.set(channel, list)
      return () => {
        const next = (listeners.get(channel) ?? []).filter((fn) => fn !== cb)
        listeners.set(channel, next)
      }
    })
  })

  it('clears tunnels on sidecarDisconnected and re-hydrates on sidecarReady', async () => {
    const sampleTunnel: ActiveTunnelInfo = {
      sessionId: 'sess-1',
      ruleId: 'rule-1',
      name: 'DB',
      type: 'local',
      bindHost: '127.0.0.1',
      bindPort: 5432,
      targetHost: '127.0.0.1',
      targetPort: 5432,
      status: 'active',
      activeConnections: 0,
      bytesIn: 0,
      bytesOut: 0,
      startedAt: 1700000000000,
      exposedExternally: false
    }
    vi.mocked(invoke)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([sampleTunnel])

    const store = useTunnelsStore()
    store.ensureSubscription()
    await Promise.resolve()

    expect(invoke).toHaveBeenCalledTimes(1)
    expect(store.tunnels).toEqual([])
    expect(store.hydrated).toBe(true)

    for (const cb of listeners.get(EVENT_CHANNELS.sidecarDisconnected) ?? []) {
      cb({ reason: 'lost' })
    }
    expect(store.hydrated).toBe(false)

    for (const cb of listeners.get(EVENT_CHANNELS.sidecarReady) ?? []) {
      cb({})
    }
    await Promise.resolve()
    await Promise.resolve()

    expect(invoke).toHaveBeenCalledTimes(2)
    expect(invoke).toHaveBeenLastCalledWith(INVOKE_CHANNELS.tunnelsList)
    expect(store.hydrated).toBe(true)
    expect(store.tunnels).toEqual([sampleTunnel])
  })

  it('soft-gates start() on Free (port_forwarding) and allows it on Pro', async () => {
    const { useLicenseStore } = await import('./license.store')
    const { useUpgradeDialog } = await import('../composables/useUpgradeDialog')
    const license = useLicenseStore()
    const upgrade = useUpgradeDialog()
    upgrade.close()

    const rule = {
      id: 'rule-1',
      type: 'local' as const,
      bindHost: '127.0.0.1',
      bindPort: 5432,
      targetHost: '127.0.0.1',
      targetPort: 5432
    }
    const store = useTunnelsStore()
    expect(await store.start('sess-1', rule)).toBeNull()
    expect(invoke).not.toHaveBeenCalled()
    await vi.dynamicImportSettled()
    expect(upgrade.isOpen.value).toBe(true)
    expect(upgrade.feature.value).toBe('port_forwarding')

    license.status = { ...license.status, tier: 'personal', isPro: true }
    vi.mocked(invoke).mockResolvedValueOnce({
      sessionId: 'sess-1',
      ruleId: 'rule-1',
      name: 'DB',
      type: 'local',
      bindHost: '127.0.0.1',
      bindPort: 5432,
      targetHost: '127.0.0.1',
      targetPort: 5432,
      status: 'active',
      activeConnections: 0,
      bytesIn: 0,
      bytesOut: 0,
      startedAt: 1,
      exposedExternally: false
    })
    const started = await store.start('sess-1', rule)
    expect(started?.status).toBe('active')
    expect(invoke).toHaveBeenCalledWith(INVOKE_CHANNELS.tunnelsStart, { sessionId: 'sess-1', rule })
  })
})
