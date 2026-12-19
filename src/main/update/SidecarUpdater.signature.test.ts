import { createHash, generateKeyPairSync, sign } from 'crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setHost } from '../host/host'
import { testHost } from '../host/testHost.setup'
import { logSecurityEvent } from '../host/securityLog'
import { SidecarUpdater } from './SidecarUpdater'

vi.mock('../host/securityLog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../host/securityLog')>()),
  logSecurityEvent: vi.fn()
}))

const trusted = generateKeyPairSync('ed25519')
const attacker = generateKeyPairSync('ed25519')
const trustedPem = trusted.publicKey.export({ type: 'spki', format: 'pem' }).toString()

const payload = Buffer.from('MZ-signed-manifest-installer')
const sha512 = createHash('sha512').update(payload).digest('base64')
const manifest = Buffer.from(`version: 0.24.0\npath: Ferry-Setup-0.24.0.exe\nsha512: ${sha512}\n`)

function signature(bytes: Buffer, key = trusted.privateKey): string {
  return sign(null, bytes, key).toString('base64url')
}

interface FeedOptions {
  manifestBytes?: Buffer
  sigResponse?: () => Response
}

function makeFeed({ manifestBytes = manifest, sigResponse }: FeedOptions = {}) {
  const requested: string[] = []
  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const url = String(input)
    requested.push(url)
    if (url.endsWith('latest.yml.sig')) {
      return sigResponse ? sigResponse() : new Response(signature(manifest), { status: 200 })
    }
    if (url.endsWith('latest.yml')) {
      return new Response(new Uint8Array(manifestBytes), { status: 200 })
    }
    return new Response(new Uint8Array(payload), { status: 200 })
  }) as unknown as typeof fetch
  return { fetchImpl, requested }
}

describe('SidecarUpdater manifest signature', () => {
  beforeEach(() => {
    vi.mocked(logSecurityEvent).mockClear()
    setHost({ ...testHost, isPackaged: true, appVersion: '0.22.0' })
  })
  afterEach(() => vi.restoreAllMocks())

  function updaterFor(feed: ReturnType<typeof makeFeed>, updatePublicKey: string | undefined = trustedPem) {
    const updater = new SidecarUpdater({
      feedUrl: 'https://example.invalid/releases',
      platform: 'win32',
      fetchImpl: feed.fetchImpl,
      updatePublicKey
    })
    updater.autoDownload = false
    return updater
  }

  it('accepts a manifest whose signature verifies against the embedded key', async () => {
    const feed = makeFeed()
    const updater = updaterFor(feed)
    const available: unknown[] = []
    updater.on('update-available', (info) => available.push(info))

    const result = await updater.checkForUpdates()

    expect(result.updateInfo.version).toBe('0.24.0')
    expect(available).toEqual([{ version: '0.24.0' }])
    expect(feed.requested).toContain('https://example.invalid/releases/latest.yml.sig')
  })

  it('rejects a manifest that was altered after signing and never reaches the installer', async () => {
    const tampered = Buffer.from(manifest.toString().replace('0.24.0', '9.9.9'))
    const feed = makeFeed({ manifestBytes: tampered })
    const updater = updaterFor(feed)
    updater.autoDownload = true
    const available: unknown[] = []
    updater.on('update-available', (info) => available.push(info))

    await expect(updater.checkForUpdates()).rejects.toThrow(/signature/i)

    expect(available).toEqual([])
    expect(feed.requested.some((u) => u.endsWith('.exe'))).toBe(false)
    expect(logSecurityEvent).toHaveBeenCalledWith('updater.manifest_signature_invalid', expect.any(Object))
  })

  it('rejects a manifest signed by a different key', async () => {
    const feed = makeFeed({ sigResponse: () => new Response(signature(manifest, attacker.privateKey), { status: 200 }) })
    await expect(updaterFor(feed).checkForUpdates()).rejects.toThrow(/signature/i)
    expect(logSecurityEvent).toHaveBeenCalledWith('updater.manifest_signature_invalid', expect.any(Object))
  })

  it('fails closed when the signature file is missing', async () => {
    const feed = makeFeed({ sigResponse: () => new Response('not found', { status: 404 }) })
    await expect(updaterFor(feed).checkForUpdates()).rejects.toThrow(/signature/i)
    expect(logSecurityEvent).toHaveBeenCalledWith('updater.manifest_signature_invalid', expect.any(Object))
  })

  it.each([
    ['empty', ''],
    ['not base64url', '!!!!'],
    ['too short', 'AAAA']
  ])('rejects a malformed signature (%s)', async (_label, body) => {
    const feed = makeFeed({ sigResponse: () => new Response(body, { status: 200 }) })
    await expect(updaterFor(feed).checkForUpdates()).rejects.toThrow(/signature/i)
  })

  it('rejects an oversized signature file', async () => {
    const feed = makeFeed({ sigResponse: () => new Response('A'.repeat(4096), { status: 200 }) })
    await expect(updaterFor(feed).checkForUpdates()).rejects.toThrow(/signature/i)
  })

  it.each(['', '   '])('rejects a packaged build without an update public key (%j)', async (key) => {
    const feed = makeFeed()

    await expect(updaterFor(feed, key).checkForUpdates()).rejects.toThrow(/packaged builds require an Ed25519 update manifest public key/i)

    expect(feed.requested).toEqual([])
    expect(logSecurityEvent).toHaveBeenCalledWith('updater.manifest_signature_key_missing', { packaged: true })
  })

  it('rejects a packaged build when the update public key is undefined', async () => {
    const feed = makeFeed()
    const updater = new SidecarUpdater({
      feedUrl: 'https://example.invalid/releases',
      platform: 'win32',
      fetchImpl: feed.fetchImpl,
      updatePublicKey: undefined
    })
    updater.autoDownload = false

    await expect(updater.checkForUpdates()).rejects.toThrow(/packaged builds require an Ed25519 update manifest public key/i)

    expect(feed.requested).toEqual([])
    expect(logSecurityEvent).toHaveBeenCalledWith('updater.manifest_signature_key_missing', { packaged: true })
  })

  it('skips verification without a key in an unpackaged development build', async () => {
    setHost({ ...testHost, isPackaged: false, appVersion: '0.22.0' })
    const feed = makeFeed()
    const result = await updaterFor(feed, '').checkForUpdates()

    expect(result.updateInfo.version).toBe('0.24.0')
    expect(feed.requested.some((url) => url.endsWith('.sig'))).toBe(false)
  })
})
