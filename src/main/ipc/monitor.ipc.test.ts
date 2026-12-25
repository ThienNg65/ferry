import { describe, expect, it, vi, beforeEach } from 'vitest'
import { handlers } from './envelope'
import type { IpcResult } from '../../shared/contract'

const registered = handlers as unknown as Map<string, (...args: unknown[]) => Promise<unknown>>

const monitorManagerMock = {
  start: vi.fn(),
  stop: vi.fn(),
  downgradeAll: vi.fn(),
  refreshOnce: vi.fn(async () => {}),
  killProcess: vi.fn(async () => {})
}

let isProMock = true
const downgradeListeners: (() => void)[] = []
vi.mock('../license/LicenseService', () => ({
  requirePro: vi.fn(),
  LicenseService: {
    getInstance: () => ({
      isPro: () => isProMock,
      onDowngrade: (listener: () => void) => downgradeListeners.push(listener)
    })
  }
}))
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
    isProMock = true
    const { registerMonitorHandlers } = await import('./monitor.ipc')
    registerMonitorHandlers()
  })

  it('drops running monitors to the Free summary rate and top 5 processes when Pro ends', () => {
    downgradeListeners.at(-1)!()
    expect(monitorManagerMock.downgradeAll).toHaveBeenCalledWith(30_000, 5)
  })

  describe('monitor:start', () => {
    it('forwards sessionId and intervalMs to MonitorManager.start with full processes on Pro', async () => {
      const result = await invoke('monitor:start', { sessionId: 's1', intervalMs: 5000 })
      expect(monitorManagerMock.start).toHaveBeenCalledWith('s1', 5000, { includeProcesses: true, maxProcesses: 200 })
      expect(result).toEqual({ ok: true, data: undefined })
    })

    it('forwards an undefined intervalMs unchanged on Pro rather than substituting a default at the IPC layer', async () => {
      const result = await invoke('monitor:start', { sessionId: 's1' })
      expect(monitorManagerMock.start).toHaveBeenCalledWith('s1', undefined, { includeProcesses: true, maxProcesses: 200 })
      expect(result).toEqual({ ok: true, data: undefined })
    })

    it('clamps intervalMs to 30s and caps processes to 5 on Free regardless of requested interval', async () => {
      isProMock = false
      const result = await invoke('monitor:start', { sessionId: 's1', intervalMs: 1000 })
      expect(monitorManagerMock.start).toHaveBeenCalledWith('s1', 30_000, { includeProcesses: true, maxProcesses: 5 })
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

  describe('monitor:refresh', () => {
    it('caps Free refresh to 5 processes and Pro refresh to 200', async () => {
      isProMock = false
      expect(await invoke('monitor:refresh', 's1')).toEqual({ ok: true, data: undefined })
      expect(monitorManagerMock.refreshOnce).toHaveBeenLastCalledWith('s1', { maxProcesses: 5 })

      isProMock = true
      expect(await invoke('monitor:refresh', 's1')).toEqual({ ok: true, data: undefined })
      expect(monitorManagerMock.refreshOnce).toHaveBeenLastCalledWith('s1', { maxProcesses: 200 })
    })

    it('rejects empty sessionId with VALIDATION', async () => {
      expect(await invoke('monitor:refresh', '')).toMatchObject({ ok: false, code: 'VALIDATION' })
    })
  })

  describe('monitor:killProcess', () => {
    it('forwards valid TERM and KILL requests on Pro', async () => {
      expect(await invoke('monitor:killProcess', { sessionId: 's1', pid: 1234, signal: 'TERM' })).toEqual({
        ok: true,
        data: undefined
      })
      expect(monitorManagerMock.killProcess).toHaveBeenLastCalledWith('s1', 1234, 'TERM')

      expect(await invoke('monitor:killProcess', { sessionId: 's1', pid: 4321, signal: 'KILL' })).toEqual({
        ok: true,
        data: undefined
      })
      expect(monitorManagerMock.killProcess).toHaveBeenLastCalledWith('s1', 4321, 'KILL')
    })

    it('rejects invalid pids and signals with VALIDATION', async () => {
      for (const pid of [0, -5, 1.5, Number.NaN, '123', 5_000_000]) {
        expect(await invoke('monitor:killProcess', { sessionId: 's1', pid, signal: 'TERM' })).toMatchObject({
          ok: false,
          code: 'VALIDATION'
        })
      }
      for (const signal of ['HUP', '', 'SIGTERM']) {
        expect(await invoke('monitor:killProcess', { sessionId: 's1', pid: 123, signal })).toMatchObject({
          ok: false,
          code: 'VALIDATION'
        })
      }
      expect(monitorManagerMock.killProcess).not.toHaveBeenCalled()
    })

    it('enforces requirePro("resource_monitor")', async () => {
      const { SshError } = await import('../ssh/errors')
      const licenseMod = await import('../license/LicenseService')
      vi.mocked(licenseMod.requirePro).mockImplementationOnce(() => {
        throw new SshError('PRO_REQUIRED', 'Requires Pro', false, undefined, 'resource_monitor')
      })
      expect(await invoke('monitor:killProcess', { sessionId: 's1', pid: 123, signal: 'TERM' })).toMatchObject({
        ok: false,
        code: 'PRO_REQUIRED',
        proFeature: 'resource_monitor'
      })
      expect(monitorManagerMock.killProcess).not.toHaveBeenCalled()
    })
  })
})
