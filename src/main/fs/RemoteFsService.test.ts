import { describe, expect, it, vi, beforeEach } from 'vitest'
import { mkdtemp, readFile, readFile as readLocalFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable, Writable } from 'node:stream'
import { commitRemoteFile, copyRemote, diskUsageRemote, downloadForEdit, downloadForEditSudo, listRemote, readRemoteBufferForDiff, readRemoteBufferForDiffSudo, removeRemote, renameRemote, statRemoteForEdit, statRemoteSudo, uploadForEdit, uploadForEditSudo } from './RemoteFsService'
import { SshError } from '../ssh/errors'
import { DEFAULT_SFTP_EDIT_DOWNLOAD_TIMEOUT_MS } from '../ssh/sftpReadStream'
import { SessionManager } from '../ssh/SessionManager'
import { buildPosixShCommand } from '../ssh/shellEscape'
import { decodeOctalVar, expectPosixShSafe, HOSTILE_VALUES } from '../ssh/posixShInvariant.testUtil'

vi.mock('../ssh/SessionManager', () => ({
  SessionManager: {
    getInstance: vi.fn()
  }
}))

describe('RemoteFsService.listRemote', () => {
  const mockShell = {
    exec: vi.fn(),
    realpath: vi.fn(),
    readdir: vi.fn(),
    readlink: vi.fn(),
    stat: vi.fn()
  }

  const mockManager = {
    cwd: vi.fn(() => '/home/user'),
    shell: vi.fn(() => mockShell),
    setCwd: vi.fn()
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(SessionManager.getInstance).mockReturnValue(mockManager as any)
  })

  it('uses exec result when exec command succeeds with valid json', async () => {
    mockShell.exec.mockResolvedValueOnce({
      code: 0,
      stdout: `FERRY_LIST_JSON:${JSON.stringify({
        path: '/var/log',
        entries: [
          { name: 'test.log', path: '/var/log/test.log', isDir: false, size: 10, mtimeMs: 1000, permissions: '0644' }
        ]
      })}`,
      stderr: ''
    })

    const result = await listRemote('sess-1', '/var/log')
    expect(mockShell.exec).toHaveBeenCalled()
    expect(mockShell.readdir).not.toHaveBeenCalled()
    expect(result.path).toBe('/var/log')
    expect(result.entries).toHaveLength(1)
    expect(result.entries[0].name).toBe('test.log')
    expect(mockManager.setCwd).toHaveBeenCalledWith('sess-1', '/var/log')
  })

  it('falls back to SFTP readdir when exec fails with non-zero exit code', async () => {
    mockShell.exec.mockResolvedValueOnce({ code: 127, stdout: '', stderr: 'command not found' })
    mockShell.realpath.mockResolvedValueOnce('/var/log')
    mockShell.readdir.mockResolvedValueOnce([
      { filename: 'fallback.txt', isDirectory: false, isSymlink: false, size: 20, mtimeMs: 2000, permissions: '0644' }
    ])

    const result = await listRemote('sess-1', '/var/log')
    expect(mockShell.exec).toHaveBeenCalled()
    expect(mockShell.readdir).toHaveBeenCalledWith('/var/log')
    expect(result.entries[0].name).toBe('fallback.txt')
    expect(mockManager.setCwd).toHaveBeenCalledWith('sess-1', '/var/log')
  })

  it('falls back to SFTP when exec throws an error', async () => {
    mockShell.exec.mockRejectedValueOnce(new Error('Channel open failed'))
    mockShell.realpath.mockResolvedValueOnce('/home/user')
    mockShell.readdir.mockResolvedValueOnce([
      { filename: 'home.txt', isDirectory: false, isSymlink: false, size: 5, mtimeMs: 3000, permissions: '0644' }
    ])

    const result = await listRemote('sess-1')
    expect(mockShell.exec).toHaveBeenCalled()
    expect(mockShell.readdir).toHaveBeenCalledWith('/home/user')
    expect(result.entries[0].name).toBe('home.txt')
  })

  it('does not update session cwd when isPrefetch is true', async () => {
    mockShell.exec.mockResolvedValueOnce({
      code: 0,
      stdout: `FERRY_LIST_JSON:${JSON.stringify({
        path: '/var/log/nginx',
        entries: []
      })}`,
      stderr: ''
    })

    await listRemote('sess-1', '/var/log/nginx', true)
    expect(mockManager.setCwd).not.toHaveBeenCalled()
  })

  it.each(['../escape', 'nested/escape', 'nested\\escape', ''])(
    'omits unsafe SFTP entry name "%s" without aborting the listing',
    async (filename) => {
      mockShell.exec.mockResolvedValueOnce({ code: 127, stdout: '', stderr: 'exec unavailable' })
      mockShell.realpath.mockResolvedValueOnce('/srv')
      mockShell.readdir.mockResolvedValueOnce([
        {
          filename,
          longname: filename,
          isDirectory: false,
          isSymlink: false,
          size: 1,
          mtimeMs: 0,
          permissions: '0644'
        },
        {
          filename: 'safe.txt',
          longname: 'safe.txt',
          isDirectory: false,
          isSymlink: false,
          size: 2,
          mtimeMs: 0,
          permissions: '0644'
        }
      ])

      const result = await listRemote('sess-1', '/srv')

      expect(result.entries).toHaveLength(1)
      expect(result.entries[0]).toMatchObject({ name: 'safe.txt', path: '/srv/safe.txt' })
      expect(mockManager.setCwd).toHaveBeenCalledWith('sess-1', '/srv')
    }
  )

  it('resolves relative delete targets against the active session cwd', async () => {
    const shell = { deleteRecursive: vi.fn(async () => undefined) }
    const manager = {
      shell: vi.fn(() => shell),
      cwd: vi.fn(() => '/home/user')
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue(manager as any)

    await removeRemote('sess-1', '.')

    expect(manager.cwd).toHaveBeenCalledWith('sess-1')
    expect(shell.deleteRecursive).toHaveBeenCalledWith('.', '/home/user')
  })

})

describe('RemoteFsService permission & sudo safety', () => {
  it('commitRemoteFile preserves 0000 permission mode when existing target has mode 0o100000', async () => {
    const sftp = {
      realpath: vi.fn((_p: string, cb: (err: Error | null, res: string) => void) => cb(null, '/srv/secret.txt')),
      ext_openssh_rename: vi.fn((_from: string, _to: string, cb: (err?: Error | null) => void) => cb(null))
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => ({ mode: 0o100000 })),
      chmod: vi.fn(async () => undefined)
    }

    await commitRemoteFile(shell as any, '/srv/secret.txt.part', '/srv/secret.txt')
    expect(shell.chmod).toHaveBeenCalledWith('/srv/secret.txt.part', '0000')
  })

  it('uploadForEditSudo streams via execStream inside sudo -n sh -c with umask 077, symlink resolution, and mktemp', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ferry-sudo-test-'))
    const localFile = join(dir, 'edit.txt')
    await writeFile(localFile, 'updated')

    const commands: string[] = []
    let streamedPayload = ''
    const shell = {
      execStream: vi.fn(async (cmd: string, opts: { stdinStream?: NodeJS.ReadableStream }) => {
        commands.push(cmd)
        if (opts.stdinStream) {
          const chunks: Buffer[] = []
          for await (const chunk of opts.stdinStream) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
          }
          streamedPayload = Buffer.concat(chunks).toString('utf8')
        }
        return { code: 1, stderr: 'Operation not permitted' }
      })
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    try {
      await expect(uploadForEditSudo('sess-1', localFile, '/etc/service.conf')).rejects.toThrow('Operation not permitted')
      expect(streamedPayload).toBe('updated')
      expect(commands[0]).toContain('sudo -n sh -c "$script" sh "$target"')
      const script = decodeOctalVar(commands[0], 'script')
      expect(script).toContain('umask 077')
      expect(script).toContain('readlink')
      expect(script).toContain('mktemp')
      expect(script).toContain('chmod --reference')
      expect(script).toContain('chown --reference')
      expect(script).toContain('mv -f')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('downloadForEditSudo streams to 0600 local file and removes partial file on non-zero exit', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ferry-sudo-dl-'))
    const localFile = join(dir, 'secret.conf')
    const shell = {
      execStream: vi.fn(async (_cmd: string, opts: { stdoutStream?: Writable }) => {
        opts.stdoutStream?.write('partial')
        opts.stdoutStream?.end()
        await new Promise((r) => opts.stdoutStream?.on('finish', r))
        return { code: 1, stderr: 'sudo: a password is required' }
      })
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    try {
      await expect(downloadForEditSudo('sess-1', '/etc/shadow', localFile)).rejects.toThrow('Passwordless sudo is required')
      await expect(readFile(localFile, 'utf8')).rejects.toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('statRemoteForEdit and statRemoteSudo return discriminated ok, not-found, and error results', async () => {
    const shell = {
      stat: vi.fn()
        .mockResolvedValueOnce({ mtime: 42, size: 12, mode: 0o100644 })
        .mockRejectedValueOnce(new SshError('NOT_FOUND', 'No such file'))
        .mockRejectedValueOnce(new SshError('SFTP', 'Channel closed')),
      execWithStdin: vi.fn()
        .mockResolvedValueOnce({ code: 0, stdout: Buffer.from('42 12\n'), stderr: '' })
        .mockResolvedValueOnce({ code: 1, stdout: Buffer.alloc(0), stderr: 'stat: cannot statx \'/missing\': No such file or directory' })
        .mockResolvedValueOnce({ code: 1, stdout: Buffer.alloc(0), stderr: 'sudo: a password is required' })
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    expect(await statRemoteForEdit('sess-1', '/a')).toEqual({ kind: 'ok', mtimeMs: 42_000, size: 12, mode: 0o644 })
    expect(await statRemoteForEdit('sess-1', '/b')).toEqual({ kind: 'not-found' })
    expect(await statRemoteForEdit('sess-1', '/c')).toEqual({ kind: 'error', message: 'Channel closed' })

    expect(await statRemoteSudo('sess-1', '/a')).toEqual({ kind: 'ok', mtimeMs: 42_000, size: 12 })
    expect(await statRemoteSudo('sess-1', '/missing')).toEqual({ kind: 'not-found' })
    expect(await statRemoteSudo('sess-1', '/c')).toEqual({ kind: 'error', message: 'Passwordless sudo is required to edit as root' })
  })
})

describe('RemoteFsService.downloadForEdit stream completion', () => {
  async function fixture() {
    const dir = await mkdtemp(join(tmpdir(), 'ferry-download-test-'))
    return { dir, localPath: join(dir, 'remote.txt') }
  }

  function setup(readStream: PassThrough, size: number) {
    const sftp = { createReadStream: vi.fn(() => readStream) }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => ({ size }))
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)
    return { shell, sftp }
  }

  it('writes the complete remote file and reports byte progress', async () => {
    const { dir, localPath } = await fixture()
    const content = 'remote file contents'
    const stream = new PassThrough()
    const { shell, sftp } = setup(stream, Buffer.byteLength(content))
    const onProgress = vi.fn()

    try {
      const download = downloadForEdit('sess-1', '/srv/remote.txt', localPath, onProgress)
      stream.end(content)
      await download

      expect(await readLocalFile(localPath, 'utf8')).toBe(content)
      expect(onProgress).toHaveBeenLastCalledWith(Buffer.byteLength(content))
      expect(shell.stat).toHaveBeenCalledWith('/srv/remote.txt', { signal: undefined })
      expect(sftp.createReadStream).toHaveBeenCalledWith('/srv/remote.txt')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('rejects an early remote close and removes the partial local file', async () => {
    const { dir, localPath } = await fixture()
    const stream = new PassThrough()
    const { sftp } = setup(stream, 20)

    try {
      const download = downloadForEdit('sess-1', '/srv/remote.txt', localPath)
      await vi.waitFor(() => expect(sftp.createReadStream).toHaveBeenCalledTimes(1))
      stream.write('partial')
      stream.destroy()

      await expect(download).rejects.toMatchObject({ code: 'SFTP' })
      await expect(readLocalFile(localPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('rejects remote stream errors and removes the partial local file', async () => {
    const { dir, localPath } = await fixture()
    const stream = new PassThrough()
    const { sftp } = setup(stream, 20)

    try {
      const download = downloadForEdit('sess-1', '/srv/remote.txt', localPath)
      await vi.waitFor(() => expect(sftp.createReadStream).toHaveBeenCalledTimes(1))
      stream.write('partial')
      stream.destroy(new Error('channel lost'))

      await expect(download).rejects.toMatchObject({ code: 'SFTP' })
      await expect(readLocalFile(localPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('rejects an incomplete download and removes the partial local file', async () => {
    const { dir, localPath } = await fixture()
    const stream = new PassThrough()
    const { sftp } = setup(stream, 20)

    try {
      const download = downloadForEdit('sess-1', '/srv/remote.txt', localPath)
      await vi.waitFor(() => expect(sftp.createReadStream).toHaveBeenCalledTimes(1))
      stream.end('short')

      await expect(download).rejects.toMatchObject({ code: 'SFTP' })
      await expect(readLocalFile(localPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('times out an idle editor download and removes the partial local file', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { dir, localPath } = await fixture()
    const stream = new PassThrough()
    const { sftp } = setup(stream, 20)
    let resolveProgress!: () => void
    const progress = new Promise<void>((resolve) => {
      resolveProgress = resolve
    })
    const onProgress = vi.fn(() => resolveProgress())

    try {
      const download = downloadForEdit('sess-1', '/srv/remote.txt', localPath, onProgress, undefined, {
        idleTimeoutMs: 50,
        timeoutMs: 1_000
      })
      await Promise.resolve()
      await Promise.resolve()
      expect(sftp.createReadStream).toHaveBeenCalledTimes(1)
      stream.write('partial')
      await progress
      const assertion = expect(download).rejects.toMatchObject({ code: 'SSH_TIMEOUT' })

      await vi.advanceTimersByTimeAsync(51)

      await assertion
      expect(stream.destroyed).toBe(true)
      await expect(readLocalFile(localPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      vi.useRealTimers()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('cancels an active download and removes the partial local file', async () => {
    const { dir, localPath } = await fixture()
    const stream = new PassThrough()
    const { shell, sftp } = setup(stream, 20)
    const controller = new AbortController()
    let resolveProgress!: () => void
    const progress = new Promise<void>((resolve) => {
      resolveProgress = resolve
    })
    const onProgress = vi.fn(() => resolveProgress())

    try {
      const download = downloadForEdit('sess-1', '/srv/remote.txt', localPath, onProgress, controller.signal)
      await vi.waitFor(() => expect(sftp.createReadStream).toHaveBeenCalledTimes(1))
      stream.write('partial')
      await progress
      controller.abort()

      await expect(download).rejects.toMatchObject({ code: 'CANCELLED' })
      expect(shell.stat).toHaveBeenCalledWith('/srv/remote.txt', { signal: controller.signal })
      await expect(readLocalFile(localPath)).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('RemoteFsService.uploadForEdit stream completion', () => {
  async function fixture() {
    const dir = await mkdtemp(join(tmpdir(), 'ferry-upload-test-'))
    const localFile = join(dir, 'edit.txt')
    await writeFile(localFile, 'updated contents')
    return { dir, localFile }
  }

  function setup(writeStream: Writable) {
    const sftp = {
      realpath: vi.fn((_path: string, cb: (error: Error | null, path: string) => void) => cb(null, '/srv/edit.txt')),
      createWriteStream: vi.fn(() => writeStream),
      ext_openssh_rename: vi.fn((_from: string, _to: string, cb: (error: Error | null) => void) => cb(null))
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => ({ mode: 0o100644, mtime: 0, size: 16 })),
      chmod: vi.fn(async () => undefined),
      unlink: vi.fn(async () => undefined)
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)
    return { shell, sftp }
  }

  it('rejects close before finish without replacing the original and cleans staging', async () => {
    const { dir, localFile } = await fixture()
    const stream = new Writable({
      write(_chunk, _encoding, _callback) {
        // Simulate a remote channel that closes before acknowledging the write.
        queueMicrotask(() => stream.destroy())
      }
    })
    const { shell, sftp } = setup(stream)
    try {
      await expect(uploadForEdit('sess-1', localFile, '/srv/edit.txt')).rejects.toThrow('closed before finishing')
      expect(sftp.ext_openssh_rename).not.toHaveBeenCalled()
      expect(shell.unlink).toHaveBeenCalledWith(expect.stringContaining('/srv/edit.txt.ferry-tmp-'))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('commits only after a successful writable finish and close', async () => {
    const { dir, localFile } = await fixture()
    const chunks: Buffer[] = []
    const stream = new Writable({
      autoDestroy: false,
      write(chunk, _encoding, callback) {
        chunks.push(Buffer.from(chunk))
        callback()
      }
    })
    const { sftp, shell } = setup(stream)
    try {
      await uploadForEdit('sess-1', localFile, '/srv/edit.txt')
      expect(Buffer.concat(chunks).toString()).toBe('updated contents')
      expect(sftp.createWriteStream).toHaveBeenCalledWith(
        expect.stringContaining('/srv/edit.txt.ferry-tmp-'),
        { autoClose: false }
      )
      expect(sftp.ext_openssh_rename).toHaveBeenCalledTimes(1)
      expect(shell.unlink).not.toHaveBeenCalled()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('does not open the original for writing when staging is denied', async () => {
    const { dir, localFile } = await fixture()
    const stream = new Writable({
      write(_chunk, _encoding, callback) {
        callback(new Error('Permission denied'))
      }
    })
    const { sftp } = setup(stream)
    try {
      await expect(uploadForEdit('sess-1', localFile, '/srv/edit.txt')).rejects.toThrow('Permission denied')
      expect(sftp.createWriteStream).toHaveBeenCalledTimes(1)
      expect(sftp.createWriteStream).toHaveBeenCalledWith(
        expect.stringContaining('/srv/edit.txt.ferry-tmp-'),
        { autoClose: false }
      )
      expect(sftp.ext_openssh_rename).not.toHaveBeenCalled()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('rejects stream errors and does not commit', async () => {
    const { dir, localFile } = await fixture()
    const stream = new Writable({
      write(_chunk, _encoding, callback) {
        callback(new Error('channel lost'))
      }
    })
    const { sftp, shell } = setup(stream)
    try {
      await expect(uploadForEdit('sess-1', localFile, '/srv/edit.txt')).rejects.toThrow('channel lost')
      expect(sftp.ext_openssh_rename).not.toHaveBeenCalled()
      expect(shell.unlink).toHaveBeenCalledTimes(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('RemoteFsService edit upload liveness', () => {
  async function bigLocalFile(bytes: number) {
    const dir = await mkdtemp(join(tmpdir(), 'ferry-upload-liveness-'))
    const localFile = join(dir, 'edit.bin')
    await writeFile(localFile, Buffer.alloc(bytes, 7))
    return { dir, localFile }
  }

  function setupSftp(writeStream: Writable) {
    const sftp = {
      realpath: vi.fn((_path: string, cb: (error: Error | null, path: string) => void) => cb(null, '/srv/edit.bin')),
      createWriteStream: vi.fn(() => writeStream),
      ext_openssh_rename: vi.fn((_from: string, _to: string, cb: (error: Error | null) => void) => cb(null))
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => ({ mode: 0o100644, mtime: 0, size: 1 })),
      chmod: vi.fn(async () => undefined),
      unlink: vi.fn(async () => undefined)
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)
    return { sftp, shell }
  }

  it('rejects and cleans staging when the remote stops acknowledging writes', async () => {
    const { dir, localFile } = await bigLocalFile(512 * 1024)
    const stream = new Writable({
      highWaterMark: 16 * 1024,
      write() {
        // never acknowledges
      }
    })
    const { sftp, shell } = setupSftp(stream)
    try {
      await expect(
        uploadForEdit('sess-1', localFile, '/srv/edit.bin', { idleTimeoutMs: 80, timeoutMs: 5_000 })
      ).rejects.toMatchObject({ code: 'SSH_TIMEOUT', message: expect.stringMatching(/stalled/i) })
      expect(stream.destroyed).toBe(true)
      expect(sftp.ext_openssh_rename).not.toHaveBeenCalled()
      expect(shell.unlink).toHaveBeenCalledWith(expect.stringContaining('/srv/edit.bin.ferry-tmp-'))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps a slow upload alive while writes are still acknowledged', async () => {
    const { dir, localFile } = await bigLocalFile(400 * 1024)
    const received: number[] = []
    const stream = new Writable({
      highWaterMark: 16 * 1024,
      autoDestroy: false,
      write(chunk, _encoding, callback) {
        received.push(chunk.length)
        setTimeout(callback, 25)
      }
    })
    const { sftp } = setupSftp(stream)
    try {
      await uploadForEdit('sess-1', localFile, '/srv/edit.bin', { idleTimeoutMs: 120, timeoutMs: 10_000 })
      expect(received.reduce((a, b) => a + b, 0)).toBe(400 * 1024)
      expect(sftp.ext_openssh_rename).toHaveBeenCalledTimes(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('enforces the overall deadline even while writes keep trickling through', async () => {
    const { dir, localFile } = await bigLocalFile(2 * 1024 * 1024)
    const stream = new Writable({
      highWaterMark: 16 * 1024,
      write(_chunk, _encoding, callback) {
        setTimeout(callback, 20)
      }
    })
    const { sftp } = setupSftp(stream)
    try {
      await expect(
        uploadForEdit('sess-1', localFile, '/srv/edit.bin', { idleTimeoutMs: 1_000, timeoutMs: 150 })
      ).rejects.toMatchObject({ code: 'SSH_TIMEOUT', message: expect.stringMatching(/exceeded/i) })
      expect(sftp.ext_openssh_rename).not.toHaveBeenCalled()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('gives the sudo upload the long edit deadline instead of the 2 minute execStream default', async () => {
    const { dir, localFile } = await bigLocalFile(1024)
    const shell = {
      execStream: vi.fn(async (_cmd: string, opts: { stdinStream: Readable }) => {
        opts.stdinStream.resume()
        return { code: 0, stderr: '' }
      })
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)
    try {
      await uploadForEditSudo('sess-1', localFile, '/etc/app.conf')
      expect(shell.execStream).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ timeoutMs: DEFAULT_SFTP_EDIT_DOWNLOAD_TIMEOUT_MS }))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('stops a sudo upload whose stdin stalls', async () => {
    const { dir, localFile } = await bigLocalFile(512 * 1024)
    const shell = {
      execStream: vi.fn(async (_cmd: string, opts: { stdinStream: Readable; timeoutMs?: number }) => {
        await new Promise<void>((resolve, reject) => {
          opts.stdinStream.on('error', reject)
          opts.stdinStream.on('close', () => resolve())
          opts.stdinStream.once('data', () => opts.stdinStream.pause())
        })
        return { code: 0, stderr: '' }
      })
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)
    try {
      await expect(
        uploadForEditSudo('sess-1', localFile, '/etc/app.conf', { idleTimeoutMs: 80, timeoutMs: 5_000 })
      ).rejects.toMatchObject({ message: expect.stringMatching(/stalled/i) })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('RemoteFsService POSIX rename fallback', () => {
  it('commitRemoteFile falls back to backup-and-rename when the extension callback fails', async () => {
    const target = '/srv/target.txt'
    const sftp = {
      realpath: vi.fn((_path: string, callback: (error: Error | null, resolvedPath: string) => void) =>
        callback(null, target)
      ),
      ext_openssh_rename: vi.fn(
        (_from: string, _to: string, callback: (error: Error | null) => void) =>
          callback(new Error('Unsupported extension'))
      )
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => ({ mode: 0o100644 })),
      chmod: vi.fn(async (_path: string, _mode: string) => undefined),
      rename: vi.fn(async (_from: string, _to: string) => undefined),
      unlink: vi.fn(async (_path: string) => undefined)
    }

    await commitRemoteFile(shell as any, `${target}.part`, target)

    expect(sftp.ext_openssh_rename).toHaveBeenCalledTimes(1)
    expect(shell.rename).toHaveBeenNthCalledWith(1, target, expect.stringContaining(`${target}.ferry-bak-`))
    const backupPath = shell.rename.mock.calls[0][1]
    expect(shell.rename).toHaveBeenNthCalledWith(2, `${target}.part`, target)
    expect(shell.unlink).toHaveBeenCalledWith(backupPath)
  })

  it('uploadForEdit falls back to backup-and-rename when the extension callback fails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ferry-posix-rename-test-'))
    const localFile = join(dir, 'edit.txt')
    const target = '/srv/edit.txt'
    await writeFile(localFile, 'updated contents')

    const stream = new Writable({
      autoDestroy: false,
      write(_chunk, _encoding, callback) {
        callback()
      }
    })
    const sftp = {
      realpath: vi.fn((_path: string, callback: (error: Error | null, resolvedPath: string) => void) =>
        callback(null, target)
      ),
      createWriteStream: vi.fn(() => stream),
      ext_openssh_rename: vi.fn(
        (_from: string, _to: string, callback: (error: Error | null) => void) =>
          callback(new Error('Unsupported extension'))
      )
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => ({ mode: 0o100644, mtime: 0, size: 16 })),
      chmod: vi.fn(async (_path: string, _mode: string) => undefined),
      rename: vi.fn(async (_from: string, _to: string) => undefined),
      unlink: vi.fn(async (_path: string) => undefined)
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    try {
      await uploadForEdit('sess-1', localFile, target)

      expect(sftp.ext_openssh_rename).toHaveBeenCalledTimes(1)
      expect(shell.rename).toHaveBeenNthCalledWith(1, target, expect.stringContaining(`${target}.ferry-bak-`))
      const backupPath = shell.rename.mock.calls[0][1]
      expect(shell.rename).toHaveBeenNthCalledWith(2, expect.stringContaining(`${target}.ferry-tmp-`), target)
      expect(shell.unlink).toHaveBeenCalledWith(backupPath)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('renameRemote falls back to backup-and-rename when the extension callback fails', async () => {
    const sourcePath = '/srv/source.txt'
    const target = '/srv/target.txt'
    const source = { isDirectory: () => false }
    const destination = { isDirectory: () => false }
    const sftp = {
      ext_openssh_rename: vi.fn(
        (_from: string, _to: string, callback: (error: Error | null) => void) =>
          callback(new Error('Unsupported extension'))
      )
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      lstat: vi.fn().mockResolvedValueOnce(destination).mockResolvedValueOnce(source),
      rename: vi.fn(async (_from: string, _to: string) => undefined),
      unlink: vi.fn(async (_path: string) => undefined)
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    await renameRemote('sess-1', sourcePath, target, true)

    expect(sftp.ext_openssh_rename).toHaveBeenCalledTimes(1)
    expect(shell.rename).toHaveBeenNthCalledWith(1, target, expect.stringContaining(`${target}.ferry-bak-`))
    const backupPath = shell.rename.mock.calls[0][1]
    expect(shell.rename).toHaveBeenNthCalledWith(2, sourcePath, target)
    expect(shell.unlink).toHaveBeenCalledWith(backupPath)
  })

  it('surfaces standard SFTP replacement errors after a POSIX rename callback failure', async () => {
    const target = '/srv/target.txt'
    const permissionError = new Error('Permission denied')
    const sftp = {
      realpath: vi.fn((_path: string, callback: (error: Error | null, resolvedPath: string) => void) =>
        callback(null, target)
      ),
      ext_openssh_rename: vi.fn(
        (_from: string, _to: string, callback: (error: Error | null) => void) =>
          callback(new Error('Unsupported extension'))
      )
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => ({ mode: 0o100644 })),
      chmod: vi.fn(async (_path: string, _mode: string) => undefined),
      rename: vi.fn(async (_from: string, _to: string) => {
        throw permissionError
      }),
      unlink: vi.fn(async (_path: string) => undefined)
    }

    await expect(commitRemoteFile(shell as any, `${target}.part`, target)).rejects.toBe(permissionError)
    expect(shell.rename).toHaveBeenCalledTimes(1)
  })

  it('readRemoteBufferForDiffSudo checks size via stat before reading and skips oversized files', async () => {
    const execWithStdin = vi.fn()
      .mockResolvedValueOnce({ code: 0, stdout: Buffer.from('regular file|11\n'), stderr: '' })
      .mockResolvedValueOnce({ code: 0, stdout: Buffer.from('root-secret'), stderr: '' })
      .mockResolvedValueOnce({ code: 0, stdout: Buffer.from('regular file|2000000\n'), stderr: '' })
      .mockResolvedValueOnce({ code: 0, stdout: Buffer.from('directory|4096\n'), stderr: '' })

    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => ({ execWithStdin }) } as any)

    const okRes = await readRemoteBufferForDiffSudo('sess-1', '/etc/shadow', 1024)
    expect(okRes).toEqual({ size: 11, isDir: false, buffer: Buffer.from('root-secret') })
    expect(execWithStdin).toHaveBeenNthCalledWith(
      1,
      buildPosixShCommand('sudo -n stat -L -c "%F|%s" -- "$target"', { target: '/etc/shadow' }),
      undefined,
      undefined
    )
    expect(execWithStdin).toHaveBeenNthCalledWith(
      2,
      buildPosixShCommand('sudo -n cat -- "$target"', { target: '/etc/shadow' }),
      undefined,
      { maxOutputBytes: 1025 }
    )

    const bigRes = await readRemoteBufferForDiffSudo('sess-1', '/var/log/huge.log', 1024)
    expect(bigRes).toEqual({ size: 2_000_000, isDir: false })
    expect(execWithStdin).toHaveBeenCalledTimes(3)

    const dirRes = await readRemoteBufferForDiffSudo('sess-1', '/etc/ssl', 1024)
    expect(dirRes).toEqual({ size: 4096, isDir: true })
  })
})

describe('RemoteFsService.copyRemote', () => {
  const dirStat = { isDirectory: () => true, isSymbolicLink: () => false }
  const fileStat = { isDirectory: () => false, isSymbolicLink: () => false }

  it('uses SFTP ext_copy_data for regular files when supported', async () => {
    const sftp = {
      open: vi.fn((_p: string, flags: string, cb: (err: Error | null, h: Buffer) => void) =>
        cb(null, Buffer.from(flags))
      ),
      close: vi.fn((_h: Buffer, cb: () => void) => cb()),
      ext_copy_data: vi.fn((_s: Buffer, _so: number, _l: number, _d: Buffer, _do: number, cb: (err?: Error | null) => void) =>
        cb(null)
      )
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => dirStat),
      readdir: vi.fn(async () => []),
      lstat: vi.fn(async (p: string) => {
        if (p === '/srv/src/app.log') return fileStat
        throw new SshError('NOT_FOUND', 'missing')
      }),
      exec: vi.fn()
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const res = await copyRemote('sess-1', ['/srv/src/app.log'], '/srv/dest')
    expect(res.failures).toEqual([])
    expect(res.copied).toEqual([{ sourcePath: '/srv/src/app.log', targetPath: '/srv/dest/app.log' }])
    expect(sftp.ext_copy_data).toHaveBeenCalledTimes(1)
    expect(shell.exec).not.toHaveBeenCalled()
  })

  it('falls back to shell-escaped cp -Rp -- when ext_copy_data fails or for folders, and avoids collisions', async () => {
    const sftp = {
      open: vi.fn((_p: string, flags: string, cb: (err: Error | null, h: Buffer) => void) =>
        cb(null, Buffer.from(flags))
      ),
      close: vi.fn((_h: Buffer, cb: () => void) => cb()),
      unlink: vi.fn((_p: string, cb: () => void) => cb()),
      ext_copy_data: vi.fn((_s: Buffer, _so: number, _l: number, _d: Buffer, _do: number, cb: (err?: Error | null) => void) =>
        cb(new Error('EOPNOTSUPP'))
      )
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => dirStat),
      unlink: vi.fn(async () => undefined),
      readdir: vi.fn(async () => [{ filename: 'notes.txt' }, { filename: 'my folder' }]),
      lstat: vi.fn(async (p: string) => {
        if (p === '/srv/dir/notes.txt') return fileStat
        if (p === '/srv/dir/my folder') return dirStat
        throw new SshError('NOT_FOUND', 'missing')
      }),
      exec: vi.fn(async () => ({ code: 0, stdout: '', stderr: '' }))
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const res = await copyRemote('sess-1', ['/srv/dir/notes.txt', '/srv/dir/my folder'], '/srv/dir')
    expect(res.failures).toEqual([])
    expect(res.copied).toEqual([
      { sourcePath: '/srv/dir/notes.txt', targetPath: '/srv/dir/notes (1).txt' },
      { sourcePath: '/srv/dir/my folder', targetPath: '/srv/dir/my folder (1)' }
    ])
    expect(shell.exec).toHaveBeenCalledWith(
      buildPosixShCommand('cp -Rp -- "$src" "$dest"', { src: '/srv/dir/notes.txt', dest: '/srv/dir/notes (1).txt' }),
      expect.any(Object)
    )
    expect(shell.exec).toHaveBeenCalledWith(
      buildPosixShCommand('cp -Rp -- "$src" "$dest"', { src: '/srv/dir/my folder', dest: '/srv/dir/my folder (1)' }),
      expect.any(Object)
    )
  })

  it('falls back to recursive SFTP stream copy when exec is unavailable', async () => {
    const chunks: Buffer[] = []
    const sftp = {
      createReadStream: vi.fn(() => {
        const pt = new PassThrough()
        pt.end('stream-body')
        return pt
      }),
      createWriteStream: vi.fn(() => {
        const ws = new Writable({
          write(chunk, _enc, cb) {
            chunks.push(Buffer.from(chunk))
            cb()
          }
        })
        ws.destroy = function (this: Writable) {
          queueMicrotask(() => this.emit('close'))
          return this
        }
        return ws
      })
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => dirStat),
      mkdir: vi.fn(async () => undefined),
      readdir: vi.fn(async (p: string) => {
        if (p === '/srv/dest') return []
        if (p === '/srv/src/bundle') return [{ filename: 'data.bin', isDirectory: false, isSymlink: false }]
        return []
      }),
      lstat: vi.fn(async (p: string) => {
        if (p === '/srv/src/bundle') return dirStat
        if (p === '/srv/src/bundle/data.bin') return fileStat
        throw new SshError('NOT_FOUND', 'missing')
      }),
      exec: vi.fn(async () => ({ code: 127, stdout: '', stderr: 'exec disabled' }))
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const res = await copyRemote('sess-1', ['/srv/src/bundle'], '/srv/dest')
    expect(res.failures).toEqual([])
    expect(res.copied).toEqual([{ sourcePath: '/srv/src/bundle', targetPath: '/srv/dest/bundle' }])
    expect(shell.mkdir).toHaveBeenCalledWith('/srv/dest/bundle')
    expect(Buffer.concat(chunks).toString('utf8')).toBe('stream-body')
  })

  it('does not unlink a destination when the exclusive stream open fails before acquiring a handle', async () => {
    const sftp = {
      createReadStream: vi.fn(() => new PassThrough()),
      createWriteStream: vi.fn(() => {
        const stream = new Writable({
          write(_chunk, _encoding, callback) {
            callback()
          }
        })
        // Simulate ssh2 returning a generic SFTP open failure without acquiring a handle or emitting close.
        stream.destroy = function (this: Writable) {
          return this
        }
        queueMicrotask(() => stream.emit('error', Object.assign(new Error('SFTP open failed'), { code: 4 })))
        return stream
      })
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => dirStat),
      readdir: vi.fn(async () => []),
      lstat: vi.fn(async (p: string) => {
        if (p === '/srv/src/file.txt') return fileStat
        throw new SshError('NOT_FOUND', 'missing')
      }),
      exec: vi.fn(async () => {
        throw new SshError('SSH_EXEC', 'Channel open failure: open failed')
      }),
      unlink: vi.fn(async () => undefined)
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const result = await copyRemote('sess-1', ['/srv/src/file.txt'], '/srv/dest')

    expect(result.copied).toEqual([])
    expect(result.failures[0].error).toMatch(/SFTP open failed/)
    expect(shell.unlink).not.toHaveBeenCalled()
  })

  it('removes a partial destination when the source fails after handle acquisition but before open', async () => {
    const source = new PassThrough()
    let handleAcquired = false
    const sftp = {
      createReadStream: vi.fn(() => {
        queueMicrotask(() => {
          handleAcquired = true
          source.emit('error', new Error('source read failed before open'))
        })
        return source
      }),
      createWriteStream: vi.fn(() => {
        const stream = new Writable({
          write(_chunk, _encoding, callback) {
            callback()
          }
        })
        Object.defineProperty(stream, 'pending', {
          get: () => !handleAcquired
        })
        stream.destroy = function (this: Writable) {
          queueMicrotask(() => this.emit('close'))
          return this
        }
        return stream
      })
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => dirStat),
      readdir: vi.fn(async () => []),
      lstat: vi.fn(async (p: string) => {
        if (p === '/srv/src/file.txt') return fileStat
        throw new SshError('NOT_FOUND', 'missing')
      }),
      exec: vi.fn(async () => {
        throw new SshError('SSH_EXEC', 'Channel open failure: open failed')
      }),
      unlink: vi.fn(async () => undefined)
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const result = await copyRemote('sess-1', ['/srv/src/file.txt'], '/srv/dest')

    expect(result.copied).toEqual([])
    expect(result.failures[0].error).toMatch(/source read failed before open/)
    expect(shell.unlink).toHaveBeenCalledTimes(1)
    expect(shell.unlink).toHaveBeenCalledWith('/srv/dest/file.txt')
  })

  it('removes a partial stream destination only after its write handle opened', async () => {
    const sftp = {
      createReadStream: vi.fn(() => {
        const stream = new PassThrough()
        stream.end('source')
        return stream
      }),
      createWriteStream: vi.fn(() =>
        new Writable({
          write(this: Writable, _chunk, _encoding, callback) {
            this.emit('open')
            callback(new Error('remote write failed'))
          }
        })
      )
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => dirStat),
      readdir: vi.fn(async () => []),
      lstat: vi.fn(async (p: string) => {
        if (p === '/srv/src/file.txt') return fileStat
        throw new SshError('NOT_FOUND', 'missing')
      }),
      exec: vi.fn(async () => {
        throw new SshError('SSH_EXEC', 'Channel open failure: open failed')
      }),
      unlink: vi.fn(async () => undefined)
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const result = await copyRemote('sess-1', ['/srv/src/file.txt'], '/srv/dest')

    expect(result.copied).toEqual([])
    expect(result.failures[0].error).toMatch(/remote write failed/)
    expect(shell.unlink).toHaveBeenCalledTimes(1)
    expect(shell.unlink).toHaveBeenCalledWith('/srv/dest/file.txt')
  })

  it('rejects copying a remote folder into itself or a descendant', async () => {
    const shell = {
      sftp: vi.fn(),
      stat: vi.fn(async () => dirStat),
      readdir: vi.fn(async () => []),
      lstat: vi.fn(async () => dirStat),
      exec: vi.fn()
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const res = await copyRemote('sess-1', ['/srv/app'], '/srv/app/sub')
    expect(res.copied).toEqual([])
    expect(res.failures[0].error).toMatch(/itself or one of its subdirectories/i)
    expect(shell.exec).not.toHaveBeenCalled()
  })

  it('propagates SSH_TIMEOUT and non-126/127 cp errors without running SFTP fallback on partial files', async () => {
    const sftp = { ext_copy_data: undefined }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => dirStat),
      mkdir: vi.fn(async () => undefined),
      readdir: vi.fn(async () => []),
      lstat: vi.fn(async (p: string) => {
        if (p === '/srv/src/big') return dirStat
        throw new SshError('NOT_FOUND', 'missing')
      }),
      exec: vi.fn().mockRejectedValueOnce(new SshError('SSH_TIMEOUT', 'Command timed out after 120000ms', true))
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const timeoutRes = await copyRemote('sess-1', ['/srv/src/big'], '/srv/dest')
    expect(timeoutRes.copied).toEqual([])
    expect(timeoutRes.failures[0].error).toMatch(/timed out/i)
    expect(shell.mkdir).not.toHaveBeenCalled()

    shell.exec.mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'cp: No space left on device' })
    const cpFailRes = await copyRemote('sess-1', ['/srv/src/big'], '/srv/dest')
    expect(cpFailRes.copied).toEqual([])
    expect(cpFailRes.failures[0].error).toBe('cp: No space left on device')
    expect(shell.mkdir).not.toHaveBeenCalled()
  })

  it('closes handles before unlinking on ext_copy_data failure and probes ext_copy_data only once per batch', async () => {
    const events: string[] = []
    const sftp = {
      open: vi.fn((_p: string, flags: string, cb: (err: Error | null, h: Buffer) => void) =>
        cb(null, Buffer.from(flags))
      ),
      close: vi.fn((h: Buffer, cb: () => void) => {
        events.push(`close:${h.toString()}`)
        cb()
      }),
      ext_copy_data: vi.fn((_s: Buffer, _so: number, _l: number, _d: Buffer, _do: number, cb: (err?: Error | null) => void) =>
        cb(new Error('EOPNOTSUPP'))
      )
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => dirStat),
      unlink: vi.fn(async (p: string) => {
        events.push(`unlink:${p}`)
      }),
      readdir: vi.fn(async () => []),
      lstat: vi.fn(async (p: string) => {
        if (p === '/srv/src/a.txt' || p === '/srv/src/b.txt') return fileStat
        throw new SshError('NOT_FOUND', 'missing')
      }),
      exec: vi.fn(async () => ({ code: 0, stdout: '', stderr: '' }))
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const res = await copyRemote('sess-1', ['/srv/src/a.txt', '/srv/src/b.txt'], '/srv/dest')
    expect(res.failures).toEqual([])
    expect(res.copied).toHaveLength(2)
    expect(sftp.ext_copy_data).toHaveBeenCalledTimes(1)
    const closeIdx = events.indexOf('close:wx')
    const unlinkIdx = events.indexOf('unlink:/srv/dest/a.txt')
    expect(closeIdx).toBeGreaterThanOrEqual(0)
    expect(unlinkIdx).toBeGreaterThan(closeIdx)
  })

  it('normalizes double slashes and .. segments before root and self-copy checks', async () => {
    const shell = {
      sftp: vi.fn(),
      stat: vi.fn(async () => dirStat),
      readdir: vi.fn(async () => []),
      lstat: vi.fn(async () => dirStat),
      exec: vi.fn()
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const res = await copyRemote('sess-1', ['/srv/app', '/a/..', 'relative/path'], '/srv//app/sub/')
    expect(res.copied).toEqual([])
    expect(res.failures).toHaveLength(3)
    expect(res.failures[0].error).toMatch(/itself or one of its subdirectories/i)
    expect(res.failures[1].error).toMatch(/Refusing to copy/i)
    expect(res.failures[2].error).toMatch(/Refusing to copy/i)
    expect(shell.exec).not.toHaveBeenCalled()
  })
})


describe('RemoteFsService.downloadForEdit cancellation', () => {
  it.each([true, false])('rejects with CANCELLED (pre-aborted=%s)', async (preAborted) => {
    const sftp = { createReadStream: vi.fn(() => new PassThrough()) }
    vi.mocked(SessionManager.getInstance).mockReturnValue({
      shell: vi.fn(() => ({ sftp: vi.fn(async () => sftp) }))
    } as any)
    const dir = await mkdtemp(join(tmpdir(), 'ferry-dl-'))
    const controller = new AbortController()
    if (preAborted) controller.abort()
    const pending = downloadForEdit('s', '/r/file', join(dir, 'out'), undefined, controller.signal)
    if (!preAborted) controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    await rm(dir, { recursive: true, force: true })
  })

  it('falls back to SFTP copy when exec channel fails to open (SFTP-only server) and preserves EEXIST from ext_copy_data', async () => {
    const chunks: Buffer[] = []
    const sftp = {
      ext_copy_data: undefined as unknown,
      open: vi.fn((_p: string, flags: string, cb: (err: Error | null, h?: Buffer) => void) => {
        if (flags === 'wx') {
          cb(Object.assign(new Error('File already exists'), { code: 11 }))
          return
        }
        cb(null, Buffer.from(flags))
      }),
      close: vi.fn((_h: Buffer, cb: () => void) => cb()),
      createReadStream: vi.fn(() => {
        const pt = new PassThrough()
        pt.end('sftp-only-body')
        return pt
      }),
      createWriteStream: vi.fn(() => {
        const ws = new Writable({
          write(chunk, _enc, cb) {
            chunks.push(Buffer.from(chunk))
            cb()
          }
        })
        ws.destroy = function (this: Writable) {
          queueMicrotask(() => this.emit('close'))
          return this
        }
        return ws
      })
    }
    const dirStat = { isDirectory: () => true, isSymbolicLink: () => false }
    const fileStat = { isDirectory: () => false, isSymbolicLink: () => false }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => dirStat),
      readdir: vi.fn(async () => []),
      lstat: vi.fn(async (p: string) => {
        if (p === '/srv/src/file.txt') return fileStat
        throw new SshError('NOT_FOUND', 'missing')
      }),
      exec: vi.fn(async () => {
        throw new SshError('SSH_EXEC', 'Channel open failure: open failed')
      })
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    // 1. SFTP-only server falls back to streamRemoteFileCopy when exec throws SSH_EXEC
    const okRes = await copyRemote('sess-1', ['/srv/src/file.txt'], '/srv/dest')
    expect(okRes.failures).toEqual([])
    expect(okRes.copied).toEqual([{ sourcePath: '/srv/src/file.txt', targetPath: '/srv/dest/file.txt' }])
    expect(Buffer.concat(chunks).toString('utf8')).toBe('sftp-only-body')

    // 2. EEXIST from trySftpCopyData is preserved rather than overwriting via cp/stream
    sftp.ext_copy_data = vi.fn()
    const existRes = await copyRemote('sess-1', ['/srv/src/file.txt'], '/srv/dest')
    expect(existRes.copied).toEqual([])
    expect(existRes.failures[0].error).toMatch(/already exists/i)
  })

  it('unlinks partial destination when write handle is acquired before open event and source fails, without unlinking failed wx opens', async () => {
    const unlink = vi.fn(async () => undefined)
    const dirStat = { isDirectory: () => true, isSymbolicLink: () => false }
    const fileStat = { isDirectory: () => false, isSymbolicLink: () => false }

    // Case 1: writeStream acquires handle (before 'open' emits) and readStream fails -> must unlink
    const sftpOwned = {
      ext_copy_data: undefined as unknown,
      createReadStream: vi.fn(() => {
        const pt = new PassThrough()
        queueMicrotask(() => pt.destroy(new Error('read aborted')))
        return pt
      }),
      createWriteStream: vi.fn(() => {
        const ws = new Writable({ write: (_c, _e, cb) => cb() }) as Writable & { handle?: Buffer }
        ws.handle = Buffer.from('dest-handle')
        ws.destroy = function (this: Writable) {
          queueMicrotask(() => this.emit('close'))
          return this
        }
        return ws
      })
    }
    const shellOwned = {
      sftp: vi.fn(async () => sftpOwned),
      stat: vi.fn(async () => dirStat),
      readdir: vi.fn(async () => []),
      lstat: vi.fn(async (p: string) => {
        if (p === '/srv/src/file.txt') return fileStat
        throw new SshError('NOT_FOUND', 'missing')
      }),
      exec: vi.fn(async () => {
        throw new SshError('SSH_EXEC', 'Exec disabled')
      }),
      unlink
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shellOwned } as any)

    const ownedRes = await copyRemote('sess-1', ['/srv/src/file.txt'], '/srv/dest')
    expect(ownedRes.copied).toEqual([])
    expect(ownedRes.failures).toHaveLength(1)
    expect(unlink).toHaveBeenCalledWith('/srv/dest/file.txt')

    // Case 2: wx open fails with EEXIST (no handle) -> must NOT unlink existing destination
    unlink.mockClear()
    const sftpWx = {
      ext_copy_data: undefined as unknown,
      createReadStream: vi.fn(() => new PassThrough()),
      createWriteStream: vi.fn(() => {
        const ws = new Writable({ write: (_c, _e, cb) => cb() })
        queueMicrotask(() => ws.emit('error', Object.assign(new Error('File already exists'), { code: 11 })))
        return ws
      })
    }
    shellOwned.sftp = vi.fn(async () => sftpWx)

    const wxRes = await copyRemote('sess-1', ['/srv/src/file.txt'], '/srv/dest')
    expect(wxRes.copied).toEqual([])
    expect(wxRes.failures[0].error).toMatch(/already exists/i)
    expect(unlink).not.toHaveBeenCalled()
  })

  it('downloadForEditSudo rejects immediately with CANCELLED when signal is pre-aborted without touching localPath', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ferry-sudo-abort-'))
    const localFile = join(dir, 'secret.conf')
    const controller = new AbortController()
    controller.abort()
    const shell = { execStream: vi.fn() }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    try {
      await expect(downloadForEditSudo('sess-1', '/etc/shadow', localFile, controller.signal)).rejects.toMatchObject({
        code: 'CANCELLED'
      })
      expect(shell.execStream).not.toHaveBeenCalled()
      await expect(readFile(localFile, 'utf8')).rejects.toThrow()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('readRemoteBufferForDiff handles 0-byte, in-limit, and growing files without Incomplete SFTP read', async () => {
    const makeShell = (statSize: number, payload: Buffer | null) => ({
      stat: vi.fn().mockResolvedValue({
        size: statSize,
        isDirectory: () => false
      }),
      sftp: vi.fn(async () => ({
        createReadStream: vi.fn((_path: string, opts: { start: number; end: number }) => {
          expect(opts).toEqual({ start: 0, end: 8 })
          const stream = new PassThrough()
          queueMicrotask(() => {
            if (payload && payload.length > 0) {
              stream.end(payload)
            } else {
              stream.end()
            }
          })
          return stream
        })
      }))
    })

    // Empty 0-byte file
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => makeShell(0, Buffer.alloc(0)) } as any)
    const emptyRes = await readRemoteBufferForDiff('sess-1', '/srv/empty.txt', 8)
    expect(emptyRes).toEqual({ size: 0, isDir: false, buffer: Buffer.alloc(0) })

    // In-limit file (smaller than maxBytes)
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => makeShell(5, Buffer.from('hello')) } as any)
    const okRes = await readRemoteBufferForDiff('sess-1', '/srv/small.txt', 8)
    expect(okRes).toEqual({ size: 5, isDir: false, buffer: Buffer.from('hello') })

    // File whose stat.size <= maxBytes but grows beyond maxBytes during read
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => makeShell(4, Buffer.from('0123456789')) } as any)
    const grownRes = await readRemoteBufferForDiff('sess-1', '/srv/growing.txt', 8)
    expect(grownRes).toEqual({ size: 9, isDir: false })
  })
})

describe('RemoteFsService remote commands run under /bin/sh', () => {
  const fileStat = { isDirectory: () => false, isSymbolicLink: () => false }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each(HOSTILE_VALUES)('copyRemote builds cp from octal-encoded values for %j', async (hostile) => {
    const name = hostile.replace('/tmp/', '')
    const src = `/srv/dir/${name}`
    const sftp = {
      open: vi.fn((_p: string, flags: string, cb: (err: Error | null, h: Buffer) => void) => cb(null, Buffer.from(flags))),
      close: vi.fn((_h: Buffer, cb: () => void) => cb()),
      unlink: vi.fn((_p: string, cb: () => void) => cb()),
      ext_copy_data: vi.fn((_s: Buffer, _so: number, _l: number, _d: Buffer, _do: number, cb: (err?: Error | null) => void) =>
        cb(new Error('EOPNOTSUPP'))
      )
    }
    const shell = {
      sftp: vi.fn(async () => sftp),
      stat: vi.fn(async () => ({ isDirectory: () => true, isSymbolicLink: () => false })),
      unlink: vi.fn(async () => undefined),
      readdir: vi.fn(async () => [{ filename: name }]),
      lstat: vi.fn(async (p: string) => {
        if (p === src) return fileStat
        throw new SshError('NOT_FOUND', 'missing')
      }),
      exec: vi.fn(async (_cmd: string, _opts?: unknown) => ({ code: 0, stdout: '', stderr: '' }))
    }
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => shell } as any)

    const res = await copyRemote('sess-1', [src], '/srv/dir')

    expect(res.failures).toEqual([])
    expect(shell.exec).toHaveBeenCalledTimes(1)
    const cmd = shell.exec.mock.calls[0][0] as string
    expect(cmd).toContain('cp -Rp -- "$src" "$dest"')
    expectPosixShSafe(cmd, [src, res.copied[0].targetPath])
  })

  it.each(HOSTILE_VALUES)('diskUsageRemote builds both df calls from an octal-encoded target for %j', async (hostile) => {
    const exec = vi.fn(async () => ({ code: 0, stdout: '', stderr: '' }))
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => ({ exec }) } as any)

    await diskUsageRemote(`df-${hostile}`, hostile)

    expect(exec).toHaveBeenCalledTimes(1)
    const cmd = (exec.mock.calls[0] as unknown as [string])[0]
    expect(cmd).toContain('df -Pk -- "$target"')
    expect(cmd).toContain('df -Pi -- "$target"')
    expectPosixShSafe(cmd, [hostile.trim()])
  })

  it.each(HOSTILE_VALUES)('the sudo stat, cat, download and upload paths encode %j', async (hostile) => {
    const execWithStdin = vi.fn(async (cmd: string) => ({
      code: 0,
      stdout: Buffer.from(cmd.includes('stat -L -c "%F|%s"') ? 'regular file|3\n' : cmd.includes('%Y') ? '1 3\n' : 'abc'),
      stderr: ''
    }))
    const execStream = vi.fn(async (_cmd: string, opts: { stdoutStream?: Writable; stdinStream?: NodeJS.ReadableStream }) => {
      if (opts.stdoutStream) {
        opts.stdoutStream.end()
        await new Promise((r) => opts.stdoutStream?.on('finish', r))
      }
      if (opts.stdinStream) {
        for await (const _chunk of opts.stdinStream) {
          void _chunk
        }
      }
      return { code: 0, stderr: '' }
    })
    vi.mocked(SessionManager.getInstance).mockReturnValue({ shell: () => ({ execWithStdin, execStream }) } as any)
    const dir = await mkdtemp(join(tmpdir(), 'ferry-sudo-hostile-'))
    const localFile = join(dir, 'f.txt')
    await writeFile(localFile, 'body')

    try {
      await statRemoteSudo('sess-1', hostile)
      await readRemoteBufferForDiffSudo('sess-1', hostile, 1024)
      await downloadForEditSudo('sess-1', hostile, localFile)
      await uploadForEditSudo('sess-1', localFile, hostile)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }

    const commands = [
      ...execWithStdin.mock.calls.map((call) => call[0] as string),
      ...execStream.mock.calls.map((call) => call[0] as string)
    ]
    expect(commands).toHaveLength(5)
    for (const cmd of commands) {
      expectPosixShSafe(cmd, [hostile])
      expect(cmd).toContain('sudo -n ')
    }
  })
})
