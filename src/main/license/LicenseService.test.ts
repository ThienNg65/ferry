import { generateKeyPairSync, sign } from 'crypto'
import { mkdtempSync, writeFileSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setHost } from '../host/host'
import { testHost } from '../host/testHost.setup'
import { EVENT_CHANNELS } from '../../shared/contract'
import type { LicenseTokenPayload } from '../../shared/license'

const MACHINE = 'a'.repeat(64)
vi.mock('./machineId', () => ({ getMachineHash: () => 'a'.repeat(64) }))

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
process.env.FERRY_TEST_LICENSE_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'pem' }).toString()

const { LicenseService } = await import('./LicenseService')

function mint(payload: Partial<LicenseTokenPayload>, key = privateKey): string {
  const full: LicenseTokenPayload = {
    v: 1,
    type: 'pro',
    tier: 'personal',
    machineHash: MACHINE,
    issuedAt: new Date().toISOString(),
    updatesUntil: '2027-12-03',
    licenseId: 'lic1234567890',
    activationId: 'act-1',
    ...payload
  } as LicenseTokenPayload
  const b64 = Buffer.from(JSON.stringify(full)).toString('base64url')
  return `ferry1.${b64}.${sign(null, Buffer.from(b64, 'ascii'), key).toString('base64url')}`
}

const trialToken = (expiresAt: string) => mint({ type: 'trial', tier: 'trial', expiresAt, updatesUntil: undefined })

let dir: string
let broadcast: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ferry-license-'))
  broadcast = vi.spyOn(testHost, 'broadcast')
  // Indirect through testHost so the spy sees every broadcast.
  setHost({ ...testHost, dataDir: dir, broadcast: (c, p) => testHost.broadcast(c, p) })
  LicenseService.resetForTests()
})

afterEach(() => {
  LicenseService.resetForTests()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  setHost(testHost)
})

const svc = () => LicenseService.getInstance()
const writeFile = (data: Record<string, unknown>) =>
  writeFileSync(join(dir, 'license.json'), JSON.stringify({ schemaVersion: 1, trialUsed: false, lastSeenAtMs: 0, ...data }))

describe('LicenseService offline evaluation', () => {
  it('is Free by default', () => {
    expect(svc().getStatus()).toMatchObject({ tier: 'free', isPro: false, source: 'none', trialUsed: false, machineHash: MACHINE })
  })

  it('unlocks Pro for a signed personal and commercial token', () => {
    expect(svc().importOfflineToken(mint({ tier: 'personal' }))).toMatchObject({ tier: 'personal', isPro: true, source: 'license', updatesUntil: '2027-12-03' })
    expect(svc().importOfflineToken(mint({ tier: 'commercial' }))).toMatchObject({ tier: 'commercial', isPro: true })
  })

  it('accepts a signed trial and reports days left', () => {
    const status = svc().importOfflineToken(trialToken(new Date(Date.now() + 5 * 86_400_000).toISOString()))
    expect(status).toMatchObject({ tier: 'trial', isPro: true, trialActive: true, trialDaysLeft: 5, trialUsed: true })
  })

  it('falls back to Free for an expired trial and remembers trialUsed', () => {
    writeFile({ signedToken: trialToken(new Date(Date.now() - 1000).toISOString()) })
    expect(svc().getStatus()).toMatchObject({ tier: 'free', isPro: false, trialUsed: true })
  })

  it('treats a rolled-back clock as expired via the monotonic lastSeenAtMs floor', () => {
    writeFile({
      signedToken: trialToken(new Date(Date.now() + 86_400_000).toISOString()),
      lastSeenAtMs: Date.now() + 10 * 86_400_000
    })
    expect(svc().getStatus().isPro).toBe(false)
  })

  it('rejects a tampered signature and an unknown signer', () => {
    const good = mint({})
    const tampered = good.slice(0, -2) + (good.endsWith('AA') ? 'BB' : 'AA')
    writeFile({ signedToken: tampered })
    expect(svc().getStatus().isPro).toBe(false)
    expect(() => svc().importOfflineToken(tampered)).toThrow(/not valid/)
    const other = generateKeyPairSync('ed25519').privateKey
    expect(() => svc().importOfflineToken(mint({}, other))).toThrow(/not valid/)
  })

  it('rejects a token minted for a different machine', () => {
    const token = mint({ machineHash: 'b'.repeat(64) })
    writeFile({ signedToken: token })
    expect(svc().getStatus().isPro).toBe(false)
    expect(() => svc().importOfflineToken(token)).toThrow(/different device/)
  })

  it('quarantines a corrupt license.json and starts Free', () => {
    writeFileSync(join(dir, 'license.json'), '{ not json')
    expect(svc().getStatus().tier).toBe('free')
  })

  it('requirePro throws PRO_REQUIRED with the feature id on Free and passes on Pro', () => {
    expect(() => svc().requirePro('log_tail')).toThrowError(expect.objectContaining({ code: 'PRO_REQUIRED', proFeature: 'log_tail' }))
    svc().importOfflineToken(mint({}))
    expect(() => svc().requirePro('log_tail')).not.toThrow()
  })

  it('rejects malformed offline tokens before touching state', () => {
    expect(() => svc().importOfflineToken('garbage')).toThrowError(expect.objectContaining({ code: 'VALIDATION' }))
  })
})

describe('LicenseService live trial expiry', () => {
  it('broadcasts license:status-change when a trial ends while the app is open', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-04T00:00:00Z'))
    svc().importOfflineToken(trialToken('2026-12-06T00:00:00Z'))
    broadcast.mockClear()
    vi.advanceTimersByTime(3 * 86_400_000)
    const calls = broadcast.mock.calls.filter(([c]: unknown[]) => c === EVENT_CHANNELS.licenseStatusChanged)
    expect(calls).toHaveLength(1)
    expect(calls[0][1]).toMatchObject({ tier: 'free', isPro: false, trialUsed: true })
  })

  it('clears the timer when a Pro token replaces the trial', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-04T00:00:00Z'))
    svc().importOfflineToken(trialToken('2026-12-06T00:00:00Z'))
    svc().importOfflineToken(mint({}))
    broadcast.mockClear()
    vi.advanceTimersByTime(3 * 86_400_000)
    expect(broadcast).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('LicenseService network flows', () => {
  const reply = (status: number, body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }))

  it('activates a key and persists the verified token', async () => {
    const token = mint({ tier: 'commercial' })
    const fetchMock = reply(200, { token, activationId: 'act-1', maskedKey: 'FERRY-****-ABCD' })
    vi.stubGlobal('fetch', fetchMock)
    const status = await svc().activate('ferry-abcd-1234-abcd-1234')
    expect(status).toMatchObject({ tier: 'commercial', maskedKey: 'FERRY-****-ABCD' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toMatch(/\/license\/activate$/)
    expect(JSON.parse(init.body)).toMatchObject({ licenseKey: 'FERRY-ABCD-1234-ABCD-1234', machineHash: MACHINE })
    expect(JSON.parse(readFileSync(join(dir, 'license.json'), 'utf8')).signedToken).toBe(token)
  })

  it('rejects an activation response signed for another machine and saves nothing', async () => {
    vi.stubGlobal('fetch', reply(200, { token: mint({ machineHash: 'c'.repeat(64) }) }))
    await expect(svc().activate('FERRY-ABCD-1234-ABCD-1234')).rejects.toMatchObject({ code: 'LICENSE_ERROR' })
    expect(svc().getStatus().isPro).toBe(false)
  })

  it('maps device-limit and invalid-key responses to LICENSE_ERROR', async () => {
    vi.stubGlobal('fetch', reply(403, { error: 'DEVICE_LIMIT' }))
    await expect(svc().activate('FERRY-ABCD-1234-ABCD-1234')).rejects.toThrow(/Device limit/)
    vi.stubGlobal('fetch', reply(404, { error: 'NOT_FOUND' }))
    await expect(svc().activate('FERRY-ABCD-1234-ABCD-1234')).rejects.toThrow(/not valid/)
    vi.stubGlobal('fetch', reply(403, { error: 'REVOKED' }))
    await expect(svc().activate('FERRY-ABCD-1234-ABCD-1234')).rejects.toThrow(/revoked \(refund or chargeback\)/)
    vi.stubGlobal('fetch', reply(429, { error: 'RATE_LIMITED' }))
    await expect(svc().activate('FERRY-ABCD-1234-ABCD-1234')).rejects.toThrow(/Too many attempts/)
  })

  it('validates the key format before any network call', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(svc().activate('nope')).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('network failure and 5xx return LICENSE_ERROR without wiping a valid token', async () => {
    svc().importOfflineToken(mint({}))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')))
    await expect(svc().activate('FERRY-ABCD-1234-ABCD-1234')).rejects.toMatchObject({ code: 'LICENSE_ERROR' })
    vi.stubGlobal('fetch', reply(503, {}))
    await expect(svc().activate('FERRY-ABCD-1234-ABCD-1234')).rejects.toMatchObject({ code: 'LICENSE_ERROR' })
    expect(svc().getStatus().isPro).toBe(true)
  })

  it('starts a trial, and marks trialUsed on a 409', async () => {
    const token = trialToken(new Date(Date.now() + 14 * 86_400_000).toISOString())
    vi.stubGlobal('fetch', reply(200, { token }))
    expect(await svc().startTrial('me@example.com')).toMatchObject({ tier: 'trial', trialUsed: true })

    LicenseService.resetForTests()
    writeFile({})
    vi.stubGlobal('fetch', reply(409, { error: 'TRIAL_ALREADY_USED' }))
    await expect(svc().startTrial('me@example.com')).rejects.toThrow(/already claimed/)
    expect(svc().getStatus().trialUsed).toBe(true)
  })

  it('rejects an invalid trial email locally', async () => {
    await expect(svc().startTrial('not-an-email')).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('deactivate posts the signed token and clears local state even when the license server is down', async () => {
    const token = mint({})
    svc().importOfflineToken(token)
    const fetchMock = reply(200, { ok: true })
    vi.stubGlobal('fetch', fetchMock)
    expect(await svc().deactivate()).toMatchObject({ tier: 'free', deactivateConfirmed: true })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ token })

    svc().importOfflineToken(token)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await svc().deactivate()).toMatchObject({ tier: 'free', deactivateConfirmed: false })

    svc().importOfflineToken(token)
    vi.stubGlobal('fetch', reply(400, { error: 'BAD_TOKEN' }))
    expect(await svc().deactivate()).toMatchObject({ tier: 'free', deactivateConfirmed: false })
  })

  it('deactivating a support-minted token without an activation confirms without calling the license server', async () => {
    svc().importOfflineToken(mint({ activationId: undefined }))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await svc().deactivate()).toMatchObject({ tier: 'free', deactivateConfirmed: true })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('revalidate drops a token the license server reports as deactivated or revoked', async () => {
    for (const error of ['DEACTIVATED', 'REVOKED']) {
      const token = mint({})
      svc().importOfflineToken(token)
      const fetchMock = reply(403, { error })
      vi.stubGlobal('fetch', fetchMock)
      await svc().revalidate()
      expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/license\/validate$/)
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ token })
      expect(svc().getStatus()).toMatchObject({ isPro: false, maskedKey: null })
    }
  })

  it('revalidate keeps Pro on network errors, 5xx, 429 and tokens without an activation', async () => {
    svc().importOfflineToken(mint({}))
    for (const fetchMock of [vi.fn().mockRejectedValue(new TypeError('offline')), reply(503, {}), reply(429, { error: 'RATE_LIMITED' }), reply(200, { ok: true })]) {
      vi.stubGlobal('fetch', fetchMock)
      await svc().revalidate()
      expect(svc().getStatus().isPro).toBe(true)
    }
    svc().importOfflineToken(mint({ activationId: undefined }))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await svc().revalidate()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('caches a successful Pro revalidation for 4 hours across restarts', async () => {
    vi.useFakeTimers()
    const t0 = new Date('2026-12-08T10:00:00Z').getTime()
    vi.setSystemTime(t0)

    svc().importOfflineToken(mint({}))
    const fetchMock = reply(200, { ok: true })
    vi.stubGlobal('fetch', fetchMock)

    await svc().revalidate()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Simulate closing and reopening the app 10 times within 4 hours
    for (let i = 0; i < 10; i++) {
      LicenseService.resetForTests()
      vi.setSystemTime(t0 + (i + 1) * 10 * 60_000)
      await svc().revalidate()
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // After 4 hours, revalidation hits the server again
    LicenseService.resetForTests()
    vi.setSystemTime(t0 + 4 * 60 * 60 * 1000 + 1000)
    await svc().revalidate()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  describe('periodic revalidation while the app stays open', () => {
    const HOUR = 60 * 60 * 1000
    const respond = (status: number, body: unknown) =>
      vi.fn().mockImplementation(async () => new Response(JSON.stringify(body), { status }))

    it('re-checks the license server every 4 hours without a restart', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-08T10:00:00Z'))
      svc().importOfflineToken(mint({}))
      const fetchMock = respond(200, { ok: true })
      vi.stubGlobal('fetch', fetchMock)

      svc().start()
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(3 * HOUR)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(HOUR + 1000)
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(String(fetchMock.mock.calls[1][0])).toMatch(/\/license\/validate$/)
    })

    it('drops Pro when a later periodic check reports the license revoked', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-08T10:00:00Z'))
      svc().importOfflineToken(mint({}))
      vi.stubGlobal('fetch', respond(200, { ok: true }))
      svc().start()
      await vi.advanceTimersByTimeAsync(0)
      expect(svc().getStatus().isPro).toBe(true)

      vi.stubGlobal('fetch', respond(403, { error: 'REVOKED' }))
      await vi.advanceTimersByTimeAsync(5 * HOUR)
      expect(svc().getStatus()).toMatchObject({ isPro: false, maskedKey: null })
    })

    it('stops checking after dispose', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-08T10:00:00Z'))
      svc().importOfflineToken(mint({}))
      const fetchMock = respond(200, { ok: true })
      vi.stubGlobal('fetch', fetchMock)
      svc().start()
      await vi.advanceTimersByTimeAsync(0)
      svc().dispose()
      expect(vi.getTimerCount()).toBe(0)

      await vi.advanceTimersByTimeAsync(24 * HOUR)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('does not stack timers when start is called twice', async () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-08T10:00:00Z'))
      svc().importOfflineToken(mint({}))
      vi.stubGlobal('fetch', respond(200, { ok: true }))
      svc().start()
      const timers = vi.getTimerCount()
      svc().start()
      expect(vi.getTimerCount()).toBe(timers)
      svc().dispose()
    })
  })

  it('notifies downgrade listeners only when Pro turns into Free', async () => {
    const listener = vi.fn()
    svc().onDowngrade(listener)
    svc().importOfflineToken(mint({}))
    expect(listener).not.toHaveBeenCalled()
    vi.stubGlobal('fetch', reply(200, { ok: true }))
    await svc().deactivate()
    expect(listener).toHaveBeenCalledTimes(1)
    await svc().deactivate()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('keeps the clock floor in memory between throttled disk flushes', () => {
    vi.useFakeTimers()
    const t0 = new Date(2026, 11, 4, 10, 0, 0).getTime()
    vi.setSystemTime(t0)
    const s = svc()
    s.importOfflineToken(trialToken(new Date(t0 + 40_000).toISOString()))
    expect(s.getStatus().isPro).toBe(true)
    vi.setSystemTime(t0 + 50_000)
    expect(s.getStatus().isPro).toBe(false)
    vi.setSystemTime(t0 + 10_000)
    expect(s.getStatus().isPro).toBe(false)
    vi.useRealTimers()
  })
})

describe('LicenseService daily Companion AI quota', () => {
  it('allows 5 chats per day on Free, gates the 6th with companion_ai, and exposes counts in getStatus', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 4, 10, 0, 0))

    for (let i = 0; i < 5; i++) {
      expect(svc().reserveFreeAiChat()).toBe('2026-12-04')
    }
    expect(svc().getStatus()).toMatchObject({
      aiChatsUsedToday: 5,
      aiChatsDailyLimit: 5,
      aiChatsDay: '2026-12-04'
    })
    expect(() => svc().reserveFreeAiChat()).toThrowError(
      expect.objectContaining({ code: 'PRO_REQUIRED', proFeature: 'companion_ai' })
    )
  })

  it('refunds a reserved chat without going below zero and ignores stale-day refunds across midnight', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 4, 23, 59, 55))

    svc().refundFreeAiChat()
    expect(svc().getAiChatsUsedToday()).toBe(0)

    const day1 = svc().reserveFreeAiChat()
    expect(day1).toBe('2026-12-04')
    expect(svc().getAiChatsUsedToday()).toBe(1)
    svc().refundFreeAiChat(day1!)
    expect(svc().getAiChatsUsedToday()).toBe(0)

    // Reserve right before midnight, then succeed on the next day before the old request fails.
    const lateDay1 = svc().reserveFreeAiChat()
    vi.setSystemTime(new Date(2026, 11, 5, 0, 0, 5))
    expect(svc().reserveFreeAiChat()).toBe('2026-12-05')
    expect(svc().getAiChatsUsedToday()).toBe(1)
    svc().refundFreeAiChat(lateDay1!)
    expect(svc().getAiChatsUsedToday()).toBe(1)
  })

  it('resets the counter on local day rollover', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 4, 23, 55, 0))

    for (let i = 0; i < 5; i++) svc().reserveFreeAiChat()
    expect(svc().getAiChatsUsedToday()).toBe(5)

    vi.setSystemTime(new Date(2026, 11, 5, 0, 5, 0))
    expect(svc().getAiChatsUsedToday()).toBe(0)
    expect(svc().reserveFreeAiChat()).toBe('2026-12-05')
    expect(svc().getAiChatsUsedToday()).toBe(1)
  })

  it.each([-5, 1.5, NaN, 'seven', null])('treats corrupt or negative stored count (%p) as 0', (bad) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 4, 12, 0, 0))
    writeFile({ aiChatDay: '2026-12-04', aiChatCount: bad })
    expect(svc().getAiChatsUsedToday()).toBe(0)
    expect(svc().reserveFreeAiChat()).toBe('2026-12-04')
    expect(svc().getAiChatsUsedToday()).toBe(1)
  })

  it('meters Pro users up to 75 built-in chats per day', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 4, 10, 0, 0))
    svc().importOfflineToken(mint({}))
    for (let i = 0; i < 75; i++) {
      expect(svc().reserveFreeAiChat()).toBe('2026-12-04')
    }
    expect(svc().getStatus()).toMatchObject({
      isPro: true,
      aiChatsUsedToday: 75,
      aiChatsDailyLimit: 75
    })
    expect(() => svc().reserveFreeAiChat()).toThrowError(
      expect.objectContaining({ code: 'PERMISSION_DENIED' })
    )
  })
})

describe('LicenseService in the Mac App Store build', () => {
  it('reports a fixed unlocked status without a device id and rejects every license action before any fetch', async () => {
    vi.stubEnv('FERRY_DISTRIBUTION', 'mas')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(svc().getStatus()).toMatchObject({ isPro: true, storeBuild: true, machineHash: '' })
    expect(() => svc().requirePro('folder_sync')).not.toThrow()
    expect(svc().reserveFreeAiChat()).toBeNull()
    await expect(svc().startTrial('me@example.com')).rejects.toMatchObject({ code: 'LICENSE_ERROR' })
    await expect(svc().activate('FERRY-AAAA-BBBB-CCCC-DDDD')).rejects.toMatchObject({ code: 'LICENSE_ERROR' })
    expect(() => svc().importOfflineToken(mint({}))).toThrow(/Mac App Store/)
    await expect(svc().deactivate()).rejects.toMatchObject({ code: 'LICENSE_ERROR' })
    expect(fetchMock).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })
})
