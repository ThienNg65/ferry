import { createHash, randomBytes, randomUUID } from 'crypto'
import { promises as fs } from 'fs'
import * as net from 'net'
import * as os from 'os'
import * as path from 'path'
import { describe, expect, it, vi } from 'vitest'
import { host } from '../host/host'
import { EVENT_CHANNELS, type TransferEvent } from '../../shared/contract'
import { registerSessionTeardown } from '../ssh/registerSessionTeardown'
import { SessionManager } from '../ssh/SessionManager'
import { TransferQueue } from './TransferQueue'

const serverAvailable = await new Promise<boolean>((resolve) => {
  const socket = net.connect({ host: '127.0.0.1', port: 2299 })
  const done = (value: boolean): void => {
    socket.destroy()
    resolve(value)
  }
  socket.setTimeout(3_000, () => done(false))
  socket.once('data', () => done(true))
  socket.once('error', () => done(false))
})

async function waitFor(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`condition not met within ${timeoutMs}ms`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex')

describe.skipIf(!serverAvailable)('a transfer across a dropped connection', () => {
  const manager = SessionManager.getInstance()
  const connect = async (): Promise<string> =>
    (await manager.openQuickConnect({
      name: 'ferry-test', host: '127.0.0.1', port: 2299, username: 'ferrytest', authMethod: 'password', password: 'ferrytest123'
    }, randomUUID())).sessionId

  it.each(['download', 'upload'] as const)('resumes a %s after reconnecting', async (kind) => {
    manager.setHostKeyPrompter(async () => true)
    registerSessionTeardown()
    const queue = TransferQueue.getInstance()
    const id = randomUUID()
    const remoteDir = `/config/ferry-test/${id}`
    const localDir = path.join(os.tmpdir(), `ferry-test-${id}`)
    const localFile = path.join(localDir, 'drop.bin')
    const remoteFile = `${remoteDir}/drop.bin`
    const content = randomBytes(900_000)
    const broadcast = vi.spyOn(host(), 'broadcast')
    let sessionId = await connect()
    try {
      await fs.mkdir(localDir, { recursive: true })
      await manager.shell(sessionId).mkdir(remoteDir)
      await fs.writeFile(localFile, content)
      if (kind === 'download') {
        const sftp = await manager.shell(sessionId).sftp()
        await new Promise<void>((resolve, reject) => sftp.fastPut(localFile, remoteFile, (e) => (e ? reject(e) : resolve())))
        await fs.rm(localFile)
      }

      queue.setBandwidthLimitKBps(256)
      const transferId = queue.enqueue(sessionId, kind, localFile, remoteFile)
      const events = (): TransferEvent[] => broadcast.mock.calls
        .filter(([channel]) => channel === EVENT_CHANNELS.transferEvent)
        .map(([, event]) => event as TransferEvent)
        .filter((event) => event.transferId === transferId)
      await waitFor(() => events().some((e) => e.state === 'progress' && (e.bytesTransferred ?? 0) > 0))

      const entry = (manager as unknown as { sessions: Map<string, { client: { _sock: net.Socket } }> }).sessions.get(sessionId)!
      entry.client._sock.destroy()
      await waitFor(() => events().at(-1)?.state === 'paused' && events().at(-1)?.reconnectRequired === true)
      expect(events().at(-1)).toMatchObject({ error: 'Connection lost' })
      expect(events().some((e) => e.state === 'error' || e.state === 'cancelled')).toBe(false)

      sessionId = await connect()
      queue.retry(transferId)
      queue.setBandwidthLimitKBps(null)
      await waitFor(() => events().at(-1)?.state === 'done')

      let copy = localFile
      if (kind === 'upload') {
        copy = path.join(localDir, 'back.bin')
        const sftp = await manager.shell(sessionId).sftp()
        await new Promise<void>((resolve, reject) => sftp.fastGet(remoteFile, copy, (e) => (e ? reject(e) : resolve())))
      }
      expect(sha256(await fs.readFile(copy))).toBe(sha256(content))
      const leftovers = [
        ...(await manager.shell(sessionId).readdir(remoteDir)).map((e) => e.filename),
        ...(await fs.readdir(localDir))
      ].filter((name) => name.endsWith('.part'))
      expect(leftovers).toEqual([])
    } finally {
      queue.setBandwidthLimitKBps(null)
      await manager.shell(sessionId).deleteRecursive(remoteDir).catch(() => undefined)
      manager.close(sessionId)
      await fs.rm(localDir, { recursive: true, force: true })
      broadcast.mockRestore()
    }
  }, 30_000)
})
