import { lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import * as os from 'os'
import * as path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearMasterKeyCache, unwrapOrCreateMasterKey } from './masterKey'

describe('masterKey cross-platform secret store', () => {
  const tempDirs: string[] = []
  afterEach(() => {
    clearMasterKeyCache()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('uses macOS security -i stdin piping without -U so secrets never appear in argv and existing items are never overwritten', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ferry-mk-mac-'))
    tempDirs.push(dir)
    const calls: Array<{ file: string; args: readonly string[]; input?: unknown }> = []
    const execMock = vi.fn((file: string, args: readonly string[], opts?: { input?: unknown }) => {
      calls.push({ file, args, input: opts?.input })
      if (args[0] === 'find-generic-password') {
        const err = new Error('errSecItemNotFound') as Error & { status: number }
        err.status = 44
        throw err
      }
      return ''
    })

    const key = unwrapOrCreateMasterKey(dir, {
      platform: 'darwin',
      execFileSyncImpl: execMock as unknown as typeof import('child_process').execFileSync
    })

    expect(key.length).toBe(32)
    expect(calls[1].file).toBe('/usr/bin/security')
    expect(calls[1].args).toEqual(['-i'])
    expect(String(calls[1].input)).toContain('add-generic-password')
    expect(String(calls[1].input)).not.toContain(' -U')
    expect(String(calls[1].input)).toContain(key.toString('base64'))
    // Confirm secret was NOT passed in argv
    expect(calls[1].args.join(' ')).not.toContain(key.toString('base64'))
  })

  it('fails closed on macOS Keychain when lookup fails with non-44 error (e.g. locked keychain)', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ferry-mk-mac-locked-'))
    tempDirs.push(dir)
    const execMock = vi.fn(() => {
      const err = new Error('User interaction is not allowed') as Error & { status: number }
      err.status = 36
      throw err
    })

    expect(() =>
      unwrapOrCreateMasterKey(dir, {
        platform: 'darwin',
        execFileSyncImpl: execMock as unknown as typeof import('child_process').execFileSync
      })
    ).toThrow(/macOS Keychain lookup failed/)
    expect(execMock).toHaveBeenCalledTimes(1)
  })

  it('re-reads macOS Keychain key on errSecDuplicateItem (exit 45 or -25299) creation race', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ferry-mk-mac-race-'))
    tempDirs.push(dir)
    const winningKey = Buffer.alloc(32, 0x42).toString('base64')
    let lookups = 0
    const execMock = vi.fn((_file: string, args: readonly string[]) => {
      if (args[0] === 'find-generic-password') {
        lookups += 1
        if (lookups === 1) {
          const err = new Error('not found') as Error & { status: number }
          err.status = 44
          throw err
        }
        return `${winningKey}\n`
      }
      const dupErr = new Error('duplicate item') as Error & { status: number }
      dupErr.status = 45
      throw dupErr
    })

    const key = unwrapOrCreateMasterKey(dir, {
      platform: 'darwin',
      execFileSyncImpl: execMock as unknown as typeof import('child_process').execFileSync
    })
    expect(key.equals(Buffer.alloc(32, 0x42))).toBe(true)
    expect(lookups).toBe(2)

    // Also match -25299 stderr from `security -i` via spawnSync
    const dir2 = mkdtempSync(path.join(os.tmpdir(), 'ferry-mk-mac-race2-'))
    tempDirs.push(dir2)
    let lookups2 = 0
    const execMock2 = vi.fn((_file: string, args: readonly string[]) => {
      if (args[0] === 'find-generic-password') {
        lookups2 += 1
        if (lookups2 === 1) {
          const err = new Error('not found') as Error & { status: number }
          err.status = 44
          throw err
        }
        return `${winningKey}\n`
      }
      return ''
    })
    const spawnMock2 = vi.fn(() => ({
      status: 0,
      stdout: '',
      stderr: 'security: SecKeychainItemCreateFromContent (<default>): The specified item already exists in the keychain. (-25299)'
    }))
    clearMasterKeyCache()
    const key2 = unwrapOrCreateMasterKey(dir2, {
      platform: 'darwin',
      execFileSyncImpl: execMock2 as unknown as typeof import('child_process').execFileSync,
      spawnSyncImpl: spawnMock2 as unknown as typeof import('child_process').spawnSync
    })
    expect(key2.equals(Buffer.alloc(32, 0x42))).toBe(true)
    expect(lookups2).toBe(2)
  })

  it('fails closed on Linux when secret-tool is unavailable or keyring is locked/errored even with FERRY_ALLOW_INSECURE_KEYFILE=1', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ferry-mk-linux-'))
    tempDirs.push(dir)
    const enoentMock = vi.fn(() => {
      const err = new Error('spawn ENOENT') as NodeJS.ErrnoException
      err.code = 'ENOENT'
      throw err
    })

    expect(() =>
      unwrapOrCreateMasterKey(dir, {
        platform: 'linux',
        execFileSyncImpl: enoentMock as unknown as typeof import('child_process').execFileSync,
        env: {}
      })
    ).toThrow(/Linux Secret Service \(libsecret\) is unavailable/)

    const stderrMock = vi.fn(() => {
      const err = new Error('dbus failed') as Error & { status: number; stderr: string }
      err.status = 1
      err.stderr = 'Cannot autolaunch D-Bus without X11 $DISPLAY'
      throw err
    })

    expect(() =>
      unwrapOrCreateMasterKey(dir, {
        platform: 'linux',
        execFileSyncImpl: stderrMock as unknown as typeof import('child_process').execFileSync,
        env: {}
      })
    ).toThrow(/Cannot autolaunch D-Bus/)
    // Never invokes `secret-tool store` when lookup failed with D-Bus stderr
    expect(stderrMock).toHaveBeenCalledTimes(1)

    // Locked/errored keyring must fail closed EVEN WHEN FERRY_ALLOW_INSECURE_KEYFILE=1 is set
    const lockedMock = vi.fn(() => {
      const err = new Error('unlock failed') as Error & { status: number; stderr: string }
      err.status = 2
      err.stderr = 'Failed to unlock the keyring'
      throw err
    })
    expect(() =>
      unwrapOrCreateMasterKey(dir, {
        platform: 'linux',
        execFileSyncImpl: lockedMock as unknown as typeof import('child_process').execFileSync,
        env: { FERRY_ALLOW_INSECURE_KEYFILE: '1' }
      })
    ).toThrow(/refusing to downgrade to fallback keyfile/i)
    expect(lockedMock).toHaveBeenCalledTimes(1)
  })

  it('allows explicit FERRY_ALLOW_INSECURE_KEYFILE=1 override on headless Linux CI and rejects symlinks', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ferry-mk-linux-ci-'))
    tempDirs.push(dir)
    const execMock = vi.fn(() => {
      const err = new Error('spawn ENOENT') as NodeJS.ErrnoException
      err.code = 'ENOENT'
      throw err
    })

    const key1 = unwrapOrCreateMasterKey(dir, {
      platform: 'linux',
      execFileSyncImpl: execMock as unknown as typeof import('child_process').execFileSync,
      env: { FERRY_ALLOW_INSECURE_KEYFILE: '1' }
    })
    const keyFile = path.join(dir, '.ferry-master-key')
    expect(lstatSync(keyFile).isFile()).toBe(true)
    expect(readFileSync(keyFile, 'utf8')).toBe(key1.toString('base64'))

    clearMasterKeyCache()
    const key2 = unwrapOrCreateMasterKey(dir, {
      platform: 'linux',
      execFileSyncImpl: execMock as unknown as typeof import('child_process').execFileSync,
      env: { FERRY_ALLOW_INSECURE_KEYFILE: '1' }
    })
    expect(key1.length).toBe(32)
    expect(key1.equals(key2)).toBe(true)

    // Symlink fallback keyfile must be rejected
    const symDir = mkdtempSync(path.join(os.tmpdir(), 'ferry-mk-linux-sym-'))
    tempDirs.push(symDir)
    const targetFile = path.join(symDir, 'real-key')
    writeFileSync(targetFile, Buffer.alloc(32, 0x11).toString('base64'), 'utf8')
    try {
      symlinkSync(targetFile, path.join(symDir, '.ferry-master-key'))
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) {
        return
      }
      throw err
    }
    clearMasterKeyCache()
    expect(() =>
      unwrapOrCreateMasterKey(symDir, {
        platform: 'linux',
        execFileSyncImpl: execMock as unknown as typeof import('child_process').execFileSync,
        env: { FERRY_ALLOW_INSECURE_KEYFILE: '1' }
      })
    ).toThrow(/symlinks are rejected/i)
  })
})
