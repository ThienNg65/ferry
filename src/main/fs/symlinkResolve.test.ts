import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it, vi } from 'vitest'
import type { RemoteShell } from '../ssh/RemoteShell'
import {
  normalizeNativeSymlinkTarget,
  normalizePosixSymlinkTarget,
  resolveLocalSymlinkTarget,
  resolveRemoteSymlinkTarget
} from './symlinkResolve'

describe('normalizePosixSymlinkTarget', () => {
  it('resolves relative targets against the symlink parent directory', () => {
    expect(normalizePosixSymlinkTarget('/etc/nginx/sites-enabled/app', '../sites-available/app')).toBe(
      '/etc/nginx/sites-available/app'
    )
    expect(normalizePosixSymlinkTarget('/var/www/current/', './releases/v2/')).toBe('/var/www/releases/v2')
  })

  it('normalizes absolute targets and preserves root', () => {
    expect(normalizePosixSymlinkTarget('/tmp/link', '/opt/app/../shared/')).toBe('/opt/shared')
    expect(normalizePosixSymlinkTarget('/tmp/root-link', '/')).toBe('/')
  })

  it('rejects empty or null-byte paths', () => {
    expect(() => normalizePosixSymlinkTarget('', '/tmp/a')).toThrow(/Invalid symlink/)
    expect(() => normalizePosixSymlinkTarget('/tmp/a', '')).toThrow(/Invalid symlink/)
    expect(() => normalizePosixSymlinkTarget('/tmp/a', '/tmp/b\0c')).toThrow(/Invalid symlink/)
  })
})

describe('normalizeNativeSymlinkTarget', () => {
  it('resolves relative targets against the local parent directory', () => {
    const resolved = normalizeNativeSymlinkTarget('/tmp/dir/link', '../other/file.txt')
    expect(resolved.replace(/\\/g, '/')).toMatch(/\/tmp\/other\/file\.txt$/)
  })
})

describe('resolveRemoteSymlinkTarget', () => {
  it('resolves directory symlinks, file symlinks, and dangling links', async () => {
    const shell = {
      readlink: vi.fn(async (p: string) => {
        if (p === '/var/www/current') return 'releases/2026'
        if (p === '/etc/app/conf') return '../shared/app.conf'
        return '/missing/target'
      }),
      stat: vi.fn(async (p: string) => {
        if (p === '/var/www/current') return { isDirectory: () => true }
        if (p === '/etc/app/conf') return { isDirectory: () => false }
        throw new Error('ENOENT')
      }),
      realpath: vi.fn(async (p: string) => {
        if (p === '/var/www/current') return '/var/www/releases/2026/'
        if (p === '/etc/app/conf') return '/etc/shared/app.conf'
        throw new Error('ENOENT')
      })
    } as unknown as RemoteShell

    await expect(resolveRemoteSymlinkTarget(shell, '/var/www/current')).resolves.toEqual({
      targetPath: '/var/www/releases/2026',
      parentPath: '/var/www/releases',
      isDir: true,
      broken: false
    })

    await expect(resolveRemoteSymlinkTarget(shell, '/etc/app/conf')).resolves.toEqual({
      targetPath: '/etc/shared/app.conf',
      parentPath: '/etc/shared',
      isDir: false,
      broken: false
    })

    await expect(resolveRemoteSymlinkTarget(shell, '/tmp/dangling')).resolves.toEqual({
      targetPath: '/missing/target',
      parentPath: '/missing',
      isDir: false,
      broken: true
    })
  })
})

describe('resolveLocalSymlinkTarget', () => {
  it('resolves local directory, file, and broken symlinks', async () => {
    const work = await mkdtemp(join(tmpdir(), 'ferry-symlink-resolve-'))
    try {
      const targetDir = join(work, 'target-dir')
      const targetFile = join(work, 'target-file.txt')
      const dirLink = join(work, 'dir-link')
      const fileLink = join(work, 'file-link')
      const brokenLink = join(work, 'broken-link')
      await mkdir(targetDir)
      await writeFile(targetFile, 'hello')
      await symlink(targetDir, dirLink, process.platform === 'win32' ? 'junction' : 'dir')
      await symlink(targetFile, fileLink)
      await symlink(join(work, 'does-not-exist'), brokenLink)

      const dirInfo = await resolveLocalSymlinkTarget(dirLink)
      expect(dirInfo.isDir).toBe(true)
      expect(dirInfo.broken).toBe(false)
      expect(dirInfo.targetPath).toBe(await realpath(targetDir))

      const fileInfo = await resolveLocalSymlinkTarget(fileLink)
      expect(fileInfo.isDir).toBe(false)
      expect(fileInfo.broken).toBe(false)
      expect(fileInfo.targetPath).toBe(await realpath(targetFile))
      expect(fileInfo.parentPath).toBe(await realpath(work))

      const brokenInfo = await resolveLocalSymlinkTarget(brokenLink)
      expect(brokenInfo.broken).toBe(true)
      expect(brokenInfo.isDir).toBe(false)
    } finally {
      await rm(work, { recursive: true, force: true })
    }
  })
})
