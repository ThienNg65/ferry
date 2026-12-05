import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Site, TunnelRule, TunnelStatusEvent } from '../../shared/contract'

let isProMock = false
let siteMock: Site | undefined
const startAutoTunnelsMock = vi.fn(async () => ({ started: [], failed: [] }))
const listeners = new Set<(event: TunnelStatusEvent) => void>()

vi.mock('../license/LicenseService', () => ({
  LicenseService: {
    getInstance: () => ({
      isPro: () => isProMock,
      requirePro: () => {}
    })
  },
  requirePro: () => {}
}))

vi.mock('../sites/SiteStore', () => ({
  SiteStore: {
    getInstance: () => ({
      getRaw: () => siteMock,
      getDecryptedSecrets: () => ({}),
      getDecryptedJumpHosts: () => [],
      getDecryptedProxy: () => undefined
    })
  }
}))

vi.mock('./PortForwardingManager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./PortForwardingManager')>()
  const pfm = new actual.PortForwardingManager()
  pfm.onChange((event) => {
    for (const listener of listeners) listener(event)
  })
  pfm.startAutoTunnels = startAutoTunnelsMock
  return {
    ...actual,
    PortForwardingManager: {
      getInstance: () => pfm
    }
  }
})

const { SessionManager } = await import('./SessionManager')

function makeSite(tunnels: TunnelRule[]): Site {
  const now = new Date().toISOString()
  return {
    id: 'site-1',
    name: 'Test',
    host: 'example.com',
    port: 22,
    username: 'user',
    authMethod: 'password',
    hasPassword: true,
    hasPassphrase: false,
    tunnels,
    createdAt: now,
    updatedAt: now
  }
}

describe('SessionManager.openFromSite autoStart tunnels gate', () => {
  const autoRule: TunnelRule = {
    id: 'r-auto',
    name: 'DB',
    type: 'local',
    bindHost: '127.0.0.1',
    bindPort: 5432,
    targetHost: '127.0.0.1',
    targetPort: 5432,
    autoStart: true
  }
  const manualRule: TunnelRule = {
    ...autoRule,
    id: 'r-manual',
    name: 'Redis',
    bindPort: 6379,
    targetPort: 6379,
    autoStart: false
  }

  beforeEach(() => {
    isProMock = false
    siteMock = makeSite([autoRule, manualRule])
    listeners.clear()
    vi.clearAllMocks()
    const sm = SessionManager.getInstance() as unknown as {
      sessions: Map<string, unknown>
      pendingConnects: Map<string, unknown>
      connect: (...args: unknown[]) => Promise<unknown>
    }
    sm.sessions.clear()
    sm.pendingConnects.clear()
    vi.spyOn(sm, 'connect').mockResolvedValue({ sessionId: 's1', status: 'connected' })
  })

  it('allows SSH connect on Free, skips startAutoTunnels, and emits one error event per autoStart rule', async () => {
    const events: TunnelStatusEvent[] = []
    listeners.add((evt) => events.push(evt))

    const res = await SessionManager.getInstance().openFromSite('site-1', 's1')
    expect(res).toEqual({ sessionId: 's1', status: 'connected' })
    expect(startAutoTunnelsMock).not.toHaveBeenCalled()
    expect(events).toEqual([
      {
        sessionId: 's1',
        ruleId: 'r-auto',
        status: 'error',
        error: { code: 'PERMISSION_DENIED', message: 'Port forwarding requires Ferry Pro.' }
      }
    ])
  })

  it('runs startAutoTunnels on Pro', async () => {
    isProMock = true
    const events: TunnelStatusEvent[] = []
    listeners.add((evt) => events.push(evt))

    const res = await SessionManager.getInstance().openFromSite('site-1', 's1')
    expect(res).toEqual({ sessionId: 's1', status: 'connected' })
    expect(startAutoTunnelsMock).toHaveBeenCalledWith('s1', null, [autoRule, manualRule])
    expect(events).toEqual([])
  })
})
