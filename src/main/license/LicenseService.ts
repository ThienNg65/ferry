import type Conf from 'conf'
import { createPublicKey, verify, type KeyObject } from 'crypto'
import * as os from 'os'
import { openSafeConf } from '../host/storeHelpers'
import { host } from '../host/host'
import { isMacAppStoreBuild } from '../host/distribution'
import { logAppEvent } from '../host/appLog'
import { readJsonWithLimit } from '../companion/httpJson'
import { SshError } from '../ssh/errors'
import { getMachineHash } from './machineId'
import { EVENT_CHANNELS } from '../../shared/contract'
import {
  evaluateLicensePayload,
  FREE_MAX_AI_CHATS_PER_DAY,
  parseSignedToken,
  type LicenseDeactivateResult,
  type LicenseStatus,
  type LicenseTokenPayload,
  type ProFeatureId,
  PRO_FEATURE_META
} from '../../shared/license'

declare const __FERRY_ALLOW_TEST_OVERRIDE__: boolean | undefined
declare const __FERRY_LICENSE_PUBLIC_KEY__: string | undefined
declare const __FERRY_LICENSE_API_URL__: string | undefined

// `typeof` on an undeclared identifier is safe: undefined under Vitest, compiled to `false` in the shipped
// sidecar bundle (vite.sidecar.config.mts), so the override branch is stripped from release builds.
const ALLOW_TEST_OVERRIDE = typeof __FERRY_ALLOW_TEST_OVERRIDE__ === 'undefined' && Boolean(process.env.VITEST)

const MAX_TIMER_MS = 2_147_483_647
const REQUEST_TIMEOUT_MS = 15_000
const MAX_RESPONSE_BYTES = 64 * 1024
const LAST_SEEN_FLUSH_MS = 60_000

type StoreSchema = {
  schemaVersion?: number
  signedToken?: string
  maskedKey?: string
  activationId?: string
  trialUsed: boolean
  lastSeenAtMs: number
  aiChatDay?: string
  aiChatCount?: number
}

function localDayString(now = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function publicKeyPem(): string {
  const raw =
    ALLOW_TEST_OVERRIDE && process.env.FERRY_TEST_LICENSE_PUBLIC_KEY
      ? process.env.FERRY_TEST_LICENSE_PUBLIC_KEY
      : typeof __FERRY_LICENSE_PUBLIC_KEY__ === 'string'
        ? __FERRY_LICENSE_PUBLIC_KEY__
        : ''
  return raw
}

function apiUrl(): string {
  const raw =
    ALLOW_TEST_OVERRIDE && process.env.FERRY_TEST_LICENSE_API_URL
      ? process.env.FERRY_TEST_LICENSE_API_URL
      : typeof __FERRY_LICENSE_API_URL__ === 'string' && __FERRY_LICENSE_API_URL__
        ? __FERRY_LICENSE_API_URL__
        : 'https://api.ferryssh.com'
  return raw.replace(/\/+$/, '')
}

function licenseError(message: string): SshError {
  return new SshError('LICENSE_ERROR', message)
}

function rejectInStoreBuild(): void {
  if (isMacAppStoreBuild()) throw licenseError('Licensing is not available in the Mac App Store build; all features are included.')
}

interface ActivationResponse {
  token: string
  activationId?: string
  maskedKey?: string
}

/**
 * Offline Ed25519 license verification and persistence (`license.json`).
 *
 * Free is the default; a valid signed trial/pro token bound to this machine unlocks Pro. Pro verification
 * is 100% offline after activation. Only the Worker ever sees the key/email/machine hash.
 */
export class LicenseService {
  private static instance: LicenseService | null = null
  private _store: Conf<StoreSchema> | null = null
  private _publicKey: KeyObject | null | undefined
  private expiryTimer: ReturnType<typeof setTimeout> | null = null
  private lastFlushMs = 0
  private maxSeenMs = 0

  static getInstance(): LicenseService {
    if (LicenseService.instance === null) {
      LicenseService.instance = new LicenseService()
    }
    return LicenseService.instance
  }

  /** Test helper: drop the singleton and any pending timer. */
  static resetForTests(): void {
    LicenseService.instance?.dispose()
    LicenseService.instance = null
  }

  private get store(): Conf<StoreSchema> {
    if (!this._store) {
      this._store = openSafeConf<StoreSchema>({
        cwd: host().dataDir,
        configName: 'license',
        schemaVersion: 1,
        defaults: { schemaVersion: 1, trialUsed: false, lastSeenAtMs: 0 }
      })
    }
    return this._store
  }

  private get publicKey(): KeyObject | null {
    if (this._publicKey === undefined) {
      this._publicKey = null
      const raw = publicKeyPem().trim()
      if (raw) {
        try {
          const pem = raw.includes('BEGIN')
            ? raw
            : `-----BEGIN PUBLIC KEY-----\n${raw}\n-----END PUBLIC KEY-----`
          this._publicKey = createPublicKey(pem)
        } catch (e) {
          logAppEvent('error', 'license.public_key_invalid', { message: e instanceof Error ? e.message : String(e) })
        }
      }
    }
    return this._publicKey
  }

  /** Returns the payload only when the Ed25519 signature checks out against the embedded public key. */
  private verifyToken(token: string): LicenseTokenPayload | null {
    const key = this.publicKey
    const parsed = parseSignedToken(token)
    if (!key || !parsed) return null
    try {
      const sig = Buffer.from(parsed.sigB64, 'base64url')
      return verify(null, Buffer.from(parsed.payloadB64, 'ascii'), key, sig) ? parsed.payload : null
    } catch {
      return null
    }
  }

  private lastSeenMs(): number {
    const v = this.store.get('lastSeenAtMs')
    return Math.max(this.maxSeenMs, typeof v === 'number' && Number.isFinite(v) ? v : 0)
  }

  /** Advances the monotonic clock floor, writing to disk at most once a minute unless forced. */
  private advanceLastSeen(force = false): void {
    const now = Date.now()
    if (now <= this.lastSeenMs()) return
    this.maxSeenMs = now
    if (!force && now - this.lastFlushMs < LAST_SEEN_FLUSH_MS) return
    this.lastFlushMs = now
    this.store.set('lastSeenAtMs', now)
  }

  getStatus(): LicenseStatus {
    if (isMacAppStoreBuild()) {
      return {
        tier: 'commercial',
        isPro: true,
        source: 'license',
        trialActive: false,
        trialDaysLeft: null,
        trialExpiresAt: null,
        trialUsed: false,
        updatesUntil: null,
        maskedKey: null,
        machineHash: '',
        storeBuild: true
      }
    }
    const machineHash = getMachineHash()
    const trialUsed = this.store.get('trialUsed') === true
    const maskedKey = this.store.get('maskedKey') ?? null
    const aiChatsDay = localDayString()
    const aiChatsUsedToday = this.getAiChatsUsedToday(aiChatsDay)
    const base: LicenseStatus = {
      tier: 'free',
      isPro: false,
      source: 'none',
      trialActive: false,
      trialDaysLeft: null,
      trialExpiresAt: null,
      trialUsed,
      updatesUntil: null,
      maskedKey,
      machineHash,
      storeBuild: false,
      aiChatsUsedToday,
      aiChatsDailyLimit: FREE_MAX_AI_CHATS_PER_DAY,
      aiChatsDay
    }
    const token = this.store.get('signedToken')
    let status = base
    if (token) {
      const payload = this.verifyToken(token)
      if (payload) {
        const ev = evaluateLicensePayload(payload, { machineHash, nowMs: Date.now(), lastSeenAtMs: this.lastSeenMs() })
        if (ev.valid) {
          status = {
            ...base,
            tier: ev.tier,
            isPro: true,
            source: ev.source,
            trialActive: ev.trialActive,
            trialDaysLeft: ev.trialDaysLeft,
            trialExpiresAt: ev.trialExpiresAt,
            trialUsed: trialUsed || ev.source === 'trial',
            updatesUntil: ev.updatesUntil
          }
        } else if (ev.reason === 'trial_expired') {
          status = { ...base, trialUsed: true }
        }
      }
    }
    this.advanceLastSeen()
    return status
  }

  /** Arms (or clears) the timer that flips an active trial to Free while the app stays open. */
  private armExpiryTimer(): void {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer)
      this.expiryTimer = null
    }
    const status = this.getStatus()
    if (!status.trialActive || !status.trialExpiresAt) return
    const remaining = Date.parse(status.trialExpiresAt) - Math.max(Date.now(), this.lastSeenMs()) + 1000
    const delay = Math.min(Math.max(remaining, 1000), MAX_TIMER_MS)
    this.expiryTimer = setTimeout(() => {
      this.expiryTimer = null
      this.advanceLastSeen(true)
      const next = this.getStatus()
      if (next.trialActive) {
        this.armExpiryTimer() // delay was clamped; keep waiting
        return
      }
      this.broadcast(next)
    }, delay)
    this.expiryTimer.unref?.()
  }

  private broadcast(status: LicenseStatus): void {
    try {
      host().broadcast(EVENT_CHANNELS.licenseStatusChanged, status)
    } catch {
      // Host is not initialised in isolated unit tests.
    }
  }

  private publish(): LicenseStatus {
    this.advanceLastSeen(true)
    this.armExpiryTimer()
    const status = this.getStatus()
    this.broadcast(status)
    return status
  }

  /** Verifies signature + machine + validity BEFORE saving; shared by trial, activation and offline import. */
  private verifyAndPersistToken(
    token: string,
    meta: { maskedKey?: string; activationId?: string; markTrialUsed?: boolean }
  ): LicenseStatus {
    const payload = this.verifyToken(token)
    if (!payload) throw licenseError('The license token is not valid for this build of Ferry.')
    const ev = evaluateLicensePayload(payload, {
      machineHash: getMachineHash(),
      nowMs: Date.now(),
      lastSeenAtMs: this.lastSeenMs()
    })
    if (!ev.valid) {
      throw licenseError(
        ev.reason === 'machine_mismatch'
          ? 'This license token was issued for a different device.'
          : 'This trial has already expired.'
      )
    }
    this.store.set('signedToken', token.trim())
    if (meta.maskedKey !== undefined) this.store.set('maskedKey', meta.maskedKey)
    else this.store.delete('maskedKey')
    if (meta.activationId !== undefined) this.store.set('activationId', meta.activationId)
    else this.store.delete('activationId')
    if (meta.markTrialUsed || payload.type === 'trial') this.store.set('trialUsed', true)
    return this.publish()
  }

  private async post(path: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
    let res: Response
    try {
      res = await fetch(`${apiUrl()}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      })
    } catch (e) {
      // Offline, corporate proxy or timeout: never touch an existing valid token.
      logAppEvent('warn', 'license.request_failed', { path, message: e instanceof Error ? e.message : String(e) })
      throw licenseError('Could not reach the Ferry license server. Check your connection, or paste an offline activation token.')
    }
    if (res.status >= 500) {
      throw licenseError('The Ferry license server is temporarily unavailable. Try again later.')
    }
    let json: Record<string, unknown> = {}
    try {
      const parsed = await readJsonWithLimit(res, MAX_RESPONSE_BYTES, 'License server response too large')
      if (parsed && typeof parsed === 'object') json = parsed as Record<string, unknown>
    } catch {
      if (res.ok) throw licenseError('The license server returned an unreadable response.')
    }
    return { status: res.status, json }
  }

  async startTrial(email: string): Promise<LicenseStatus> {
    rejectInStoreBuild()
    const trimmed = typeof email === 'string' ? email.trim() : ''
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) || trimmed.length > 254) {
      throw new SshError('VALIDATION', 'Enter a valid email address to start the trial.')
    }
    const { status, json } = await this.post('/trial/start', { email: trimmed, machineHash: getMachineHash() })
    if (status === 409) {
      this.store.set('trialUsed', true)
      this.broadcast(this.getStatus())
      throw licenseError('Trial already claimed on this device or email. Buy Ferry Pro or enter a license key.')
    }
    if (status !== 200 || typeof json.token !== 'string') {
      throw licenseError(typeof json.message === 'string' ? json.message : 'Could not start the trial.')
    }
    return this.verifyAndPersistToken(json.token, { markTrialUsed: true })
  }

  async activate(licenseKey: string): Promise<LicenseStatus> {
    rejectInStoreBuild()
    const key = typeof licenseKey === 'string' ? licenseKey.trim().toUpperCase() : ''
    if (!/^FERRY(-[A-Z0-9]{4}){4}$/.test(key)) {
      throw new SshError('VALIDATION', 'Enter a license key in the form FERRY-XXXX-XXXX-XXXX-XXXX.')
    }
    const { status, json } = await this.post('/license/activate', {
      licenseKey: key,
      machineHash: getMachineHash(),
      deviceLabel: os.hostname().slice(0, 64)
    })
    if (status === 429) {
      throw licenseError('Too many attempts. Try again in a few minutes.')
    }
    if (status === 403 && json.error === 'REVOKED') {
      throw licenseError('This license key has been revoked (refund or chargeback).')
    }
    if (status === 403 && json.error === 'DEVICE_LIMIT') {
      throw licenseError('Device limit reached. Deactivate Ferry on another device first, or contact support.')
    }
    if (status !== 200 || typeof json.token !== 'string') {
      throw licenseError('That license key is not valid.')
    }
    const res = json as unknown as ActivationResponse
    return this.verifyAndPersistToken(res.token, { maskedKey: res.maskedKey, activationId: res.activationId })
  }

  /** Corporate-proxy fallback: paste a token minted by support (`mint-offline-token.mjs`). */
  importOfflineToken(token: string): LicenseStatus {
    rejectInStoreBuild()
    if (typeof token !== 'string' || !parseSignedToken(token)) {
      throw new SshError('VALIDATION', 'That does not look like a Ferry activation token.')
    }
    const payload = parseSignedToken(token)!.payload
    return this.verifyAndPersistToken(token, {
      maskedKey: payload.licenseId ? `ID ${payload.licenseId.slice(0, 8)}…` : undefined,
      activationId: payload.activationId
    })
  }

  /** Releases this device's slot (best effort, authenticated by the signed token) and returns to Free. */
  async deactivate(): Promise<LicenseDeactivateResult> {
    rejectInStoreBuild()
    const token = this.store.get('signedToken')
    const payload = token ? this.verifyToken(token) : null
    let deactivateConfirmed = true
    if (token && payload?.type === 'pro') {
      try {
        deactivateConfirmed = (await this.post('/license/deactivate', { token })).status < 300
      } catch {
        deactivateConfirmed = false
        // Worker unreachable: the slot stays used until support resets it; local state still clears.
      }
    }
    this.store.delete('signedToken')
    this.store.delete('maskedKey')
    this.store.delete('activationId')
    return { ...this.publish(), deactivateConfirmed }
  }

  /** Arms the live trial-expiry timer for a trial token persisted by a previous run. */
  start(): void {
    this.armExpiryTimer()
  }

  isPro(): boolean {
    return this.getStatus().isPro
  }

  getAiChatsUsedToday(today = localDayString()): number {
    if (this.store.get('aiChatDay') !== today) return 0
    const v = this.store.get('aiChatCount')
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0
  }

  /**
   * Synchronously reserves one Free daily AI chat before any async work.
   * Returns the reserved local day (`YYYY-MM-DD`) on Free, or `null` on Pro/Trial (unmetered); throws `PRO_REQUIRED` at the cap.
   */
  reserveFreeAiChat(): string | null {
    if (this.isPro()) return null
    const today = localDayString()
    const used = this.getAiChatsUsedToday(today)
    if (used >= FREE_MAX_AI_CHATS_PER_DAY) {
      this.requirePro('companion_ai')
    }
    this.store.set('aiChatDay', today)
    this.store.set('aiChatCount', used + 1)
    this.broadcast(this.getStatus())
    return today
  }

  /** Refunds one previously reserved Free daily AI chat when a request fails or is cancelled. */
  refundFreeAiChat(reservedDay?: string): void {
    const today = localDayString()
    if (reservedDay && reservedDay !== today) return
    const used = this.getAiChatsUsedToday(today)
    if (used <= 0) return
    this.store.set('aiChatDay', today)
    this.store.set('aiChatCount', used - 1)
    this.broadcast(this.getStatus())
  }

  /** Throws `PRO_REQUIRED` (carrying the feature id) unless a valid trial/Pro license is active. */
  requirePro(feature: ProFeatureId): void {
    if (!this.isPro()) {
      throw new SshError('PRO_REQUIRED', `${PRO_FEATURE_META[feature].title} requires Ferry Pro.`, false, undefined, feature)
    }
  }

  dispose(): void {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer)
      this.expiryTimer = null
    }
  }
}

/** Convenience wrapper used by IPC gates. */
export function requirePro(feature: ProFeatureId): void {
  LicenseService.getInstance().requirePro(feature)
}
