import { writeFileSync } from 'fs'
import { lstat, mkdtemp, mkdir, realpath, rm, symlink, writeFile, readFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { Client } from 'ssh2'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionManager } from '../ssh/SessionManager'
import { RemoteShell, type SftpEntry } from '../ssh/RemoteShell'
import { TransferQueue } from '../transfer/TransferQueue'
import type { SyncOptions } from '../../shared/contract'
import { computeDiff, computePlan, matchesExcludePattern, normalizeExcludePatterns, previewSync, runSync, type TreeItem } from './SyncService'

function file(relPath: string, size: number, mtimeMs?: number): TreeItem {
  return { relPath, isDir: false, size, mtimeMs }
}

function dir(relPath: string): TreeItem {
  return { relPath, isDir: true, size: 0 }
}

describe('computePlan', () => {
  it('transfers a file missing from the destination', () => {
    const plan = computePlan([file('a.txt', 10, 1000)], [], false)
    expect(plan.toTransfer).toEqual([{ relPath: 'a.txt', size: 10, action: 'new' }])
    expect(plan.totalBytes).toBe(10)
  })

  it('does not transfer a file that is identical on both sides', () => {
    const plan = computePlan([file('a.txt', 10, 1000)], [file('a.txt', 10, 1000)], false)
    expect(plan.toTransfer).toEqual([])
  })

  it('transfers a file whose size differs, even with identical mtime', () => {
    const plan = computePlan([file('a.txt', 20, 1000)], [file('a.txt', 10, 1000)], false)
    expect(plan.toTransfer).toEqual([{ relPath: 'a.txt', size: 20, action: 'overwrite' }])
  })

  it('transfers a file whose source mtime is newer than the destination beyond the tolerance window', () => {
    const plan = computePlan([file('a.txt', 10, 10_000)], [file('a.txt', 10, 1000)], false)
    expect(plan.toTransfer).toEqual([{ relPath: 'a.txt', size: 10, action: 'overwrite' }])
  })

  it('does NOT transfer when the source is only marginally newer (within the 2s tolerance — SFTP whole-second mtime vs. local ms-precision)', () => {
    const plan = computePlan([file('a.txt', 10, 2500)], [file('a.txt', 10, 1000)], false)
    expect(plan.toTransfer).toEqual([])
  })

  it('never overwrites when the destination is newer than the source, regardless of tolerance', () => {
    const plan = computePlan([file('a.txt', 10, 1000)], [file('a.txt', 10, 999_999)], false)
    expect(plan.toTransfer).toEqual([])
  })

  it('ignores directory entries when diffing files', () => {
    const plan = computePlan([dir('sub'), file('sub/a.txt', 5, 1000)], [dir('sub')], false)
    expect(plan.toTransfer).toEqual([{ relPath: 'sub/a.txt', size: 5, action: 'new' }])
  })

  it('produces no deletions when deleteExtras is false, even if the destination has extras', () => {
    const plan = computePlan([file('a.txt', 10, 1000)], [file('a.txt', 10, 1000), file('extra.txt', 3, 1000)], false)
    expect(plan.toDelete).toEqual([])
  })

  it('identifies a destination-only top-level file as an extra when deleteExtras is true', () => {
    const plan = computePlan([file('a.txt', 10, 1000)], [file('a.txt', 10, 1000), file('extra.txt', 3, 1000)], true)
    expect(plan.toDelete).toEqual(['extra.txt'])
  })

  it('lists every deletion under a destination-only top-level directory', () => {
    const plan = computePlan(
      [file('a.txt', 10, 1000)],
      [file('a.txt', 10, 1000), dir('extra-dir'), file('extra-dir/nested.txt', 3, 1000)],
      true
    )
    expect(plan.toDelete).toEqual(['extra-dir', 'extra-dir/nested.txt'])
  })

  it('uses source symlink names to protect matching top-level entries without transferring the links', () => {
    const sourceLink: TreeItem = { relPath: 'shared', isDir: false, isSymlink: true, size: 0 }
    const destination = [dir('shared'), file('shared/keep.txt', 3)]
    expect(computePlan([sourceLink], destination, true)).toEqual({ toDelete: [], toTransfer: [], totalBytes: 0 })
  })

  it('does not flag a destination entry as an extra if its top-level name exists anywhere in the source, even if the specific file differs', () => {
    const plan = computePlan(
      [dir('shared'), file('shared/only-in-source.txt', 1, 1000)],
      [dir('shared'), file('shared/only-in-dest.txt', 1, 1000)],
      true
    )
    expect(plan.toDelete).toEqual([])
  })
})

describe('computeDiff', () => {
  it('classifies every status and ignores directories', () => {
    const rows = computeDiff(
      [dir('d'), file('same.txt', 5, 1000), file('l.txt', 5, 1000), file('ln.txt', 5, 10_000), file('rn.txt', 5, 1000), file('sz.txt', 6, 1000)],
      [file('same.txt', 5, 1500), file('r.txt', 5, 1000), file('ln.txt', 5, 1000), file('rn.txt', 5, 10_000), file('sz.txt', 5, 1000)]
    )
    expect(Object.fromEntries(rows.map((r) => [r.relPath, r.status]))).toEqual({
      'same.txt': 'same',
      'l.txt': 'localOnly',
      'r.txt': 'remoteOnly',
      'ln.txt': 'localNewer',
      'rn.txt': 'remoteNewer',
      'sz.txt': 'sizeDiff'
    })
    expect(rows.map((r) => r.relPath)).toEqual([...rows.map((r) => r.relPath)].sort((a, b) => a.localeCompare(b)))
  })

  it('treats equal sizes with unknown mtimes as the same', () => {
    expect(computeDiff([file('a', 1)], [file('a', 1)])[0].status).toBe('same')
  })
})

describe('runSync approval and recovery', () => {
  let localPath: string
  let options: SyncOptions
  const remoteTree = vi.fn<() => Promise<TreeItem[]>>()

  beforeEach(async () => {
    localPath = await mkdtemp(join(tmpdir(), 'ferry-sync-'))
    options = { sessionId: 'connected-session', localPath, remotePath: '/remote', direction: 'pull', deleteExtras: true }
    remoteTree.mockResolvedValue([])
    vi.spyOn(SessionManager.getInstance(), 'shell').mockReturnValue({
      readdirRecursive: remoteTree
    } as unknown as RemoteShell)
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(localPath, { recursive: true, force: true })
  })

  it('requires new approval when a zero-deletion preview becomes destructive', async () => {
    const approved = await previewSync(options)
    await writeFile(join(localPath, 'new.txt'), 'keep')
    await expect(runSync(options, approved, {
      signal: new AbortController().signal,
      reportProgress: vi.fn()
    })).rejects.toThrow(/folders changed.*0 destination item/)
    expect(await readFile(join(localPath, 'new.txt'), 'utf8')).toBe('keep')
  })

  it('requires new approval when a child arrives under a reviewed top-level extra', async () => {
    await mkdir(join(localPath, 'extra'))
    await writeFile(join(localPath, 'extra', 'reviewed.txt'), 'reviewed')
    const approved = await previewSync(options)
    await writeFile(join(localPath, 'extra', 'new.txt'), 'unreviewed')
    await expect(runSync(options, approved, {
      signal: new AbortController().signal,
      reportProgress: vi.fn()
    })).rejects.toThrow('Preview again')
    expect(await readFile(join(localPath, 'extra', 'reviewed.txt'), 'utf8')).toBe('reviewed')
    expect(await readFile(join(localPath, 'extra', 'new.txt'), 'utf8')).toBe('unreviewed')
  })

  it('previews and unlinks local directory links and broken links before queuing transfers', async () => {
    const target = join(localPath, 'outside')
    const missingTarget = join(localPath, 'missing')
    const targetFile = join(target, 'keep.txt')
    const destination = join(localPath, 'destination')
    const extra = join(destination, 'extra')
    await mkdir(extra, { recursive: true })
    await mkdir(target)
    await mkdir(missingTarget)
    await writeFile(targetFile, 'keep')
    const linkKind = process.platform === 'win32' ? 'junction' : 'dir'
    await symlink(target, join(extra, 'folder-link'), linkKind)
    await symlink(missingTarget, join(extra, 'broken-link'), linkKind)
    await rm(missingTarget, { recursive: true })
    options.localPath = destination
    remoteTree.mockResolvedValue([file('download.txt', 3)])
    const enqueue = vi.spyOn(TransferQueue.getInstance(), 'enqueue').mockReturnValue('download-job')

    const approved = await previewSync(options)
    expect([...approved.toDelete].sort()).toEqual(['extra', 'extra/broken-link', 'extra/folder-link'])
    await expect(runSync(options, approved, {
      signal: new AbortController().signal,
      reportProgress: vi.fn()
    })).resolves.toEqual({ deletedCount: 3, queuedTransferIds: ['download-job'] })
    const safeDestination = await realpath(destination)
    expect(enqueue).toHaveBeenCalledWith(
      options.sessionId,
      'download',
      join(safeDestination, 'download.txt'),
      '/remote/download.txt',
      undefined,
      safeDestination
    )
    await expect(lstat(extra)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(targetFile, 'utf8')).toBe('keep')
  })

  it('rejects a symlinked local subdirectory on pull without creating descendants or queuing transfers', async () => {
    const outside = join(localPath, 'outside')
    const destination = join(localPath, 'destination')
    await mkdir(outside)
    await mkdir(destination)
    const linkKind = process.platform === 'win32' ? 'junction' : 'dir'
    await symlink(outside, join(destination, 'sub'), linkKind)
    options.localPath = destination
    options.deleteExtras = false
    remoteTree.mockResolvedValue([dir('sub'), dir('sub/nested'), file('sub/nested/a.txt', 3)])
    const enqueue = vi.spyOn(TransferQueue.getInstance(), 'enqueue').mockReturnValue('download-job')

    const approved = await previewSync(options)
    await expect(runSync(options, approved, {
      signal: new AbortController().signal,
      reportProgress: vi.fn()
    })).rejects.toThrow(/symbolic links and reparse points/)
    expect(enqueue).not.toHaveBeenCalled()
    await expect(lstat(join(outside, 'nested'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('previews remote links as leaves and unlinks them before removing the extra directory', async () => {
    options.direction = 'push'
    await writeFile(join(localPath, 'upload.txt'), 'new')
    const shell = new RemoteShell(new Client())
    vi.mocked(SessionManager.getInstance().shell).mockReturnValue(shell)
    const entry = (filename: string, isDirectory: boolean, isSymlink: boolean): SftpEntry => ({
      filename, longname: filename, isDirectory, isSymlink, size: 0, mtimeMs: 0, permissions: '0755'
    })
    const readdir = vi.spyOn(shell, 'readdir').mockImplementation(async (directory) => {
      if (directory === '/remote') return [entry('extra', true, false)]
      if (directory === '/remote/extra') return [entry('folder-link', false, true)]
      throw new Error(`Unexpected directory read: ${directory}`)
    })
    vi.spyOn(shell, 'mkdirRecursive').mockResolvedValue(undefined)
    const unlink = vi.spyOn(shell, 'unlink').mockResolvedValue(undefined)
    const rmdir = vi.spyOn(shell, 'rmdir').mockResolvedValue(undefined)
    const enqueue = vi.spyOn(TransferQueue.getInstance(), 'enqueue').mockReturnValue('upload-job')

    const approved = await previewSync(options)
    expect(approved.toDelete).toEqual(['extra', 'extra/folder-link'])
    await expect(runSync(options, approved, {
      signal: new AbortController().signal,
      reportProgress: vi.fn()
    })).resolves.toEqual({ deletedCount: 2, queuedTransferIds: ['upload-job'] })

    expect(readdir.mock.calls).toEqual([['/remote'], ['/remote/extra'], ['/remote'], ['/remote/extra']])
    expect(unlink.mock.calls).toEqual([['/remote/extra/folder-link']])
    expect(rmdir.mock.calls).toEqual([['/remote/extra']])
    expect(unlink.mock.invocationCallOrder[0]).toBeLessThan(rmdir.mock.invocationCallOrder[0])
    expect(rmdir.mock.invocationCallOrder[0]).toBeLessThan(enqueue.mock.invocationCallOrder[0])
  })

  it('stops after cancellation and reports the number of confirmed deletions', async () => {
    await mkdir(join(localPath, 'extra'))
    await writeFile(join(localPath, 'extra', 'reviewed.txt'), 'reviewed')
    const approved = await previewSync(options)
    const controller = new AbortController()
    await expect(runSync(options, approved, {
      signal: controller.signal,
      reportProgress: () => controller.abort()
    })).rejects.toMatchObject({
      code: 'CANCELLED',
      message: expect.stringContaining(`Confirmed deletions\n${join(await realpath(localPath), 'extra', 'reviewed.txt')}`)
    })
    expect((await previewSync(options)).toDelete).toEqual(['extra'])
  })

  it('leaves a newly arrived child alone after execution starts', async () => {
    await mkdir(join(localPath, 'extra'))
    await writeFile(join(localPath, 'extra', 'reviewed.txt'), 'reviewed')
    const approved = await previewSync(options)
    const laterFile = join(localPath, 'extra', 'new.txt')
    await expect(runSync(options, approved, {
      signal: new AbortController().signal,
      reportProgress: () => writeFileSync(laterFile, 'unreviewed')
    })).rejects.toThrow(/Could not confirm deletion.*1 destination item/)
    expect(await readFile(laterFile, 'utf8')).toBe('unreviewed')
  })

  it('rejects stale approval when a new transfer becomes an overwrite after preview', async () => {
    remoteTree.mockResolvedValue([file('a.txt', 100, 100_000)])
    const approved = await previewSync(options)
    expect(approved.toTransfer[0]?.action).toBe('new')
    await writeFile(join(localPath, 'a.txt'), 'changed-on-dest')
    await expect(runSync(options, approved, {
      signal: new AbortController().signal,
      reportProgress: () => undefined
    })).rejects.toThrow(/folders changed/i)
  })
})

describe('exclude patterns and symlink policy', () => {
  it('matches filename globs, nested directory globs, and bare directory names', () => {
    const patterns = normalizeExcludePatterns(['node_modules/**', '.git/', '*.log', 'dist', './build/*.map'])
    expect(matchesExcludePattern('debug.log', patterns)).toBe(true)
    expect(matchesExcludePattern('logs/app.log', patterns)).toBe(true)
    expect(matchesExcludePattern('node_modules', patterns)).toBe(true)
    expect(matchesExcludePattern('node_modules/pkg/index.js', patterns)).toBe(true)
    expect(matchesExcludePattern('.git/HEAD', patterns)).toBe(true)
    expect(matchesExcludePattern('dist/bundle.js', patterns)).toBe(true)
    expect(matchesExcludePattern('build/app.js.map', patterns)).toBe(true)
    expect(matchesExcludePattern('src/index.ts', patterns)).toBe(false)
  })

  it('excludes matching files from transfers and protects matching destination paths from mirror deletion', () => {
    const plan = computePlan(
      [
        dir('node_modules'),
        file('node_modules/a.js', 50, 1000),
        file('debug.log', 20, 1000),
        file('src/app.ts', 30, 1000)
      ],
      [
        dir('node_modules'),
        file('node_modules/old.js', 40, 1000),
        file('server.log', 10, 1000)
      ],
      true,
      ['node_modules/**', '*.log']
    )
    expect(plan.toTransfer).toEqual([{ relPath: 'src/app.ts', size: 30, action: 'new' }])
    expect(plan.toDelete).toEqual([])
    expect(plan.excludedCount).toBe(2)
  })

  it('skips symlinks by default and follows source file/directory symlinks when symlinkPolicy is follow', async () => {
    const work = await mkdtemp(join(tmpdir(), 'ferry-sync-sym-'))
    try {
      const targetDir = join(work, 'shared-lib')
      const sourceDir = join(work, 'src')
      await mkdir(targetDir)
      await mkdir(sourceDir)
      await writeFile(join(targetDir, 'lib.ts'), 'export const x = 1')
      await writeFile(join(work, 'outside.txt'), 'hello')
      await writeFile(join(sourceDir, 'main.ts'), 'main')
      await symlink(join(work, 'outside.txt'), join(sourceDir, 'linked.txt'))
      await symlink(targetDir, join(sourceDir, 'lib'), process.platform === 'win32' ? 'junction' : 'dir')
      await symlink(join(work, 'does-not-exist'), join(sourceDir, 'broken.txt'))

      vi.spyOn(SessionManager.getInstance(), 'shell').mockReturnValue({
        readdirRecursive: vi.fn().mockResolvedValue([])
      } as unknown as RemoteShell)

      const skipped = await previewSync({
        sessionId: 's1',
        localPath: sourceDir,
        remotePath: '/remote',
        direction: 'push',
        deleteExtras: false,
        symlinkPolicy: 'skip'
      })
      expect(skipped.toTransfer.map((t) => t.relPath)).toEqual(['main.ts'])

      const followed = await previewSync({
        sessionId: 's1',
        localPath: sourceDir,
        remotePath: '/remote',
        direction: 'push',
        deleteExtras: false,
        symlinkPolicy: 'follow'
      })
      expect(followed.toTransfer.map((t) => t.relPath).sort()).toEqual(['lib/lib.ts', 'linked.txt', 'main.ts'])
    } finally {
      vi.restoreAllMocks()
      await rm(work, { recursive: true, force: true })
    }
  })

  it('collapses repeated globstars in exclude patterns to avoid regex backtracking', () => {
    expect(normalizeExcludePatterns(['a/**/**/**/**/**/b.ts', '****/dist'])).toEqual(['a/**/b.ts', '**/dist'])
    expect(matchesExcludePattern('a/x/y/b.ts', normalizeExcludePatterns(['a/**/**/**/b.ts']))).toBe(true)
  })
})
