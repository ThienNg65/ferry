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
  PRO_MAX_AI_CHATS_PER_DAY,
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

const ALLOW_TEST_OVERRIDE = typeof __FERRY_ALLOW_TEST_OVERRIDE__ === 'undefined' && Boolean(process.env.VITEST)

const MAX_TIMER_MS = 2_147_483_647
const REQUEST_TIMEOUT_MS = 15_000
const MAX_RESPONSE_BYTES = 64 * 1024
const LAST_SEEN_FLUSH_MS = 60_000
const REVALIDATE_INTERVAL_MS = 4 * 60 * 60 * 1000
const REVALIDATE_CHECK_MS = 60 * 60 * 1000

type StoreSchema = {
  schemaVersion?: number
  signedToken?: string
  maskedKey?: string
  activationId?: string
  trialUsed: boolean
  lastSeenAtMs: number
  lastValidatedAtMs?: number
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
        : 'https://www.ferryssh.com/api'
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

export class LicenseService {
  private static instance: LicenseService | null = null
  private _store: Conf<StoreSchema> | null = null
  private _publicKey: KeyObject | null | undefined
  private expiryTimer: ReturnType<typeof setTimeout> | null = null
  private revalidateTimer: ReturnType<typeof setInterval> | null = null
  private lastFlushMs = 0
  private maxSeenMs = 0
  private lastBroadcastPro: boolean | null = null
  private readonly downgradeListeners: (() => void)[] = []

  static getInstance(): LicenseService {
    if (LicenseService.instance === null) {
      LicenseService.instance = new LicenseService()
    }
    return LicenseService.instance
  }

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
            updatesUntil: ev.updatesUntil,
            aiChatsDailyLimit: PRO_MAX_AI_CHATS_PER_DAY
          }
        } else if (ev.reason === 'trial_expired') {
          status = { ...base, trialUsed: true }
        }
      }
    }
    this.advanceLastSeen()
    return status
  }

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
        this.armExpiryTimer()
        return
      }
      this.broadcast(next)
    }, delay)
    this.expiryTimer.unref?.()
  }

  onDowngrade(listener: () => void): void {
    this.downgradeListeners.push(listener)
  }

  private broadcast(status: LicenseStatus): void {
    const wasPro = this.lastBroadcastPro
    this.lastBroadcastPro = status.isPro
    if (wasPro && !status.isPro) {
      for (const listener of this.downgradeListeners) listener()
    }
    try {
      host().broadcast(EVENT_CHANNELS.licenseStatusChanged, status)
    } catch {
    }
  }

  private publish(): LicenseStatus {
    this.advanceLastSeen(true)
    this.armExpiryTimer()
    const status = this.getStatus()
    this.broadcast(status)
    return status
  }

  private verifyAndPersistToken(
    token: string,
    meta: { maskedKey?: string; activationId?: string; markTrialUsed?: boolean; lastValidatedAtMs?: number }
  ): LicenseStatus {
    const payload = this.verifyToken(token)
    if (!payload) {
      if (!this.publicKey) {
        logAppEvent('warn', 'license.public_key_missing', {})
      }
      throw licenseError('The license token is not valid for this build of Ferry.')
    }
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
    if (meta.lastValidatedAtMs !== undefined) this.store.set('lastValidatedAtMs', meta.lastValidatedAtMs)
    else this.store.delete('lastValidatedAtMs')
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
    if (status === 429) {
      logAppEvent('warn', 'license.trial_failed', { status, error: json.error })
      throw licenseError('Too many trial attempts from this network. Please wait a few minutes and try again.')
    }
    if (status === 409) {
      this.store.set('trialUsed', true)
      this.broadcast(this.getStatus())
      throw licenseError('A free trial was already claimed on this device or email. Buy Ferry Pro or enter a license key.')
    }
    if (status === 400) {
      logAppEvent('warn', 'license.trial_failed', { status, error: json.error })
      throw licenseError('Please check your email address and try again.')
    }
    if (status === 404) {
      logAppEvent('warn', 'license.trial_failed', { status, error: json.error })
      throw licenseError('The trial service could not be reached. Please update Ferry or try again later.')
    }
    if (status !== 200 || typeof json.token !== 'string') {
      logAppEvent('warn', 'license.trial_failed', { status, error: json.error })
      throw licenseError(
        typeof json.message === 'string'
          ? json.message
          : 'Could not start the trial right now. Please try again in a moment, or contact support@ferryssh.com.'
      )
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
      logAppEvent('warn', 'license.activate_failed', { status, error: json.error })
      throw licenseError('Too many attempts. Please wait a few minutes and try again.')
    }
    if (status === 403 && json.error === 'REVOKED') {
      logAppEvent('warn', 'license.activate_failed', { status, error: json.error })
      throw licenseError('This license key has been revoked (refund or chargeback).')
    }
    if (status === 403 && json.error === 'DEVICE_LIMIT') {
      logAppEvent('warn', 'license.activate_failed', { status, error: json.error })
      throw licenseError('Device limit reached. Deactivate Ferry on another device first, or contact support.')
    }
    if (status !== 200 || typeof json.token !== 'string') {
      logAppEvent('warn', 'license.activate_failed', { status, error: json.error })
      throw licenseError('That license key is not valid. Double-check the key from your purchase email.')
    }
    const res = json as unknown as ActivationResponse
    return this.verifyAndPersistToken(res.token, {
      maskedKey: res.maskedKey,
      activationId: res.activationId,
      lastValidatedAtMs: Date.now()
    })
  }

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

  async deactivate(): Promise<LicenseDeactivateResult> {
    rejectInStoreBuild()
    const token = this.store.get('signedToken')
    const payload = token ? this.verifyToken(token) : null
    let deactivateConfirmed = true
    if (token && payload?.type === 'pro' && payload.licenseId && payload.activationId) {
      try {
        deactivateConfirmed = (await this.post('/license/deactivate', { token })).status < 300
      } catch {
        deactivateConfirmed = false
      }
    }
    this.store.delete('signedToken')
    this.store.delete('maskedKey')
    this.store.delete('activationId')
    this.store.delete('lastValidatedAtMs')
    return { ...this.publish(), deactivateConfirmed }
  }

  async revalidate(force = false): Promise<void> {
    if (isMacAppStoreBuild()) return
    const token = this.store.get('signedToken')
    const payload = token ? this.verifyToken(token) : null
    if (!token || payload?.type !== 'pro' || !payload.licenseId || !payload.activationId) return
    const now = Date.now()
    const lastValidated = this.store.get('lastValidatedAtMs')
    if (
      !force &&
      typeof lastValidated === 'number' &&
      Number.isFinite(lastValidated) &&
      now >= lastValidated &&
      now - lastValidated < REVALIDATE_INTERVAL_MS
    ) {
      return
    }
    let res: { status: number; json: Record<string, unknown> }
    try {
      res = await this.post('/license/validate', { token })
    } catch {
      return
    }
    if (res.status >= 200 && res.status < 300) {
      if (this.store.get('signedToken') === token) {
        this.store.set('lastValidatedAtMs', Date.now())
      }
      return
    }
    if (res.status !== 403 || (res.json.error !== 'REVOKED' && res.json.error !== 'DEACTIVATED')) return
    if (this.store.get('signedToken') !== token) return
    logAppEvent('warn', 'license.revalidate_rejected', { reason: res.json.error })
    this.store.delete('signedToken')
    this.store.delete('maskedKey')
    this.store.delete('activationId')
    this.store.delete('lastValidatedAtMs')
    this.publish()
  }

  start(): void {
    this.lastBroadcastPro = this.getStatus().isPro
    this.armExpiryTimer()
    void this.revalidate()
    if (this.revalidateTimer) clearInterval(this.revalidateTimer)
    this.revalidateTimer = setInterval(() => void this.revalidate(), REVALIDATE_CHECK_MS)
    this.revalidateTimer.unref?.()
  }

  isPro(): boolean {
    return this.getStatus().isPro
  }

  getAiChatsUsedToday(today = localDayString()): number {
    if (this.store.get('aiChatDay') !== today) return 0
    const v = this.store.get('aiChatCount')
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0
  }

  reserveFreeAiChat(): string | null {
    if (isMacAppStoreBuild()) return null
    const isPro = this.isPro()
    const limit = isPro ? PRO_MAX_AI_CHATS_PER_DAY : FREE_MAX_AI_CHATS_PER_DAY
    const today = localDayString()
    const used = this.getAiChatsUsedToday(today)
    if (used >= limit) {
      if (!isPro) {
        this.requirePro('companion_ai')
      }
      throw new SshError('PERMISSION_DENIED', `Daily built-in AI limit (${limit}/day) reached. Use your own Gemini key or try again tomorrow.`)
    }
    this.store.set('aiChatDay', today)
    this.store.set('aiChatCount', used + 1)
    this.broadcast(this.getStatus())
    return today
  }

  refundFreeAiChat(reservedDay?: string): void {
    const today = localDayString()
    if (reservedDay && reservedDay !== today) return
    const used = this.getAiChatsUsedToday(today)
    if (used <= 0) return
    this.store.set('aiChatDay', today)
    this.store.set('aiChatCount', used - 1)
    this.broadcast(this.getStatus())
  }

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
    if (this.revalidateTimer) {
      clearInterval(this.revalidateTimer)
      this.revalidateTimer = null
    }
  }
}

export function requirePro(feature: ProFeatureId): void {
  LicenseService.getInstance().requirePro(feature)
}
