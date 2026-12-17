import { describe, expect, it, vi, afterEach } from 'vitest'
import { PassThrough, Writable } from 'node:stream'
import { copyRemote } from './RemoteFsService'
import { SshError } from '../ssh/errors'
import { SessionManager } from '../ssh/SessionManager'

vi.mock('../ssh/SessionManager', () => ({
  SessionManager: {
    getInstance: vi.fn()
  }
}))

describe('RemoteFsService.copyRemote stream fallback watchdog', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('does not create SFTP streams for a pre-aborted copy', async () => {
    const controller = new AbortController()
    controller.abort()
    const sftp = {
      createReadStream: vi.fn(() => new PassThrough()),
      createWriteStream: vi.fn(() => new Writable({ write(_chunk, _encoding, callback) { callback() } }))
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => ({ isDirectory: () => true })),
      readdir: vi.fn(async () => []),
      lstat: vi.fn(),
      exec: vi.fn()
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const result = await copyRemote('session', ['/srv/source.txt'], '/srv/dest', { signal: controller.signal })

    expect(result.copied).toEqual([])
    expect(result.failures[0].error).toMatch(/cancelled/i)
    expect(sftp.createReadStream).not.toHaveBeenCalled()
    expect(sftp.createWriteStream).not.toHaveBeenCalled()
  })

  it('times out an idle stream, destroys both streams, and removes the partial destination', async () => {
    vi.useFakeTimers()
    const readStream = new PassThrough()
    const writeStream = new Writable({
      autoDestroy: false,
      write(_chunk, _encoding, callback) {
        callback()
      }
    })
    writeStream.destroy = function (this: Writable) {
      queueMicrotask(() => this.emit('close'))
      return this
    }
    const sftp = {
      createReadStream: vi.fn(() => readStream),
      createWriteStream: vi.fn(() => {
        queueMicrotask(() => writeStream.emit('open'))
        return writeStream
      })
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => ({ isDirectory: () => true })),
      readdir: vi.fn(async () => []),
      lstat: vi.fn(async (path: string) => {
        if (path === '/srv/source.txt') return { isDirectory: () => false, isSymbolicLink: () => false }
        throw new SshError('NOT_FOUND', 'missing')
      }),
      exec: vi.fn(async () => {
        throw new SshError('SSH_EXEC', 'Channel open failure')
      }),
      unlink: vi.fn(async () => undefined)
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const pending = copyRemote('session', ['/srv/source.txt'], '/srv/dest')
    await vi.advanceTimersByTimeAsync(30_001)
    const result = await pending

    expect(result.copied).toEqual([])
    expect(result.failures[0].error).toMatch(/stalled|timed out/i)
    expect(readStream.destroyed).toBe(true)
    expect(writeStream.destroyed).toBe(true)
    expect(shell.unlink).toHaveBeenCalledWith('/srv/dest/source.txt')
  })
})
