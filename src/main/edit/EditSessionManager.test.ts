import { randomUUID } from 'crypto'
import { promises as fs } from 'fs'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EVENT_CHANNELS, type EditEvent } from '../../shared/contract'
import { statRemoteForEdit } from '../fs/RemoteFsService'
import { testHost } from '../host/testHost.setup'
import { isUnsafeToOpenExternally } from './EditSessionManager'
import { host, setHost } from '../host/host'

const broadcastEvents: EditEvent[] = []
setHost({
  ...testHost,
  broadcast: (channel, event) => {
    if (channel === EVENT_CHANNELS.editEvent) {
      broadcastEvents.push(event as EditEvent)
    }
  },
  openPath: vi.fn(async () => '')
})

vi.mock('../fs/RemoteFsService', () => ({
  downloadForEdit: vi.fn(async (_sessionId: string, _remotePath: string, localPath: string) => {
    await fs.writeFile(localPath, 'original content')
  }),
  downloadForEditSudo: vi.fn(async (_sessionId: string, _remotePath: string, localPath: string) => {
    await fs.writeFile(localPath, 'sudo content')
  }),
  uploadForEdit: vi.fn(async () => {}),
  uploadForEditSudo: vi.fn(async () => {}),
  statRemoteForEdit: vi.fn(async () => ({ kind: 'ok', mtimeMs: 1000, size: 16 })),
  statRemoteSudo: vi.fn(async () => ({ kind: 'ok', mtimeMs: 1000, size: 16 }))
}))

async function tempSubdirsFor(sessionId: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(path.join(testHost.dataDir, 'edit-sessions', sessionId))
    return entries.filter((name) => !name.endsWith('.meta.json'))
  } catch {
    return []
  }
}

describe('EditSessionManager', () => {
  let EditSessionManager: typeof import('./EditSessionManager').EditSessionManager

  beforeEach(async () => {
    broadcastEvents.length = 0
    vi.clearAllMocks()
    vi.resetModules()
    ;({ EditSessionManager } = await import('./EditSessionManager'))
  })

  afterEach(async () => {
    await EditSessionManager.getInstance().disposeAll()
  })

  it('dedups: opening the same (sessionId, remotePath) twice reuses the existing temp file/editId instead of re-downloading', async () => {
    const manager = EditSessionManager.getInstance()
    const sessionId = `session-${randomUUID()}`
    const { downloadForEdit } = await import('../fs/RemoteFsService')

    const first = await manager.openRemote(sessionId, '/remote/report.txt')
    const second = await manager.openRemote(sessionId, '/remote/report.txt')

    expect(second.editId).toBe(first.editId)
    expect(downloadForEdit).toHaveBeenCalledOnce()
    expect(first.localTempPath.startsWith(path.join(testHost.dataDir, 'edit-sessions'))).toBe(true)
  })

  it('disposeAll deletes a fully-synced temp file but preserves one with local changes never re-uploaded', async () => {
    const manager = EditSessionManager.getInstance()
    const sessionId = `session-${randomUUID()}`

    const before1 = await tempSubdirsFor(sessionId)
    await manager.openRemote(sessionId, '/remote/synced.txt')
    const after1 = await tempSubdirsFor(sessionId)
    const syncedSubdir = after1.find((d) => !before1.includes(d))
    expect(syncedSubdir).toBeDefined()
    const syncedPath = path.join(testHost.dataDir, 'edit-sessions', sessionId, syncedSubdir as string, 'synced.txt')

    await manager.openRemote(sessionId, '/remote/unsynced.txt')
    const after2 = await tempSubdirsFor(sessionId)
    const unsyncedSubdir = after2.find((d) => !after1.includes(d))
    expect(unsyncedSubdir).toBeDefined()
    const unsyncedPath = path.join(testHost.dataDir, 'edit-sessions', sessionId, unsyncedSubdir as string, 'unsynced.txt')

    // Some editors preserve the original modification time on save.
    await fs.writeFile(unsyncedPath, 'edited but not yet synced')
    const older = new Date('2001-01-01T00:00:00.000Z')
    await fs.utimes(unsyncedPath, older, older)

    await manager.disposeAll()

    await expect(fs.access(syncedPath)).rejects.toThrow()
    await expect(fs.access(unsyncedPath)).resolves.toBeUndefined()
  })

  it('fails closed on stat error, detects deletion as conflict, and increments conflictRevision on repeat saves', async () => {
    const manager = EditSessionManager.getInstance()
    const { statRemoteForEdit, uploadForEdit } = await import('../fs/RemoteFsService')
    const statMock = vi.mocked(statRemoteForEdit)
    statMock.mockResolvedValue({ kind: 'ok', mtimeMs: 1000, size: 16 })

    const sessionId = `session-${randomUUID()}`
    const { editId, localTempPath } = await manager.openRemote(sessionId, '/remote/conflict.txt', true)

    await fs.writeFile(localTempPath, 'local edit 1')
    statMock.mockResolvedValueOnce({ kind: 'error', message: 'SFTP channel lost' })
    await (manager as unknown as { reupload: (entry: unknown) => Promise<void> }).reupload(
      (manager as unknown as { edits: Map<string, unknown> }).edits.get(editId)
    )
    expect(uploadForEdit).not.toHaveBeenCalled()
    expect(broadcastEvents.at(-1)).toMatchObject({ editId, state: 'upload-error' })

    statMock.mockResolvedValueOnce({ kind: 'not-found' })
    await (manager as unknown as { reupload: (entry: unknown) => Promise<void> }).reupload(
      (manager as unknown as { edits: Map<string, unknown> }).edits.get(editId)
    )
    expect(broadcastEvents.at(-1)).toMatchObject({ editId, state: 'remote-changed', conflictRevision: 1 })
    expect(await manager.listEdits()).toContainEqual(expect.objectContaining({ editId, conflict: true }))

    await fs.writeFile(localTempPath, 'local edit 2')
    statMock.mockResolvedValueOnce({ kind: 'ok', mtimeMs: 2000, size: 32 })
    await (manager as unknown as { reupload: (entry: unknown) => Promise<void> }).reupload(
      (manager as unknown as { edits: Map<string, unknown> }).edits.get(editId)
    )
    expect(broadcastEvents.at(-1)).toMatchObject({ editId, state: 'remote-changed', conflictRevision: 2 })
    expect(uploadForEdit).not.toHaveBeenCalled()
  })

  it('reapOrphanTempDirs cleans empty and dead synced dirs while preserving fresh unsynced crash-recovery dirs', async () => {
    const manager = EditSessionManager.getInstance()
    const editRoot = path.join(testHost.dataDir, 'edit-sessions', `reap-${randomUUID()}`)
    const emptyDir = path.join(editRoot, 'empty-dir')
    const syncedDir = path.join(editRoot, 'synced-dir')
    const unsyncedFreshDir = path.join(editRoot, 'unsynced-fresh')
    const unsyncedExpiredDir = path.join(editRoot, 'unsynced-expired')

    await fs.mkdir(emptyDir, { recursive: true })
    await fs.mkdir(syncedDir, { recursive: true })
    await fs.mkdir(unsyncedFreshDir, { recursive: true })
    await fs.mkdir(unsyncedExpiredDir, { recursive: true })

    await fs.writeFile(path.join(syncedDir, 'a.txt'), 'clean')
    await fs.writeFile(`${syncedDir}.meta.json`, JSON.stringify({ pid: 999_999_999, synced: true, updatedAt: Date.now() }))

    await fs.writeFile(path.join(unsyncedFreshDir, 'b.txt'), 'unsaved')
    await fs.writeFile(`${unsyncedFreshDir}.meta.json`, JSON.stringify({ pid: 999_999_999, synced: false, updatedAt: Date.now() }))

    await fs.writeFile(path.join(unsyncedExpiredDir, 'c.txt'), 'very old')
    const oldDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)
    await fs.utimes(path.join(unsyncedExpiredDir, 'c.txt'), oldDate, oldDate)
    await fs.utimes(unsyncedExpiredDir, oldDate, oldDate)
    await fs.writeFile(`${unsyncedExpiredDir}.meta.json`, JSON.stringify({ pid: 999_999_999, synced: false, updatedAt: oldDate.getTime() }))

    await manager.reapOrphanTempDirs({ maxAgeMs: 7 * 24 * 60 * 60 * 1000 })

    await expect(fs.access(emptyDir)).rejects.toThrow()
    await expect(fs.access(syncedDir)).rejects.toThrow()
    await expect(fs.access(unsyncedExpiredDir)).rejects.toThrow()
    await expect(fs.access(path.join(unsyncedFreshDir, 'b.txt'))).resolves.toBeUndefined()

    await fs.rm(editRoot, { recursive: true, force: true })
  })

  it('aborts in-flight openRemote when closeAllForSession is called (P3-5)', async () => {
    let resolveStat!: (res: { kind: 'ok'; mtimeMs: number; size: number }) => void
    vi.mocked(statRemoteForEdit).mockImplementationOnce(
      () => new Promise((r) => { resolveStat = r })
    )
    const manager = EditSessionManager.getInstance()
    const openPromise = manager.openRemote('sess-abort-edit', '/srv/slow.txt', true)
    await Promise.resolve()

    manager.closeAllForSession('sess-abort-edit')
    resolveStat({ kind: 'ok', mtimeMs: 1000, size: 10 })

    await expect(openPromise).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(await manager.listEdits()).toEqual([])
  })

  describe('opening remote downloads externally', () => {
    it('flags anything the OS default verb would run, case-insensitively, and nothing else', () => {
      for (const name of ['x.cmd', 'X.BAT', 'a.ps1', 'a.exe', 'a.hta', 'a.lnk', 'a.url', 'a.scr', 'a.js', 'a.vbs', 'a.msi', 'a.reg', 'a.jar', 'a.wsf', 'run.command', 'setup.TOOL', 'term.terminal', 'My.app', 'inst.pkg', 'inst.mpkg', 'disk.dmg', 'auto.workflow', 'a.scpt', 'a.scptd', 'a.applescript', 'app.desktop', 'Ferry.AppImage', 'pkg.deb', 'pkg.rpm', 'run.SH', 'rc.zsh', 'rc.bash', 'rc.fish', 'inst.run']) {
        expect(isUnsafeToOpenExternally(name, ''), name).toBe(true)
      }
      for (const name of ['x.txt', 'notes.md', 'photo.png', 'Makefile', 'archive.tar.gz']) {
        expect(isUnsafeToOpenExternally(name, ''), name).toBe(false)
      }
      expect(isUnsafeToOpenExternally('a.foo', '.COM;.FOO')).toBe(true)
      expect(isUnsafeToOpenExternally('a.foo', undefined)).toBe(false)
    })

    it('refuses to open a remote .cmd externally before downloading anything', async () => {
      const manager = EditSessionManager.getInstance()
      const { downloadForEdit } = await import('../fs/RemoteFsService')

      await expect(manager.openRemote(`session-${randomUUID()}`, '/srv/deploy.cmd')).rejects.toMatchObject({
        code: 'VALIDATION',
        message: 'Executable files open in the built-in editor only'
      })
      expect(downloadForEdit).not.toHaveBeenCalled()
      expect(host().openPath).not.toHaveBeenCalled()
    })

    it('still lets the built-in editor load an executable, but openExternal then refuses it', async () => {
      const manager = EditSessionManager.getInstance()
      const opened = await manager.openRemote(`session-${randomUUID()}`, '/srv/deploy.cmd', true)

      await expect(manager.openExternal(opened.editId)).rejects.toMatchObject({ code: 'VALIDATION' })
      expect(host().openPath).not.toHaveBeenCalled()
    })

    it('opens an ordinary text file externally', async () => {
      const manager = EditSessionManager.getInstance()
      const opened = await manager.openRemote(`session-${randomUUID()}`, '/srv/notes.txt', true)

      await manager.openExternal(opened.editId)
      expect(host().openPath).toHaveBeenCalledWith(opened.localTempPath)
    })

    it('refuses to open macOS and Linux executable/installer extensions externally', async () => {
      const manager = EditSessionManager.getInstance()
      const { downloadForEdit } = await import('../fs/RemoteFsService')

      for (const remotePath of ['/srv/run.sh', '/srv/launch.command', '/srv/app.desktop', '/srv/Ferry.AppImage']) {
        await expect(manager.openRemote(`session-${randomUUID()}`, remotePath)).rejects.toMatchObject({
          code: 'VALIDATION',
          message: 'Executable files open in the built-in editor only'
        })
      }
      expect(downloadForEdit).not.toHaveBeenCalled()
      expect(host().openPath).not.toHaveBeenCalled()

      const opened = await manager.openRemote(`session-${randomUUID()}`, '/srv/run.sh', true)
      await expect(manager.openExternal(opened.editId)).rejects.toMatchObject({ code: 'VALIDATION' })
      expect(host().openPath).not.toHaveBeenCalled()
    })

    it.runIf(process.platform === 'win32')('marks the downloaded file as coming from the internet zone', async () => {
      const manager = EditSessionManager.getInstance()
      const opened = await manager.openRemote(`session-${randomUUID()}`, '/srv/notes.txt', true)

      const zone = await fs.readFile(`${opened.localTempPath}:Zone.Identifier`, 'utf8')
      expect(zone).toBe('[ZoneTransfer]\r\nZoneId=3\r\n')
    })

    it.runIf(process.platform !== 'win32')('strips executable permission bits (0o600) on downloaded POSIX temp files', async () => {
      const manager = EditSessionManager.getInstance()
      const { downloadForEdit } = await import('../fs/RemoteFsService')
      vi.mocked(downloadForEdit).mockImplementationOnce(async (_sid, _rp, localPath) => {
        await fs.writeFile(localPath, '#!/bin/sh\necho hi\n', { mode: 0o755 })
      })

      const opened = await manager.openRemote(`session-${randomUUID()}`, '/srv/script.sh', true)
      const stats = await fs.stat(opened.localTempPath)
      expect(stats.mode & 0o777).toBe(0o600)
    })
  })
})
