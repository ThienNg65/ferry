import { randomBytes } from 'crypto'
import * as os from 'os'
import * as path from 'path'
import { PassThrough } from 'stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls: string[] = []

const historyStoreMock = { flush: () => calls.push('history-flush'), pruneExpired: () => 0 }
const editSessionManagerMock = {
  disposeAll: async () => calls.push('edit-dispose'),
  reapOrphanTempDirs: async () => undefined
}
const tailManagerMock = { stopAll: () => calls.push('tail-stop-all') }
const sessionManagerMock = { closeAll: () => calls.push('session-close-all') }

vi.mock('../main/ipc/registerSidecar', () => ({ registerSidecarHandlers: () => calls.push('register') }))
vi.mock('../main/history/HistoryRecorder', () => ({ initHistoryRecorder: () => calls.push('history-recorder') }))
vi.mock('../main/history/HistoryStore', () => ({
  HistoryStore: { getInstance: () => historyStoreMock }
}))
vi.mock('../main/edit/EditSessionManager', () => ({
  EditSessionManager: { getInstance: () => editSessionManagerMock }
}))
vi.mock('../main/app/AppSettingsStore', () => ({
  AppSettingsStore: { getInstance: () => ({ get: () => ({ bandwidthLimitKBps: 512 }) }) }
}))
const transferQueueMock = {
  setBandwidthLimitKBps: (limit: number) => calls.push(`bandwidth:${limit}`),
  stopAll: () => calls.push('transfer-stop-all')
}
vi.mock('../main/transfer/TransferQueue', () => ({
  TransferQueue: { getInstance: () => transferQueueMock }
}))
vi.mock('../main/ssh/KnownHostsStore', () => ({
  KnownHostsStore: {
    getInstance: () => ({
      list: () => {
        calls.push('known-hosts')
        return []
      }
    })
  }
}))
vi.mock('../main/sites/SiteStore', () => ({
  SiteStore: { getInstance: () => ({ list: () => [] }) }
}))
vi.mock('../main/bookmarks/BookmarkStore', () => ({
  BookmarkStore: { getInstance: () => ({ list: () => [] }) }
}))

vi.mock('../main/ssh/SessionManager', () => ({
  SessionManager: { getInstance: () => sessionManagerMock }
}))
vi.mock('../main/tail/TailManager', () => ({
  TailManager: { getInstance: () => tailManagerMock }
}))

const { shutdownSidecarServices, startSidecar } = await import('./sidecar')
const { TailManager } = await import('../main/tail/TailManager')
const { HistoryStore } = await import('../main/history/HistoryStore')
const { EditSessionManager } = await import('../main/edit/EditSessionManager')
const { host } = await import('../main/host/host')

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20))

describe('startSidecar', () => {
  beforeEach(() => {
    calls.length = 0
  })

  it('installs the node host and starts background services only after init', async () => {
    const input = new PassThrough()
    const out: string[] = []
    startSidecar(input, (line) => out.push(line), () => {})
    expect(calls).toEqual(['register'])

    const dataDir = path.join(os.tmpdir(), 'ferry-sidecar-test-1')
    const key = randomBytes(32)
    input.write(`${JSON.stringify({ type: 'init', key: key.toString('base64'), dataDir })}\n`)
    await settle()

    expect(calls).toEqual(['register', 'history-recorder', 'bandwidth:512', 'known-hosts'])
    expect(host().dataDir).toBe(dataDir)
    expect(host().decrypt(host().encrypt('pw'))).toBe('pw')
    host().broadcast('tail:line', { tailId: 't', line: 'x' })
    expect(JSON.parse(out[0])).toEqual({ event: 'tail:line', payload: { tailId: 't', line: 'x' } })
  })

  it('flushes history and disposes edits before exiting on shutdown', async () => {
    const input = new PassThrough()
    const exit = vi.fn((code: number) => calls.push(`exit:${code}`))
    startSidecar(input, () => {}, exit)
    const dataDir = path.join(os.tmpdir(), 'ferry-sidecar-test-2')
    input.write(`${JSON.stringify({ type: 'init', key: randomBytes(32).toString('base64'), dataDir })}\n`)
    input.write(`${JSON.stringify({ type: 'shutdown' })}\n`)
    await settle()
    expect(calls.slice(-6)).toEqual([
      'transfer-stop-all',
      'tail-stop-all',
      'session-close-all',
      'history-flush',
      'edit-dispose',
      'exit:0'
    ])
  })

  it('exits without touching stores when stdin closes before init', async () => {
    const input = new PassThrough()
    startSidecar(input, () => {}, (code) => calls.push(`exit:${code}`))
    input.end()
    await settle()
    expect(calls).toEqual(['register', 'exit:0'])
  })

  it('runs remaining cleanup when an earlier shutdown step throws and resolves within deadline when a step hangs', async () => {
    const stopSpy = vi.spyOn(TailManager.getInstance(), 'stopAll').mockImplementationOnce(() => {
      throw new Error('tail boom')
    })
    const flushSpy = vi.spyOn(HistoryStore.getInstance(), 'flush')
    await expect(shutdownSidecarServices()).resolves.toBeUndefined()
    expect(flushSpy).toHaveBeenCalledTimes(1)
    stopSpy.mockRestore()
    flushSpy.mockRestore()

    vi.useFakeTimers()
    try {
      const disposeSpy = vi
        .spyOn(EditSessionManager.getInstance(), 'disposeAll')
        .mockImplementationOnce(() => new Promise<void>(() => {}))
      let settled = false
      const p = shutdownSidecarServices(5_000).then(() => {
        settled = true
      })
      await vi.advanceTimersByTimeAsync(4_999)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await p
      expect(settled).toBe(true)
      disposeSpy.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it('installStdioStdoutGuard redirects process.stdout.write to stderr without altering rawStdoutWrite', async () => {
    const { installStdioStdoutGuard, rawStdoutWrite } = await import('./stdoutGuard')
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const prevStdoutWrite = process.stdout.write
    try {
      installStdioStdoutGuard()
      expect(typeof rawStdoutWrite).toBe('function')
      process.stdout.write('stray log line\n')
      expect(stderrSpy).toHaveBeenCalledWith('stray log line\n')
    } finally {
      stderrSpy.mockRestore()
      process.stdout.write = prevStdoutWrite
    }
  })
})
