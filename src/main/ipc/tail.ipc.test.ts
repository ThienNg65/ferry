import { describe, expect, it, vi, beforeEach } from 'vitest'
import { handlers } from './envelope'
import { SshError } from '../ssh/errors'
import type { IpcResult } from '../../shared/contract'

const registered = handlers as unknown as Map<string, (...args: unknown[]) => Promise<unknown>>

vi.mock('crypto', () => ({
  randomUUID: vi.fn(() => 'fixed-uuid')
}))

const tailManagerMock = {
  start: vi.fn(),
  stop: vi.fn(),
  activeCount: vi.fn(() => 0),
  slice: vi.fn(() => ({ total: 0, filteredTotal: 0, seqStart: 0, nextSeq: 0, items: [] })),
  search: vi.fn(() => ({ searchGen: 1, matchCount: 0, filteredCount: 0, matchOffsets: [] })),
  getRange: vi.fn(() => ({ text: '', lineCount: 0 })),
  clear: vi.fn(() => ({ seqStart: 0, nextSeq: 0 }))
}

let isProMock = false
vi.mock('../license/LicenseService', () => ({
  requirePro: vi.fn(),
  LicenseService: {
    getInstance: () => ({
      isPro: () => isProMock
    })
  }
}))
vi.mock('../tail/TailManager', () => ({
  TailManager: {
    getInstance: () => tailManagerMock
  }
}))

async function invoke(channel: string, ...args: unknown[]): Promise<IpcResult<unknown>> {
  const cb = registered.get(channel)
  if (!cb) throw new Error(`channel not registered: ${channel}`)
  return (await cb({}, ...args)) as IpcResult<unknown>
}

describe('tail.ipc', () => {
  beforeEach(async () => {
    registered.clear()
    vi.clearAllMocks()
    isProMock = false
    tailManagerMock.activeCount.mockReturnValue(0)
    const { registerTailHandlers } = await import('./tail.ipc')
    registerTailHandlers()
  })

  describe('tail:start', () => {
    it('generates a tailId and forwards sessionId/remotePath/historyLines to TailManager.start', async () => {
      const result = await invoke('tail:start', {
        sessionId: 's1',
        remotePath: '/var/log/app.log',
        historyLines: 500
      })
      expect(tailManagerMock.start).toHaveBeenCalledWith('fixed-uuid', 's1', '/var/log/app.log', 500)
      expect(result).toEqual({ ok: true, data: { tailId: 'fixed-uuid' } })
    })

    it('forwards an undefined historyLines unchanged — clamping/defaulting is TailManager\'s job, not the IPC layer\'s', async () => {
      await invoke('tail:start', { sessionId: 's1', remotePath: '/var/log/app.log' })
      expect(tailManagerMock.start).toHaveBeenCalledWith('fixed-uuid', 's1', '/var/log/app.log', undefined)
    })

    it('forwards an out-of-range historyLines as-is without clamping at the IPC layer', async () => {
      await invoke('tail:start', { sessionId: 's1', remotePath: '/var/log/app.log', historyLines: 999999 })
      expect(tailManagerMock.start).toHaveBeenCalledWith('fixed-uuid', 's1', '/var/log/app.log', 999999)
    })

    it('rejects non-object payloads and missing/empty required fields with VALIDATION', async () => {
      expect(await invoke('tail:start', null)).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('tail:start', [])).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('tail:start', { sessionId: '  ', remotePath: '/var/log/app.log' })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(await invoke('tail:start', { sessionId: 's1', remotePath: '' })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(await invoke('tail:start', { sessionId: 's1', remotePath: '/var/log/app.log', historyLines: '100' })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(await invoke('tail:start', { sessionId: 's1', remotePath: '/var/log/app.log', historyLines: null })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(tailManagerMock.start).not.toHaveBeenCalled()
    })

    it('preserves SshError codes thrown synchronously by TailManager.start (e.g. disconnected session)', async () => {
      tailManagerMock.start.mockImplementationOnce(() => {
        throw new SshError('NOT_FOUND', 'Session s1 is not connected')
      })
      const result = await invoke('tail:start', { sessionId: 's1', remotePath: '/var/log/app.log' })
      expect(result).toEqual({ ok: false, code: 'NOT_FOUND', message: 'Session s1 is not connected', hostKey: undefined })
    })

    it('gates tail:start on Free once 1 active tail is running and unlocks on Pro', async () => {
      tailManagerMock.activeCount.mockReturnValue(1)
      const gated = await invoke('tail:start', { sessionId: 's1', remotePath: '/var/log/app.log' })
      expect(gated).toMatchObject({ ok: false, code: 'PRO_REQUIRED', proFeature: 'log_tail' })
      expect((gated as { message: string }).message).toContain('1 of 1')
      expect(tailManagerMock.start).not.toHaveBeenCalled()

      isProMock = true
      const allowed = await invoke('tail:start', { sessionId: 's1', remotePath: '/var/log/app.log' })
      expect(allowed).toEqual({ ok: true, data: { tailId: 'fixed-uuid' } })
    })
  })

  describe('tail:stop', () => {
    it('forwards the tailId to TailManager.stop', async () => {
      const result = await invoke('tail:stop', 'tail-1')
      expect(tailManagerMock.stop).toHaveBeenCalledWith('tail-1')
      expect(result).toEqual({ ok: true, data: undefined })
    })

    it('forwards object tail:stop with discardBuffer to TailManager.stop', async () => {
      const result = await invoke('tail:stop', { tailId: 'tail-1', discardBuffer: true })
      expect(tailManagerMock.stop).toHaveBeenCalledWith('tail-1', { discardBuffer: true })
      expect(result).toEqual({ ok: true, data: undefined })
    })

    it('rejects empty or non-string tailId with VALIDATION', async () => {
      expect(await invoke('tail:stop', '')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('tail:stop', '   ')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('tail:stop', null)).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(tailManagerMock.stop).not.toHaveBeenCalled()
    })
  })

  describe('tail:slice / tail:search / tail:range / tail:clear', () => {
    it('forwards valid slice, search, range, and clear calls to TailManager', async () => {
      expect(await invoke('tail:slice', { tailId: 't1', startOffset: 0, count: 50, filtered: true })).toMatchObject({ ok: true })
      expect(tailManagerMock.slice).toHaveBeenCalledWith('t1', 0, 50, true)

      expect(
        await invoke('tail:search', {
          tailId: 't1',
          query: 'err',
          caseSensitive: false,
          isRegex: false,
          grepMode: true,
          levelFilter: 'error',
          searchGen: 7
        })
      ).toMatchObject({ ok: true })
      expect(tailManagerMock.search).toHaveBeenCalledWith({
        tailId: 't1',
        query: 'err',
        caseSensitive: false,
        isRegex: false,
        grepMode: true,
        levelFilter: 'error',
        searchGen: 7
      })

      expect(await invoke('tail:range', { tailId: 't1', startSeq: 1, endSeq: 5, stripAnsi: true })).toMatchObject({ ok: true })
      expect(tailManagerMock.getRange).toHaveBeenCalledWith('t1', 1, 5, true)

      expect(await invoke('tail:clear', 't1')).toMatchObject({ ok: true })
      expect(tailManagerMock.clear).toHaveBeenCalledWith('t1')
    })

    it('rejects invalid slice, search, range, and clear payloads with VALIDATION', async () => {
      expect(await invoke('tail:slice', { tailId: 't1', startOffset: 'bad', count: 10 })).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('tail:search', { tailId: 't1', query: 123, searchGen: 1 })).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('tail:range', { tailId: 't1', startSeq: NaN, endSeq: 2 })).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('tail:clear', '')).toMatchObject({ ok: false, code: 'VALIDATION' })
    })
  })
})
