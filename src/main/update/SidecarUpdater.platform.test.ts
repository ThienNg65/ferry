import { createHash, generateKeyPairSync, sign } from 'crypto'
import { EventEmitter } from 'events'
import { spawnSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import * as os from 'os'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setHost } from '../host/host'
import { testHost } from '../host/testHost.setup'
import { isFerryInstallerName, resolveUpdateManifestFile, SidecarUpdater } from './SidecarUpdater'

function makeSpawnMock() {
  const unrefMock = vi.fn()
  const spawnMock = vi.fn((_command: string, _args?: readonly string[], _options?: unknown) => {
    const child = new EventEmitter() as EventEmitter & { unref: ReturnType<typeof vi.fn> }
    child.unref = unrefMock
    queueMicrotask(() => child.emit('spawn'))
    return child
  })
  return { spawnMock, unrefMock }
}

describe('SidecarUpdater cross-platform direct updates', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'ferry-updater-platform-'))
    setHost({ ...testHost, isPackaged: true, appVersion: '1.12.0' })
  })

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('resolves manifest filenames and validates installer names per OS and arch', () => {
    expect(resolveUpdateManifestFile('win32', 'x64')).toBe('latest.yml')
    expect(resolveUpdateManifestFile('linux', 'x64')).toBe('latest-linux-x64.yml')
    expect(resolveUpdateManifestFile('linux', 'arm64')).toBe('latest-linux-arm64.yml')
    expect(resolveUpdateManifestFile('darwin', 'arm64')).toBe('latest-mac-arm64.yml')
    expect(resolveUpdateManifestFile('darwin', 'x64')).toBe('latest-mac-x86_64.yml')

    expect(isFerryInstallerName('Ferry-1.13.0-linux-x64.tar.gz', 'linux', 'x64')).toBe(true)
    expect(isFerryInstallerName('Ferry-Setup-1.13.0.exe', 'linux', 'x64')).toBe(false)
    expect(isFerryInstallerName('Ferry-1.13.0-arm64.dmg', 'darwin', 'arm64')).toBe(true)
    expect(isFerryInstallerName('Ferry-1.13.0-x86_64.dmg', 'darwin', 'arm64')).toBe(false)
    expect(isFerryInstallerName('Ferry-1.13.0-x86_64.dmg', 'darwin', 'x64')).toBe(true)
    expect(isFerryInstallerName('Ferry-1.13.0-arm64.dmg', 'win32', 'x64')).toBe(false)
  })

  it('fetches signed macOS DMG manifest and launches open on quitAndInstall', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const payload = Buffer.from('DMG-direct-arm64-binary')
    const sha512 = createHash('sha512').update(payload).digest('base64')
    const manifestBytes = Buffer.from(`version: 1.13.0\npath: Ferry-1.13.0-arm64.dmg\nsha512: ${sha512}\nsize: ${payload.length}\n`)
    const sig = sign(null, manifestBytes, privateKey).toString('base64url')

    const requested: string[] = []
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      requested.push(url)
      if (url.endsWith('/latest-mac-arm64.yml')) return new Response(new Uint8Array(manifestBytes), { status: 200 })
      if (url.endsWith('/latest-mac-arm64.yml.sig')) return new Response(sig, { status: 200 })
      if (url.endsWith('/Ferry-1.13.0-arm64.dmg')) return new Response(new Uint8Array(payload), { status: 200 })
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch

    const { spawnMock, unrefMock } = makeSpawnMock()
    const updater = new SidecarUpdater({
      feedUrl: 'https://example.invalid/releases',
      downloadDir: tmpDir,
      platform: 'darwin',
      arch: 'arm64',
      updatePublicKey: publicPem,
      fetchImpl: fetchMock,
      spawnImpl: spawnMock as unknown as typeof import('child_process').spawn,
      exitImpl: vi.fn(),
      exitDelayMs: 0
    })

    const res = await updater.checkForUpdates()
    const dmgPath = await res.downloadPromise
    expect(requested).toContain('https://example.invalid/releases/latest-mac-arm64.yml')
    expect(requested).toContain('https://example.invalid/releases/latest-mac-arm64.yml.sig')
    expect(dmgPath).toBe(path.join(tmpDir, 'Ferry-1.13.0-arm64.dmg'))

    await updater.quitAndInstall()
    expect(spawnMock).toHaveBeenCalledWith('open', [dmgPath], { detached: true, stdio: 'ignore' })
    expect(unrefMock).toHaveBeenCalledOnce()
  })

  it('rejects cross-OS installer artifact in Linux manifest', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const payload = Buffer.from('MZ-wrong-os')
    const sha512 = createHash('sha512').update(payload).digest('base64')
    const manifestBytes = Buffer.from(`version: 1.13.0\npath: Ferry-Setup-1.13.0.exe\nsha512: ${sha512}\n`)
    const sig = sign(null, manifestBytes, privateKey).toString('base64url')
    const fetchMock = vi.fn(async (input: string | URL | Request) =>
      String(input).endsWith('.sig')
        ? new Response(sig, { status: 200 })
        : new Response(new Uint8Array(manifestBytes), { status: 200 })
    ) as unknown as typeof fetch

    const updater = new SidecarUpdater({
      feedUrl: 'https://example.invalid/releases',
      downloadDir: tmpDir,
      platform: 'linux',
      arch: 'x64',
      updatePublicKey: publicPem,
      fetchImpl: fetchMock
    })

    await expect(updater.checkForUpdates()).rejects.toThrow(/Refusing unexpected installer/)
  })

  it('stages writable Linux portable tar.gz swap and falls back to xdg-open when non-portable', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const payload = Buffer.from('TARGZ-linux-portable')
    const sha512 = createHash('sha512').update(payload).digest('base64')
    const manifestBytes = Buffer.from(`version: 1.13.0\npath: Ferry-1.13.0-linux-x64.tar.gz\nsha512: ${sha512}\n`)
    const sig = sign(null, manifestBytes, privateKey).toString('base64url')
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/latest-linux-x64.yml')) return new Response(new Uint8Array(manifestBytes), { status: 200 })
      if (url.endsWith('/latest-linux-x64.yml.sig')) return new Response(sig, { status: 200 })
      if (url.endsWith('/Ferry-1.13.0-linux-x64.tar.gz')) return new Response(new Uint8Array(payload), { status: 200 })
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch

    const portableRoot = path.join(tmpDir, 'ferry-1.12.0-linux-x64')
    const execPath = path.join(portableRoot, 'lib', 'ferry', 'bin', 'node')
    mkdirSync(path.dirname(execPath), { recursive: true })
    writeFileSync(path.join(portableRoot, 'ferry'), '#!/bin/sh\n')
    writeFileSync(execPath, '')

    const { spawnMock } = makeSpawnMock()
    const execFileSyncMock = vi.fn((_cmd: string, args: readonly string[]) => {
      const stageDir = args[args.indexOf('-C') + 1]
      mkdirSync(path.join(stageDir, 'lib', 'ferry', 'bin'), { recursive: true })
      writeFileSync(path.join(stageDir, 'ferry'), '#!/bin/sh\n')
      writeFileSync(path.join(stageDir, 'lib', 'ferry', 'bin', 'node'), '')
      return Buffer.alloc(0)
    })

    const portableUpdater = new SidecarUpdater({
      feedUrl: 'https://example.invalid/releases',
      downloadDir: tmpDir,
      platform: 'linux',
      arch: 'x64',
      execPath,
      updatePublicKey: publicPem,
      fetchImpl: fetchMock,
      execFileSyncImpl: execFileSyncMock as unknown as typeof import('child_process').execFileSync,
      spawnImpl: spawnMock as unknown as typeof import('child_process').spawn,
      exitImpl: vi.fn(),
      exitDelayMs: 0
    })

    const res = await portableUpdater.checkForUpdates()
    await res.downloadPromise
    await portableUpdater.quitAndInstall()

    expect(execFileSyncMock).toHaveBeenCalledOnce()
    expect(spawnMock).toHaveBeenCalledWith(
      '/bin/sh',
      expect.arrayContaining(['-c', expect.any(String), 'ferry-updater', String(process.pid), portableRoot]),
      { detached: true, stdio: 'ignore' }
    )

    const fallbackSpawn = makeSpawnMock()
    const fallbackUpdater = new SidecarUpdater({
      feedUrl: 'https://example.invalid/releases',
      downloadDir: tmpDir,
      platform: 'linux',
      arch: 'x64',
      execPath: '/opt/ferry/node',
      updatePublicKey: publicPem,
      fetchImpl: fetchMock,
      spawnImpl: fallbackSpawn.spawnMock as unknown as typeof import('child_process').spawn,
      exitImpl: vi.fn(),
      exitDelayMs: 0
    })
    const res2 = await fallbackUpdater.checkForUpdates()
    const tarPath = await res2.downloadPromise
    await fallbackUpdater.quitAndInstall()
    expect(existsSync(tarPath!)).toBe(true)
    expect(fallbackSpawn.spawnMock).toHaveBeenCalledWith('xdg-open', [tmpDir], { detached: true, stdio: 'ignore' })
  })

  it('bounds Linux swapScript wait loop and cleans up stagingDir on failure', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const payload = Buffer.from('TARGZ-linux-portable')
    const sha512 = createHash('sha512').update(payload).digest('base64')
    const manifestBytes = Buffer.from(`version: 1.13.0\npath: Ferry-1.13.0-linux-x64.tar.gz\nsha512: ${sha512}\n`)
    const sig = sign(null, manifestBytes, privateKey).toString('base64url')
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/latest-linux-x64.yml')) return new Response(new Uint8Array(manifestBytes), { status: 200 })
      if (url.endsWith('/latest-linux-x64.yml.sig')) return new Response(sig, { status: 200 })
      if (url.endsWith('/Ferry-1.13.0-linux-x64.tar.gz')) return new Response(new Uint8Array(payload), { status: 200 })
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch

    const portableRoot = path.join(tmpDir, 'ferry-1.12.0-linux-x64')
    const execPath = path.join(portableRoot, 'lib', 'ferry', 'bin', 'node')
    mkdirSync(path.dirname(execPath), { recursive: true })
    writeFileSync(path.join(portableRoot, 'ferry'), '#!/bin/sh\n')
    writeFileSync(execPath, '')

    const { spawnMock } = makeSpawnMock()
    const execFileSyncMock = vi.fn((_cmd: string, args: readonly string[]) => {
      const stageDir = args[args.indexOf('-C') + 1]
      mkdirSync(path.join(stageDir, 'lib', 'ferry', 'bin'), { recursive: true })
      writeFileSync(path.join(stageDir, 'ferry'), '#!/bin/sh\n')
      writeFileSync(path.join(stageDir, 'lib', 'ferry', 'bin', 'node'), '')
      return Buffer.alloc(0)
    })

    const updater = new SidecarUpdater({
      feedUrl: 'https://example.invalid/releases',
      downloadDir: tmpDir,
      platform: 'linux',
      arch: 'x64',
      execPath,
      updatePublicKey: publicPem,
      fetchImpl: fetchMock,
      execFileSyncImpl: execFileSyncMock as unknown as typeof import('child_process').execFileSync,
      spawnImpl: spawnMock as unknown as typeof import('child_process').spawn,
      exitImpl: vi.fn(),
      exitDelayMs: 0
    })

    const res = await updater.checkForUpdates()
    await res.downloadPromise
    await updater.quitAndInstall()

    const shArgs = spawnMock.mock.calls[0]?.[1] ?? []
    const script = shArgs[1]
    const stagingDir = shArgs[5]
    const backupDir = shArgs[6]

    expect(script).toContain("trap 'rm -rf \"$3\"' EXIT")
    expect(script).toContain('-ge 300')
    expect(script).toContain('exit 1')

    if (process.platform !== 'win32') {
      const missingRoot = path.join(tmpDir, 'missing-portable-root')
      const result = spawnSync('/bin/sh', ['-c', script, 'ferry-updater', '2147483647', missingRoot, stagingDir, backupDir])
      expect(result.status).not.toBe(0)
      expect(existsSync(stagingDir)).toBe(false)
    }
  })
})
