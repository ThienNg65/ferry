import { randomBytes } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileEntry, InvokeChannel, IpcResult, StageDropBeginResult } from '../../shared/contract'

const historyStoreMock = { flush: () => undefined, pruneExpired: () => 0 }
const editSessionManagerMock = {
  disposeAll: async () => undefined,
  reapOrphanTempDirs: async () => undefined
}
const tailManagerMock = { stopAll: () => undefined }
const portForwardingManagerMock = { stopAll: () => undefined }
const sessionManagerMock = { closeAll: () => undefined }
const transferQueueMock = {
  setBandwidthLimitKBps: () => undefined,
  stopAll: () => undefined
}
const licenseServiceMock = { start: () => undefined }

vi.mock('../../main/ipc/registerSidecar', async () => {
  const { registerFsHandlers } = await import('../../main/ipc/fs.ipc')
  return { registerSidecarHandlers: () => registerFsHandlers() }
})
vi.mock('../../main/history/HistoryRecorder', () => ({ initHistoryRecorder: () => undefined }))
vi.mock('../../main/history/HistoryStore', () => ({
  HistoryStore: { getInstance: () => historyStoreMock }
}))
vi.mock('../../main/edit/EditSessionManager', () => ({
  EditSessionManager: { getInstance: () => editSessionManagerMock }
}))
vi.mock('../../main/app/AppSettingsStore', () => ({
  AppSettingsStore: { getInstance: () => ({ get: () => ({ bandwidthLimitKBps: null }) }) }
}))
vi.mock('../../main/transfer/TransferQueue', () => ({
  TransferQueue: { getInstance: () => transferQueueMock }
}))
vi.mock('../../main/ssh/KnownHostsStore', () => ({
  KnownHostsStore: { getInstance: () => ({ list: () => [] }) }
}))
vi.mock('../../main/sites/SiteStore', () => ({
  SiteStore: { getInstance: () => ({ list: () => [] }) }
}))
vi.mock('../../main/bookmarks/BookmarkStore', () => ({
  BookmarkStore: { getInstance: () => ({ list: () => [] }) }
}))
vi.mock('../../main/ssh/SessionManager', () => ({
  SessionManager: { getInstance: () => sessionManagerMock }
}))
vi.mock('../../main/tail/TailManager', () => ({
  TailManager: { getInstance: () => tailManagerMock }
}))
vi.mock('../../main/ssh/PortForwardingManager', () => ({
  PortForwardingManager: { getInstance: () => portForwardingManagerMock }
}))
vi.mock('../../main/license/LicenseService', () => ({
  LicenseService: { getInstance: () => licenseServiceMock }
}))

const { registerShutdownHandler, startSidecar } = await import('../sidecar')
const { handlers } = await import('../../main/ipc/envelope')
const { setHost } = await import('../../main/host/host')
const { testHost } = await import('../../main/host/testHost.setup')

type SidecarMessage = {
  id?: string
  event?: string
  payload?: { port?: unknown; token?: unknown }
  result?: IpcResult<unknown>
}

describe('stdio sidecar stage-drop handshake', () => {
  let savedHandlers: Array<[InvokeChannel, (typeof handlers extends Map<InvokeChannel, infer V> ? V : never)]> = []
  let dataDir = ''

  beforeEach(() => {
    savedHandlers = [...handlers.entries()]
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ferry-stdio-stage-drop-'))
  })

  afterEach(() => {
    handlers.clear()
    for (const [channel, handler] of savedHandlers) {
      handlers.set(channel, handler)
    }
    registerShutdownHandler(null)
    setHost(testHost)
    if (dataDir) {
      fs.rmSync(dataDir, { recursive: true, force: true })
      dataDir = ''
    }
  })

  it('emits sidecar:directEndpoint, handles repeated /stage-drop uploads, and closes on shutdown', async () => {
    const input = new PassThrough()
    const rpcWaiters = new Map<string, (msg: SidecarMessage) => void>()
    let resolveEndpoint!: (ep: { port: number; token: string }) => void
    const endpointPromise = new Promise<{ port: number; token: string }>((resolve) => {
      resolveEndpoint = resolve
    })
    let endpointEmissions = 0
    let resolveExit!: (code: number) => void
    const exitPromise = new Promise<number>((resolve) => {
      resolveExit = resolve
    })

    const writeLine = (line: string): void => {
      const parsed = JSON.parse(line) as SidecarMessage
      if (parsed.event === 'sidecar:directEndpoint') {
        endpointEmissions += 1
        const port = parsed.payload?.port
        const token = parsed.payload?.token
        if (typeof port === 'number' && typeof token === 'string') {
          resolveEndpoint({ port, token })
        }
        return
      }
      if (parsed.id && rpcWaiters.has(parsed.id)) {
        const waiter = rpcWaiters.get(parsed.id)
        rpcWaiters.delete(parsed.id)
        waiter?.(parsed)
      }
    }

    const invoke = <T>(id: string, channel: string, args: unknown[]): Promise<IpcResult<T>> =>
      new Promise((resolve) => {
        rpcWaiters.set(id, (msg) => resolve(msg.result as IpcResult<T>))
        input.write(`${JSON.stringify({ id, channel, args })}\n`)
      })

    startSidecar(input, writeLine, (code) => resolveExit(code), { enableStageDropServer: true })

    const key = randomBytes(32).toString('base64')
    input.write(`${JSON.stringify({ type: 'init', key, dataDir })}\n`)

    const timeout = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('Timed out waiting for sidecar:directEndpoint')), 4_500).unref()
    })
    const endpoint = await Promise.race([endpointPromise, timeout])
    expect(Number.isInteger(endpoint.port)).toBe(true)
    expect(endpoint.port).toBeGreaterThanOrEqual(1)
    expect(endpoint.port).toBeLessThanOrEqual(65535)
    expect(endpoint.token.length).toBeGreaterThan(0)

    const uploads = [
      { idPrefix: 'cold', relativePath: 'cold.txt', content: 'cold-start-bytes' },
      { idPrefix: 'reload', relativePath: 'reload.txt', content: 'after-reload-bytes' }
    ]

    for (const upload of uploads) {
      const beginRes = await invoke<StageDropBeginResult>(`${upload.idPrefix}-begin`, 'fs:local:stage-drop-begin', [{ dirs: [] }])
      expect(beginRes.ok).toBe(true)
      if (!beginRes.ok) {
        return
      }

      const url = `http://127.0.0.1:${endpoint.port}/stage-drop?stageId=${encodeURIComponent(beginRes.data.stageId)}&relativePath=${encodeURIComponent(upload.relativePath)}`
      const httpRes = await fetch(url, {
        method: 'POST',
        headers: {
          Origin: 'ferry://app',
          'X-Ferry-Token': endpoint.token
        },
        body: upload.content
      })
      expect(httpRes.status).toBe(200)
      expect(httpRes.headers.get('access-control-allow-origin')).toBe('ferry://app')

      const finishRes = await invoke<FileEntry[]>(`${upload.idPrefix}-finish`, 'fs:local:stage-drop-finish', [
        { stageId: beginRes.data.stageId }
      ])
      expect(finishRes.ok).toBe(true)
      if (!finishRes.ok) {
        return
      }
      expect(finishRes.data).toHaveLength(1)
      const stagedPath = finishRes.data[0].path
      const stageRoot = path.dirname(stagedPath)
      expect(fs.readFileSync(stagedPath, 'utf8')).toBe(upload.content)
      expect(fs.readFileSync(path.join(stageRoot, '.ferry-stage-owner'), 'utf8')).toBe('ferry-stage-drop:v1\n')

      const cleanupRes = await invoke<void>(`${upload.idPrefix}-cleanup`, 'fs:local:cleanup-staged-drop', [
        { paths: [stagedPath] }
      ])
      expect(cleanupRes.ok).toBe(true)
      expect(fs.existsSync(stageRoot)).toBe(false)
    }

    expect(endpointEmissions).toBe(1)

    input.write(`${JSON.stringify({ type: 'shutdown' })}\n`)
    await expect(exitPromise).resolves.toBe(0)

    await expect(
      fetch(`http://127.0.0.1:${endpoint.port}/stage-drop?stageId=after-exit&relativePath=closed.txt`, {
        method: 'POST',
        headers: {
          Origin: 'ferry://app',
          'X-Ferry-Token': endpoint.token
        },
        body: 'closed'
      })
    ).rejects.toThrow()
  })
})
