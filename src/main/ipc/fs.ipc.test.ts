import { describe, expect, it, vi, beforeEach } from 'vitest'
import { handlers } from './envelope'
import type { IpcResult } from '../../shared/contract'

const registered = handlers as unknown as Map<string, (...args: unknown[]) => Promise<unknown>>

vi.mock('../fs/LocalFsService', () => ({
  list: vi.fn(),
  mkdir: vi.fn(),
  touch: vi.fn(),
  rename: vi.fn(),
  copyLocal: vi.fn(),
  remove: vi.fn(),
  readFileText: vi.fn(),
  writeFileText: vi.fn(),
  stageDroppedEntries: vi.fn(),
  beginStageDrop: vi.fn(),
  finishStageDrop: vi.fn(),
  abortStageDrop: vi.fn(),
  cleanupStagedDropPaths: vi.fn()
}))

vi.mock('../fs/RemoteFsService', () => ({
  listRemote: vi.fn(),
  mkdirRemote: vi.fn(),
  createSymlinkRemote: vi.fn(),
  touchRemote: vi.fn(),
  renameRemote: vi.fn(),
  copyRemote: vi.fn(),
  adminRemote: vi.fn(),
  chmodRemote: vi.fn(),
  readFile: vi.fn(),
  removeRemote: vi.fn()
}))

const operationRegistryMock = {
  run: vi.fn(async (_meta: unknown, fn: (ctx: { signal: AbortSignal; reportProgress: () => void }) => Promise<unknown>) =>
    fn({ signal: new AbortController().signal, reportProgress: vi.fn() })
  )
}

vi.mock('../operations/OperationRegistry', () => ({
  OperationRegistry: { getInstance: () => operationRegistryMock }
}))

async function invoke(channel: string, ...args: unknown[]): Promise<IpcResult<unknown>> {
  const cb = registered.get(channel)
  if (!cb) throw new Error(`channel not registered: ${channel}`)
  return (await cb({}, ...args)) as IpcResult<unknown>
}

describe('fs.ipc', () => {
  let LocalFs: typeof import('../fs/LocalFsService')
  let RemoteFs: typeof import('../fs/RemoteFsService')

  beforeEach(async () => {
    registered.clear()
    vi.clearAllMocks()
    operationRegistryMock.run.mockImplementation(async (_meta, fn) =>
      fn({ signal: new AbortController().signal, reportProgress: vi.fn() })
    )
    LocalFs = await import('../fs/LocalFsService')
    RemoteFs = await import('../fs/RemoteFsService')
    const { registerFsHandlers } = await import('./fs.ipc')
    registerFsHandlers()
  })

  it('fs:local:list forwards the directory path', async () => {
    vi.mocked(LocalFs.list).mockResolvedValueOnce({ entries: [], path: '/tmp' })
    const result = await invoke('fs:local:list', '/tmp')
    expect(LocalFs.list).toHaveBeenCalledWith('/tmp')
    expect(result).toEqual({ ok: true, data: { entries: [], path: '/tmp' } })
  })

  it('fs:local:mkdir forwards the path', async () => {
    const result = await invoke('fs:local:mkdir', '/tmp/new')
    expect(LocalFs.mkdir).toHaveBeenCalledWith('/tmp/new')
    expect(result).toEqual({ ok: true, data: undefined })
  })

  it('fs:local:rename forwards from/to paths', async () => {
    await invoke('fs:local:rename', '/tmp/a', '/tmp/b')
    expect(LocalFs.rename).toHaveBeenCalledWith('/tmp/a', '/tmp/b')
  })

  it('fs:local:delete forwards path and strict boolean isDir', async () => {
    await invoke('fs:local:delete', '/tmp/a', true)
    expect(LocalFs.remove).toHaveBeenCalledWith('/tmp/a', true)
    expect(await invoke('fs:local:delete', '/tmp/a', 1)).toMatchObject({ ok: false, code: 'VALIDATION' })
  })

  it('fs:local:readFile forwards the path', async () => {
    vi.mocked(LocalFs.readFileText).mockResolvedValueOnce({
      path: '/tmp/a.txt',
      content: 'hi',
      truncated: false,
      size: 2
    })
    const result = await invoke('fs:local:readFile', '/tmp/a.txt')
    expect(result).toEqual({ ok: true, data: { path: '/tmp/a.txt', content: 'hi', truncated: false, size: 2 } })
  })

  it('fs:local:writeFile forwards the request object', async () => {
    await invoke('fs:local:writeFile', { path: '/tmp/a.txt', content: 'hello' })
    expect(LocalFs.writeFileText).toHaveBeenCalledWith('/tmp/a.txt', 'hello')
  })

  it('fs:local:writeFile allows empty string content', async () => {
    const result = await invoke('fs:local:writeFile', { path: '/tmp/empty.txt', content: '' })
    expect(LocalFs.writeFileText).toHaveBeenCalledWith('/tmp/empty.txt', '')
    expect(result).toEqual({ ok: true, data: undefined })
  })

  it('fs:local:stage-drop forwards staged entries to LocalFsService', async () => {
    const req = { entries: [{ relativePath: 'notes.txt', isDir: false, data: new Uint8Array([104, 105]) }] }
    const staged = [{ name: 'notes.txt', path: '/tmp/ferry-drop-1/notes.txt', isDir: false, size: 2, modifiedAt: null, isSymlink: false }]
    vi.mocked(LocalFs.stageDroppedEntries).mockResolvedValueOnce(staged)
    const result = await invoke('fs:local:stage-drop', req)
    expect(LocalFs.stageDroppedEntries).toHaveBeenCalledWith(req)
    expect(result).toEqual({ ok: true, data: staged })
  })

  it('forwards streaming stage-drop lifecycle and cleanup channels to LocalFsService', async () => {
    vi.mocked(LocalFs.beginStageDrop).mockResolvedValueOnce({ stageId: 'st-1' })
    expect(await invoke('fs:local:stage-drop-begin', { dirs: ['sub'] })).toEqual({ ok: true, data: { stageId: 'st-1' } })
    expect(LocalFs.beginStageDrop).toHaveBeenCalledWith({ dirs: ['sub'] })

    vi.mocked(LocalFs.finishStageDrop).mockResolvedValueOnce([])
    expect(await invoke('fs:local:stage-drop-finish', { stageId: 'st-1' })).toEqual({ ok: true, data: [] })
    expect(LocalFs.finishStageDrop).toHaveBeenCalledWith('st-1')

    expect(await invoke('fs:local:stage-drop-abort', { stageId: 'st-1' })).toEqual({ ok: true, data: undefined })
    expect(LocalFs.abortStageDrop).toHaveBeenCalledWith('st-1')

    expect(await invoke('fs:local:cleanup-staged-drop', { paths: ['/tmp/ferry-drop-1/a.txt'] })).toEqual({
      ok: true,
      data: undefined
    })
    expect(LocalFs.cleanupStagedDropPaths).toHaveBeenCalledWith(['/tmp/ferry-drop-1/a.txt'])
  })

  it('fs:remote:list forwards sessionId, path, and isPrefetch flag', async () => {
    vi.mocked(RemoteFs.listRemote).mockResolvedValueOnce({ entries: [], path: '/root' })
    const result = await invoke('fs:remote:list', 'sess-1', '/root', true)
    expect(RemoteFs.listRemote).toHaveBeenCalledWith('sess-1', '/root', true)
    expect(result).toEqual({ ok: true, data: { entries: [], path: '/root' } })
  })

  it('fs:remote:mkdir forwards sessionId and path', async () => {
    await invoke('fs:remote:mkdir', 'sess-1', '/root/new')
    expect(RemoteFs.mkdirRemote).toHaveBeenCalledWith('sess-1', '/root/new')
  })

  it('fs:remote:rename forwards sessionId and from/to paths', async () => {
    await invoke('fs:remote:rename', 'sess-1', '/root/a', '/root/b')
    expect(RemoteFs.renameRemote).toHaveBeenCalledWith('sess-1', '/root/a', '/root/b')
  })

  it('fs:remote:delete runs through OperationRegistry and calls removeRemote', async () => {
    const result = await invoke('fs:remote:delete', 'sess-1', '/root/a')
    expect(operationRegistryMock.run).toHaveBeenCalled()
    expect(RemoteFs.removeRemote).toHaveBeenCalledWith('sess-1', '/root/a')
    expect(result).toEqual({ ok: true, data: undefined })
  })

  it('fs:remote:chmod forwards sessionId, path and mode', async () => {
    await invoke('fs:remote:chmod', 'sess-1', '/root/a', '755')
    expect(RemoteFs.chmodRemote).toHaveBeenCalledWith('sess-1', '/root/a', '755')
  })

  it('fs:remote:readFile forwards sessionId and path', async () => {
    vi.mocked(RemoteFs.readFile).mockResolvedValueOnce({ path: '/root/a', content: 'x', truncated: false, size: 1 })
    const result = await invoke('fs:remote:readFile', 'sess-1', '/root/a')
    expect(result).toEqual({ ok: true, data: { path: '/root/a', content: 'x', truncated: false, size: 1 } })
  })

  describe('fs:remote:deleteMany', () => {
    it('deletes every path that succeeds and collects failures for the rest', async () => {
      vi.mocked(RemoteFs.removeRemote).mockImplementation(async (_s, p: string) => {
        if (p === '/root/bad') throw new Error('permission denied')
      })
      const result = await invoke('fs:remote:deleteMany', { sessionId: 'sess-1', paths: ['/root/good', '/root/bad'] })
      expect(result).toMatchObject({
        ok: true,
        data: {
          deletedPaths: ['/root/good'],
          failures: [{ path: '/root/bad', error: 'permission denied' }]
        }
      })
    })

    it('reports an SFTP error result when every path fails', async () => {
      vi.mocked(RemoteFs.removeRemote).mockRejectedValue(new Error('nope'))
      const result = await invoke('fs:remote:deleteMany', { sessionId: 'sess-1', paths: ['/root/a'] })
      expect(result).toMatchObject({ ok: false, code: 'SFTP' })
    })
  })

  it('wraps an underlying LocalFsService throw into an error envelope', async () => {
    vi.mocked(LocalFs.list).mockRejectedValueOnce(new Error('ENOENT'))
    const result = await invoke('fs:local:list', '/missing')
    expect(result).toMatchObject({ ok: false, code: 'UNKNOWN', message: 'ENOENT' })
  })

  describe('runtime payload validation', () => {
    it('rejects malformed local fs payloads with VALIDATION', async () => {
      expect(await invoke('fs:local:list', 123)).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:touch', '')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:mkdir', null)).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:rename', '/tmp/a', '')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:rename', '/tmp/a', '/tmp/b', 'yes')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:delete', '')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:readFile', 42)).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:writeFile', null)).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:writeFile', { path: '/tmp/a.txt', content: 123 })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(await invoke('fs:local:stage-drop', { entries: 'not-array' })).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:stage-drop', { entries: [{ relativePath: '', isDir: false }] })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(
        await invoke('fs:local:stage-drop', { entries: [{ relativePath: 'a.txt', isDir: false, data: 'not-bytes' }] })
      ).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(await invoke('fs:local:stage-drop-begin', { dirs: [123] })).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:stage-drop-finish', {})).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:stage-drop-abort', null)).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:cleanup-staged-drop', { paths: 'bad' })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(LocalFs.touch).not.toHaveBeenCalled()
      expect(LocalFs.writeFileText).not.toHaveBeenCalled()
    })

    it('rejects malformed remote fs payloads with VALIDATION before calling services or OperationRegistry', async () => {
      expect(await invoke('fs:remote:list', '', '/root')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:remote:list', 'sess-1', 123)).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:remote:mkdir', 'sess-1', '')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:remote:touch', '', '/root/a')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:remote:rename', 'sess-1', '/root/a', '')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:remote:delete', 'sess-1', '')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:remote:deleteMany', { sessionId: 'sess-1', paths: 'bad' })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(await invoke('fs:remote:admin', { sessionId: '', path: '/root/a' })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(await invoke('fs:remote:chmod', 'sess-1', '/root/a', '')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:remote:readFile', '', '/root/a')).toMatchObject({ ok: false, code: 'VALIDATION' })
      expect(await invoke('fs:local:copy', { sourcePaths: 'bad', targetDir: '/tmp' })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(await invoke('fs:remote:copy', { sessionId: '', sourcePaths: ['/a'], targetDir: '/b' })).toMatchObject({
        ok: false,
        code: 'VALIDATION'
      })
      expect(LocalFs.copyLocal).not.toHaveBeenCalled()
      expect(RemoteFs.copyRemote).not.toHaveBeenCalled()
      expect(RemoteFs.removeRemote).not.toHaveBeenCalled()
      expect(RemoteFs.adminRemote).not.toHaveBeenCalled()
      expect(operationRegistryMock.run).not.toHaveBeenCalled()
    })
  })

  describe('fs:local:copy & fs:remote:copy', () => {
    it('forwards local copy through OperationRegistry and surfaces all-failed errors', async () => {
      vi.mocked(LocalFs.copyLocal).mockResolvedValueOnce({
        copied: [{ sourcePath: '/tmp/a.txt', targetPath: '/tmp/dest/a.txt' }],
        failures: []
      })
      const okRes = await invoke('fs:local:copy', { sourcePaths: ['/tmp/a.txt'], targetDir: '/tmp/dest' })
      expect(okRes).toEqual({
        ok: true,
        data: { copied: [{ sourcePath: '/tmp/a.txt', targetPath: '/tmp/dest/a.txt' }], failures: [] }
      })
      expect(operationRegistryMock.run).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'copy-local', cancellable: true }),
        expect.any(Function)
      )

      vi.mocked(LocalFs.copyLocal).mockResolvedValueOnce({
        copied: [],
        failures: [{ path: '/tmp/missing.txt', error: 'ENOENT' }]
      })
      const errRes = await invoke('fs:local:copy', { sourcePaths: ['/tmp/missing.txt'], targetDir: '/tmp/dest' })
      expect(errRes).toMatchObject({ ok: false, code: 'LOCAL_FS', message: 'Could not copy: ENOENT' })
    })

    it('forwards remote copy through OperationRegistry and surfaces all-failed errors', async () => {
      vi.mocked(RemoteFs.copyRemote).mockResolvedValueOnce({
        copied: [{ sourcePath: '/srv/a.txt', targetPath: '/srv/b/a.txt' }],
        failures: []
      })
      const okRes = await invoke('fs:remote:copy', {
        sessionId: 'sess-1',
        sourcePaths: ['/srv/a.txt'],
        targetDir: '/srv/b'
      })
      expect(okRes).toEqual({
        ok: true,
        data: { copied: [{ sourcePath: '/srv/a.txt', targetPath: '/srv/b/a.txt' }], failures: [] }
      })
      expect(operationRegistryMock.run).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'copy-remote', sessionId: 'sess-1', cancellable: true }),
        expect.any(Function)
      )

      vi.mocked(RemoteFs.copyRemote).mockResolvedValueOnce({
        copied: [],
        failures: [{ path: '/srv/bad', error: 'Permission denied' }]
      })
      const errRes = await invoke('fs:remote:copy', {
        sessionId: 'sess-1',
        sourcePaths: ['/srv/bad'],
        targetDir: '/srv/b'
      })
      expect(errRes).toMatchObject({ ok: false, code: 'SFTP', message: 'Could not copy: Permission denied' })

      const { dispatchInvoke } = await import('../../sidecar/protocol')
      vi.mocked(RemoteFs.copyRemote).mockResolvedValueOnce({
        copied: [],
        failures: [{ path: '/srv/bad', error: 'Permission denied' }]
      })
      const protocolRes = await dispatchInvoke('fs:remote:copy', [
        { sessionId: 'sess-1', sourcePaths: ['/srv/bad'], targetDir: '/srv/b' }
      ])
      expect(protocolRes).toMatchObject({
        ok: false,
        code: 'SFTP',
        message: 'Could not copy: Permission denied'
      })
    })
  })

  describe('fs:remote:createSymlink', () => {
    it('forwards validated symlink creation requests to createSymlinkRemote', async () => {
      vi.mocked(RemoteFs.createSymlinkRemote).mockResolvedValueOnce(undefined)
      const res = await invoke('fs:remote:createSymlink', {
        sessionId: 'sess-1',
        targetPath: '/var/www/releases/v2',
        linkPath: '/var/www/current',
        overwrite: true
      })
      expect(RemoteFs.createSymlinkRemote).toHaveBeenCalledWith({
        sessionId: 'sess-1',
        targetPath: '/var/www/releases/v2',
        linkPath: '/var/www/current',
        overwrite: true
      })
      expect(res).toEqual({ ok: true, data: undefined })
    })

    it('rejects missing paths or non-boolean overwrite values', async () => {
      expect(
        await invoke('fs:remote:createSymlink', {
          sessionId: 'sess-1',
          targetPath: '',
          linkPath: '/var/www/current'
        })
      ).toMatchObject({ ok: false, code: 'VALIDATION' })

      expect(
        await invoke('fs:remote:createSymlink', {
          sessionId: 'sess-1',
          targetPath: '/var/www/releases/v2',
          linkPath: '/var/www/current',
          overwrite: 'yes'
        })
      ).toMatchObject({ ok: false, code: 'VALIDATION' })
    })

    it('surfaces ALREADY_EXISTS errors when linkPath exists without overwrite', async () => {
      const { SshError } = await import('../ssh/errors')
      vi.mocked(RemoteFs.createSymlinkRemote).mockRejectedValueOnce(
        new SshError('ALREADY_EXISTS', '"/var/www/current" already exists')
      )
      const res = await invoke('fs:remote:createSymlink', {
        sessionId: 'sess-1',
        targetPath: '/var/www/releases/v2',
        linkPath: '/var/www/current'
      })
      expect(res).toMatchObject({ ok: false, code: 'ALREADY_EXISTS' })
    })
  })
})