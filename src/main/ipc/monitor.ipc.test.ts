import { describe, expect, it, vi, beforeEach } from 'vitest'
import { handlers } from './envelope'
import type { IpcResult } from '../../shared/contract'

const registered = handlers as unknown as Map<string, (...args: unknown[]) => Promise<unknown>>

const monitorManagerMock = {
  start: vi.fn(),
  stop: vi.fn()
}

vi.mock('../license/LicenseService', () => ({ requirePro: vi.fn() }))
vi.mock('../monitor/MonitorManager', () => ({
  MonitorManager: {
    getInstance: () => monitorManagerMock
  }
}))

async function invoke(channel: string, ...args: unknown[]): Promise<IpcResult<unknown>> {
  const cb = registered.get(channel)
  if (!cb) throw new Error(`channel not registered: ${channel}`)
  return (await cb({}, ...args)) as IpcResult<unknown>
}

describe('monitor.ipc', () => {
  beforeEach(async () => {
    registered.clear()
    vi.clearAllMocks()
    const { registerMonitorHandlers } = await import('./monitor.ipc')
    registerMonitorHandlers()
  })

  describe('monitor:start', () => {
    it('forwards sessionId and intervalMs to MonitorManager.start', async () => {
      const result = await invoke('monitor:start', { sessionId: 's1', intervalMs: 5000 })
      expect(monitorManagerMock.start).toHaveBeenCalledWith('s1', 5000)
      expect(result).toEqual({ ok: true, data: undefined })
    })

    it('forwards an undefined intervalMs unchanged rather than substituting a default at the IPC layer — clamping/defaulting is MonitorManager\'s job', async () => {
      const result = await invoke('monitor:start', { sessionId: 's1' })
      expect(monitorManagerMock.start).toHaveBeenCalledWith('s1', undefined)
      expect(result).toEqual({ ok: true, data: undefined })
    })

    it('rejects out-of-range or non-finite intervalMs with VALIDATION', async () => {
      expect(await invoke('monitor:start', { sessionId: 's1', intervalMs: 1 })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(await invoke('monitor:start', { sessionId: 's1', intervalMs: Number.NaN })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(monitorManagerMock.start).not.toHaveBeenCalled()
    })

    it('wraps a thrown error from MonitorManager.start into an error envelope', async () => {
      monitorManagerMock.start.mockImplementationOnce(() => {
        throw new Error('boom')
      })
      const result = await invoke('monitor:start', { sessionId: 's1', intervalMs: 1000 })
      expect(result).toMatchObject({ ok: false, code: 'UNKNOWN', message: 'boom' })
    })
  })

  describe('monitor:stop', () => {
    it('forwards the sessionId to MonitorManager.stop', async () => {
      const result = await invoke('monitor:stop', 's1')
      expect(monitorManagerMock.stop).toHaveBeenCalledWith('s1')
      expect(result).toEqual({ ok: true, data: undefined })
    })
  })
})
