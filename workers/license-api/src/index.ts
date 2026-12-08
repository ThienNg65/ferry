interface KVNamespace {
  get(key: string): Promise<string | null>
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
  delete(key: string): Promise<void>
  list(options?: { prefix?: string; cursor?: string }): Promise<{
    keys: { name: string }[]
    list_complete: boolean
    cursor?: string
  }>
}
interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void
}
interface DurableObjectState {
  storage: {
    get<T>(key: string): Promise<T | undefined>
    put(key: string, value: unknown): Promise<void>
  }
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>
}
interface DurableObjectNamespace {
  idFromName(name: string): unknown
  get(id: unknown): { fetch(url: string, init?: RequestInit): Promise<Response> }
}

export interface Env {
  LICENSE_KV: KVNamespace
  LICENSE_RECORDS: DurableObjectNamespace
  PADDLE_PERSONAL_PRICE_ID?: string
  PADDLE_COMMERCIAL_PRICE_ID?: string
  PADDLE_MONTHLY_PRICE_ID?: string
  PADDLE_ANNUAL_PRICE_ID?: string
  PADDLE_ONE_TIME_PRICE_ID?: string
  PADDLE_API_BASE?: string
  EMAIL_FROM: string
  RESEND_ORIGIN_ALLOW: string
  RESEND_API_BASE?: string
  LICENSE_PRIVATE_KEY: string
  KEY_ENCRYPTION_SECRET: string
  KEY_DERIVATION_SECRET: string
  PADDLE_WEBHOOK_SECRET: string
  PADDLE_API_KEY: string
  RESEND_API_KEY: string
  ADMIN_API_SECRET?: string
}

type Tier = 'personal' | 'commercial'

interface Activation {
  activationId: string
  machineHash: string
  deviceLabel: string
  at: string
}

interface KeyRecord {
  licenseId: string
  encryptedKey: string
  maskedKey: string
  tier: Tier
  maxDevices: number
  txnId: string
  customerId: string | null
  email: string | null
  purchasedAt: string
  updatesUntil: string
  status: 'active' | 'revoked'
  subscriptionId?: string
  activations: Activation[]
  emailedAt?: string
}

type RecordOp =
  | { op: 'get' }
  | { op: 'create'; record: KeyRecord }
  | { op: 'activate'; machineHash: string; deviceLabel: string }
  | { op: 'deactivate'; activationId: string }
  | { op: 'setEmail'; email: string }
  | { op: 'markEmailed' }
  | { op: 'setStatus'; status: KeyRecord['status'] }
  | { op: 'setUpdatesUntil'; updatesUntil: string }
  | { op: 'admin'; resetActivations: boolean; resendKey: boolean; maxDevices?: number }

interface RecordOpResult {
  record: KeyRecord | null
  created?: boolean
  activation?: Activation
  error?: 'NOT_FOUND' | 'REVOKED' | 'DEVICE_LIMIT'
}

interface PendingMarker {
  licenseId: string
  customerId: string | null
  createdAtMs: number
  attempts: number
  lastError: string
}

const DEVICES_PER_SEAT = 3
const TRIAL_DAYS = 7
const TRIAL_REMINDER_DAY = 5
const WEBHOOK_TOLERANCE_S = 60
const PENDING_GIVE_UP_MS = 24 * 3600_000
const DEDUPE_TTL_S = 90 * 86400
const DAY_MS = 86_400_000
const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const KEY_RE = /^FERRY(-[A-Z0-9]{4}){4}$/
const HEX64 = /^[0-9a-f]{64}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const SUPPORT_UNSUBSCRIBE = 'mailto:support@ferryssh.com?subject=unsubscribe'
const TRIAL_REMINDER_DAILY_CAP = 200

const enc = new TextEncoder()

function toB64url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromB64(b64: string): Uint8Array {
  const std = b64.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(std.padEnd(Math.ceil(std.length / 4) * 4, '='))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function toHex(buf: ArrayBuffer | Uint8Array): string {
  return [...new Uint8Array(buf instanceof Uint8Array ? buf : buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function sha256Hex(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)))
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
}

function declaredTooLarge(req: Request, maxBytes: number): boolean {
  return Number(req.headers.get('content-length') ?? 0) > maxBytes
}

async function readJsonBody(req: Request, maxBytes = 4096): Promise<Record<string, unknown> | null> {
  if (declaredTooLarge(req, maxBytes)) return null
  const text = await req.text()
  if (text.length > maxBytes) return null
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function log(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ level, event, ...fields })
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

let signingCache: { pem: string; priv: CryptoKey; pub: CryptoKey } | null = null

async function signingKeys(env: Env): Promise<{ priv: CryptoKey; pub: CryptoKey }> {
  if (signingCache && signingCache.pem === env.LICENSE_PRIVATE_KEY) return signingCache
  const der = fromB64(env.LICENSE_PRIVATE_KEY.replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''))
  const priv = await crypto.subtle.importKey('pkcs8', der as BufferSource, { name: 'Ed25519' }, true, ['sign'])
  const jwk = (await crypto.subtle.exportKey('jwk', priv)) as JsonWebKey
  const pub = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'Ed25519', x: jwk.x }, { name: 'Ed25519' }, true, ['verify'])
  signingCache = { pem: env.LICENSE_PRIVATE_KEY, priv, pub }
  return signingCache
}

async function signToken(env: Env, payload: Record<string, unknown>): Promise<string> {
  const { priv } = await signingKeys(env)
  const payloadB64 = toB64url(enc.encode(JSON.stringify({ v: 1, ...payload })))
  const sig = await crypto.subtle.sign({ name: 'Ed25519' }, priv, enc.encode(payloadB64))
  return `ferry1.${payloadB64}.${toB64url(new Uint8Array(sig))}`
}

async function verifyOwnToken(env: Env, token: string): Promise<Record<string, unknown> | null> {
  const parts = token.trim().split('.')
  if (parts.length !== 3 || parts[0] !== 'ferry1') return null
  try {
    const { pub } = await signingKeys(env)
    const ok = await crypto.subtle.verify({ name: 'Ed25519' }, pub, fromB64(parts[2]) as BufferSource, enc.encode(parts[1]))
    if (!ok) return null
    return JSON.parse(new TextDecoder().decode(fromB64(parts[1])))
  } catch {
    return null
  }
}

async function aesKey(env: Env): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', fromB64(env.KEY_ENCRYPTION_SECRET) as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

async function encryptKey(env: Env, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), enc.encode(plain))
  return `${toB64url(iv)}.${toB64url(new Uint8Array(ct))}`
}

async function decryptKey(env: Env, stored: string): Promise<string> {
  const [iv, ct] = stored.split('.')
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv) as BufferSource }, await aesKey(env), fromB64(ct) as BufferSource)
  return new TextDecoder().decode(plain)
}

async function deriveLicenseKey(env: Env, txnId: string): Promise<string> {
  const hmacKey = await crypto.subtle.importKey('raw', enc.encode(env.KEY_DERIVATION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, enc.encode(`ferry-license-key:${txnId}`)))
  const groups: string[] = []
  for (let g = 0; g < 4; g++) {
    groups.push([...mac.slice(g * 4, g * 4 + 4)].map((b) => KEY_ALPHABET[b & 31]).join(''))
  }
  return `FERRY-${groups.join('-')}`
}

async function getJson<T>(env: Env, key: string): Promise<T | null> {
  const raw = await env.LICENSE_KV.get(key)
  return raw ? (JSON.parse(raw) as T) : null
}

async function putJson(env: Env, key: string, value: unknown, ttl?: number): Promise<void> {
  await env.LICENSE_KV.put(key, JSON.stringify(value), ttl ? { expirationTtl: ttl } : undefined)
}

async function recordOp(env: Env, licenseId: string, op: RecordOp): Promise<RecordOpResult> {
  const stub = env.LICENSE_RECORDS.get(env.LICENSE_RECORDS.idFromName(licenseId))
  const res = await stub.fetch('https://license-record/op', { method: 'POST', body: JSON.stringify({ licenseId, op }) })
  if (!res.ok) throw new Error(`License record ${op.op} -> HTTP ${res.status}`)
  return (await res.json()) as RecordOpResult
}

async function loadRecord(env: Env, licenseId: string): Promise<KeyRecord | null> {
  return (await recordOp(env, licenseId, { op: 'get' })).record
}

export class LicenseRecord {
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env
  ) {}

  async fetch(req: Request): Promise<Response> {
    try {
      const { licenseId, op } = (await req.json()) as { licenseId: string; op: RecordOp }
      return json(await this.state.blockConcurrencyWhile(() => this.run(licenseId, op)))
    } catch (e) {
      log('error', 'license_record_failed', { error: e instanceof Error ? e.message : String(e) })
      return json({ error: 'INTERNAL' }, 500)
    }
  }

  private async save(next: KeyRecord): Promise<RecordOpResult> {
    await this.state.storage.put('record', next)
    return { record: next }
  }

  private async run(licenseId: string, op: RecordOp): Promise<RecordOpResult> {
    const record = (await this.state.storage.get<KeyRecord>('record')) ?? (await getJson<KeyRecord>(this.env, `key:${licenseId}`))
    if (op.op === 'get') return { record }
    if (op.op === 'create') return record ? { record, created: false } : { ...(await this.save(op.record)), created: true }
    if (!record) return { record: null, error: 'NOT_FOUND' }
    switch (op.op) {
      case 'activate': {
        if (record.status !== 'active') return { record, error: 'REVOKED' }
        const existing = record.activations.find((a) => a.machineHash === op.machineHash)
        if (existing) return { record, activation: existing }
        if (record.activations.length >= record.maxDevices) return { record, error: 'DEVICE_LIMIT' }
        const activation: Activation = {
          activationId: crypto.randomUUID(),
          machineHash: op.machineHash,
          deviceLabel: op.deviceLabel,
          at: new Date().toISOString()
        }
        return { ...(await this.save({ ...record, activations: [...record.activations, activation] })), activation }
      }
      case 'deactivate':
        return this.save({ ...record, activations: record.activations.filter((a) => a.activationId !== op.activationId) })
      case 'setEmail':
        return record.status === 'active' ? this.save({ ...record, email: op.email }) : { record, error: 'REVOKED' }
      case 'markEmailed':
        return this.save({ ...record, emailedAt: new Date().toISOString() })
      case 'setStatus':
        return this.save({ ...record, status: op.status })
      case 'setUpdatesUntil':
        return this.save({ ...record, updatesUntil: op.updatesUntil })
      case 'admin': {
        const next: KeyRecord = {
          ...record,
          activations: op.resetActivations ? [] : record.activations,
          maxDevices: op.maxDevices ?? record.maxDevices
        }
        if (op.resendKey) delete next.emailedAt
        return this.save(next)
      }
    }
  }
}

async function rateLimit(env: Env, scope: string, id: string, limit: number, windowSec: number): Promise<boolean> {
  const bucket = Math.floor(Date.now() / 1000 / windowSec)
  const key = `rl:${scope}:${id}:${bucket}`
  const count = Number((await env.LICENSE_KV.get(key)) ?? 0)
  if (count >= limit) return false
  await env.LICENSE_KV.put(key, String(count + 1), { expirationTtl: Math.max(60, windowSec * 2) })
  return true
}

function clientIp(req: Request): string {
  return req.headers.get('cf-connecting-ip') ?? 'unknown'
}

async function resendFetch(env: Env, path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`${env.RESEND_API_BASE ?? 'https://api.resend.com'}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
  if (res.status === 429) log('error', 'resend.quota_or_rate_limited', { path })
  if (!res.ok) throw new Error(`Resend ${path} -> HTTP ${res.status}`)
  return (await res.json().catch(() => ({}))) as Record<string, unknown>
}

function keyEmail(keys: { key: string; tier: string; maxDevices: number }[]): { subject: string; html: string; text: string } {
  const lines = keys.map((k) => `${k.key}  (${k.tier}, up to ${k.maxDevices} devices)`)
  const text = `Thank you for buying Ferry Pro.\n\nYour license key${keys.length > 1 ? 's' : ''}:\n\n${lines.join('\n')}\n\nIn Ferry open Settings > License & Plan and paste the key. It then works offline.\nNeed help? Reply to this email.`
  const html = `<p>Thank you for buying Ferry Pro.</p><p>Your license key${keys.length > 1 ? 's' : ''}:</p>${lines
    .map((l) => `<p><code>${l}</code></p>`)
    .join('')}<p>In Ferry open <b>Settings &gt; License &amp; Plan</b> and paste the key. It then works offline.</p><p>Need help? Reply to this email.</p>`
  return { subject: 'Your Ferry Pro license key', html, text }
}

async function sendKeyEmail(env: Env, to: string, keys: { key: string; tier: string; maxDevices: number }[]): Promise<void> {
  await resendFetch(env, '/emails', { from: env.EMAIL_FROM, to: [to], ...keyEmail(keys) })
}

async function lookupCustomerEmail(env: Env, customerId: string): Promise<string> {
  const res = await fetch(`${env.PADDLE_API_BASE ?? 'https://api.paddle.com'}/customers/${encodeURIComponent(customerId)}`, {
    headers: { authorization: `Bearer ${env.PADDLE_API_KEY}` }
  })
  if (!res.ok) throw new Error(`Paddle customer lookup -> HTTP ${res.status}`)
  const body = (await res.json()) as { data?: { email?: string } }
  if (!body.data?.email) throw new Error('Paddle customer has no email')
  return body.data.email
}

async function verifyPaddleSignature(env: Env, header: string | null, raw: string): Promise<boolean> {
  if (!header) return false
  let ts = ''
  const h1s: string[] = []
  for (const part of header.split(';')) {
    const [k, v] = part.split('=')
    if (k === 'ts') ts = v
    else if (k === 'h1' && v) h1s.push(v)
  }
  const tsNum = Number(ts)
  if (!Number.isFinite(tsNum) || h1s.length === 0) return false
  if (Math.abs(Date.now() / 1000 - tsNum) > WEBHOOK_TOLERANCE_S) return false
  const key = await crypto.subtle.importKey('raw', enc.encode(env.PADDLE_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const expected = toHex(await crypto.subtle.sign('HMAC', key, enc.encode(`${ts}:${raw}`)))
  return h1s.some((h) => safeEqual(h, expected))
}

interface PaddleEvent {
  event_id: string
  event_type: string
  data: Record<string, any>
}

function addYearsIso(iso: string, years: number): string {
  const d = new Date(iso)
  d.setUTCFullYear(d.getUTCFullYear() + years)
  return d.toISOString().slice(0, 10)
}

function matchPrice(env: Env, priceId: unknown): { tier: Tier; isSubscription: boolean } | null {
  if (typeof priceId !== 'string' || !priceId) return null
  if (priceId === env.PADDLE_MONTHLY_PRICE_ID || priceId === env.PADDLE_ANNUAL_PRICE_ID) {
    return { tier: 'personal', isSubscription: true }
  }
  if (priceId === env.PADDLE_ONE_TIME_PRICE_ID || priceId === env.PADDLE_PERSONAL_PRICE_ID) {
    return { tier: 'personal', isSubscription: false }
  }
  if (priceId === env.PADDLE_COMMERCIAL_PRICE_ID) {
    return { tier: 'commercial', isSubscription: false }
  }
  return null
}

async function handleTransactionCompleted(env: Env, ctx: ExecutionContext, event: PaddleEvent): Promise<Response> {
  const data = event.data
  const txnId = String(data.id ?? '')
  if (!txnId) return json({ ok: true, ignored: 'no_txn' })
  const subId = typeof data.subscription_id === 'string' && data.subscription_id ? data.subscription_id : null

  let licenseId = await env.LICENSE_KV.get(`txn:${txnId}`)
  let reused = Boolean(licenseId)
  if (!licenseId && subId) {
    const existingSubLicense = await env.LICENSE_KV.get(`sub:${subId}`)
    if (existingSubLicense) {
      licenseId = existingSubLicense
      reused = true
      await env.LICENSE_KV.put(`txn:${txnId}`, licenseId)
      await recordOp(env, licenseId, { op: 'setStatus', status: 'active' })
      const periodEnd = typeof data.billing_period?.ends_at === 'string' ? data.billing_period.ends_at.slice(0, 10) : addYearsIso(new Date().toISOString(), 1)
      await recordOp(env, licenseId, { op: 'setUpdatesUntil', updatesUntil: periodEnd })
    }
  }
  if (!licenseId) {
    const items: any[] = Array.isArray(data.items) ? data.items : []
    let matched: { tier: Tier; isSubscription: boolean } | null = null
    let quantity = 1
    for (const item of items) {
      matched = matchPrice(env, item?.price?.id ?? item?.price_id)
      if (matched) {
        quantity = Math.max(1, Math.min(1000, Number(item.quantity) || 1))
        break
      }
    }
    if (!matched) {
      log('warn', 'paddle.unknown_price', { txnId, eventId: event.event_id })
      await env.LICENSE_KV.put(`txn-ignored:${txnId}`, '1')
      await env.LICENSE_KV.put(`event:${event.event_id}`, '1', { expirationTtl: DEDUPE_TTL_S })
      return json({ ok: true, ignored: 'unknown_price' })
    }
    const key = await deriveLicenseKey(env, txnId)
    licenseId = await sha256Hex(key)
    const purchasedAt = new Date().toISOString()
    const periodEnd = typeof data.billing_period?.ends_at === 'string' ? data.billing_period.ends_at.slice(0, 10) : null
    const record: KeyRecord = {
      licenseId,
      encryptedKey: await encryptKey(env, key),
      maskedKey: `FERRY-****-****-****-${key.slice(-4)}`,
      tier: matched.tier,
      maxDevices: DEVICES_PER_SEAT * quantity,
      txnId,
      customerId: data.customer_id ? String(data.customer_id) : null,
      email: null,
      purchasedAt,
      updatesUntil: matched.isSubscription && periodEnd ? periodEnd : addYearsIso(purchasedAt, 1),
      status: 'active',
      ...(subId ? { subscriptionId: subId } : {}),
      activations: []
    }
    reused = !(await recordOp(env, licenseId, { op: 'create', record })).created
    await env.LICENSE_KV.put(`txn:${txnId}`, licenseId)
    if (subId) await env.LICENSE_KV.put(`sub:${subId}`, licenseId)
    if (!reused) {
      await putJson(env, `pending:${licenseId}`, {
        licenseId,
        customerId: record.customerId,
        createdAtMs: Date.now(),
        attempts: 0,
        lastError: 'delivery not yet attempted'
      } satisfies PendingMarker)
    }
  }
  if (reused) {
    const existing = await loadRecord(env, licenseId)
    if (existing && !existing.emailedAt && !(await env.LICENSE_KV.get(`pending:${licenseId}`))) {
      await putJson(env, `pending:${licenseId}`, {
        licenseId,
        customerId: existing.customerId,
        createdAtMs: Date.now(),
        attempts: 0,
        lastError: 'delivery not yet attempted'
      } satisfies PendingMarker)
    }
  }
  await env.LICENSE_KV.put(`event:${event.event_id}`, '1', { expirationTtl: DEDUPE_TTL_S })

  const id = licenseId
  ctx.waitUntil(
    (async () => {
      const record = await loadRecord(env, id)
      if (reused && record?.emailedAt) return
      await deliverKey(env, id)
    })()
  )
  return json({ ok: true })
}

async function deliverKey(env: Env, licenseId: string): Promise<void> {
  const record = await loadRecord(env, licenseId)
  if (!record || record.status !== 'active' || record.emailedAt) {
    await env.LICENSE_KV.delete(`pending:${licenseId}`)
    return
  }
  try {
    if (!record.email) {
      if (!record.customerId) throw new Error('No customer id on transaction')
      record.email = normalizeEmail(await lookupCustomerEmail(env, record.customerId))
      if ((await recordOp(env, licenseId, { op: 'setEmail', email: record.email })).error) {
        await env.LICENSE_KV.delete(`pending:${licenseId}`)
        return
      }
      const idx = `email:${await sha256Hex(record.email)}`
      const ids = (await getJson<string[]>(env, idx)) ?? []
      if (!ids.includes(licenseId)) await putJson(env, idx, [...ids, licenseId])
    }
    await cancelTrialReminder(env, record.email)
    await sendKeyEmail(env, record.email, [
      { key: await decryptKey(env, record.encryptedKey), tier: record.tier, maxDevices: record.maxDevices }
    ])
    await recordOp(env, licenseId, { op: 'markEmailed' })
    await env.LICENSE_KV.delete(`pending:${licenseId}`)
  } catch (e) {
    const prev = await getJson<PendingMarker>(env, `pending:${licenseId}`)
    await putJson(env, `pending:${licenseId}`, {
      licenseId,
      customerId: record.customerId,
      createdAtMs: prev?.createdAtMs ?? Date.now(),
      attempts: (prev?.attempts ?? 0) + 1,
      lastError: e instanceof Error ? e.message : String(e)
    } satisfies PendingMarker)
    log('warn', 'key_delivery_failed', { licenseId, error: e instanceof Error ? e.message : String(e) })
  }
}

async function cancelTrialReminder(env: Env, email: string): Promise<void> {
  const k = `trial:e:${await sha256Hex(normalizeEmail(email))}`
  const trial = await getJson<{ createdAt: string; expiresAt: string; reminderEmailId?: string }>(env, k)
  if (!trial?.reminderEmailId) return
  try {
    await resendFetch(env, `/emails/${encodeURIComponent(trial.reminderEmailId)}/cancel`, {})
  } catch (e) {
    log('warn', 'trial_reminder_cancel_failed', { error: e instanceof Error ? e.message : String(e) })
  }
  delete trial.reminderEmailId
  await putJson(env, k, trial)
}

async function handleAdjustment(env: Env, event: PaddleEvent): Promise<Response> {
  const adj = event.data
  const dedupeKey = `adjustment:${adj.id}:${adj.status}`
  if (await env.LICENSE_KV.get(dedupeKey)) return json({ ok: true, duplicate: true })

  if (adj.transaction_id && (await env.LICENSE_KV.get(`txn-ignored:${adj.transaction_id}`))) {
    await env.LICENSE_KV.put(dedupeKey, '1', { expirationTtl: DEDUPE_TTL_S })
    return json({ ok: true, ignored: 'unknown_price' })
  }
  const licenseId = adj.transaction_id ? await env.LICENSE_KV.get(`txn:${adj.transaction_id}`) : null
  const record = licenseId ? await loadRecord(env, licenseId) : null
  if (!record) {
    log('warn', 'adjustment_for_unknown_txn', { adjustmentId: adj.id, txn: adj.transaction_id })
    if (adj.transaction_id) return json({ error: 'TXN_NOT_RECORDED' }, 503)
  } else {
    const items: any[] = Array.isArray(adj.items) ? adj.items : []
    if (adj.action === 'chargeback' || (adj.action === 'refund' && adj.status === 'approved' && items.length > 0 && items.every((i) => i.type === 'full'))) {
      await recordOp(env, record.licenseId, { op: 'setStatus', status: 'revoked' })
      log('info', 'key_revoked', { licenseId: record.licenseId, action: adj.action })
    } else if (adj.action === 'chargeback_reverse') {
      await recordOp(env, record.licenseId, { op: 'setStatus', status: 'active' })
      log('info', 'key_restored', { licenseId: record.licenseId })
    } else if (adj.action === 'refund' && items.some((i) => i.type === 'partial')) {
      log('warn', 'partial_refund_logged', { licenseId: record.licenseId, adjustmentId: adj.id })
    }
  }
  await env.LICENSE_KV.put(dedupeKey, '1', { expirationTtl: DEDUPE_TTL_S })
  return json({ ok: true })
}

async function handleSubscriptionEvent(env: Env, event: PaddleEvent): Promise<Response> {
  if (await env.LICENSE_KV.get(`event:${event.event_id}`)) return json({ ok: true, duplicate: true })
  const data = event.data
  const subId = typeof data.id === 'string' ? data.id : ''
  const licenseId = subId ? await env.LICENSE_KV.get(`sub:${subId}`) : null
  if (!licenseId) {
    await env.LICENSE_KV.put(`event:${event.event_id}`, '1', { expirationTtl: DEDUPE_TTL_S })
    return json({ ok: true, ignored: 'unknown_subscription' })
  }
  const subStatus = typeof data.status === 'string' ? data.status : ''
  if (subStatus === 'active' || subStatus === 'trialing') {
    await recordOp(env, licenseId, { op: 'setStatus', status: 'active' })
    const endsAt = typeof data.current_billing_period?.ends_at === 'string' ? data.current_billing_period.ends_at.slice(0, 10) : null
    if (endsAt) await recordOp(env, licenseId, { op: 'setUpdatesUntil', updatesUntil: endsAt })
  } else if (subStatus === 'canceled' || subStatus === 'paused' || subStatus === 'past_due') {
    await recordOp(env, licenseId, { op: 'setStatus', status: 'revoked' })
    log('info', 'subscription_revoked', { licenseId, subId, subStatus })
  }
  await env.LICENSE_KV.put(`event:${event.event_id}`, '1', { expirationTtl: DEDUPE_TTL_S })
  return json({ ok: true })
}

async function handleWebhook(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (declaredTooLarge(req, 1_000_000)) return json({ error: 'PAYLOAD_TOO_LARGE' }, 413)
  const raw = await req.text()
  if (raw.length > 1_000_000 || !(await verifyPaddleSignature(env, req.headers.get('paddle-signature'), raw))) {
    return json({ error: 'INVALID_SIGNATURE' }, 401)
  }
  let event: PaddleEvent
  try {
    event = JSON.parse(raw)
  } catch {
    return json({ error: 'BAD_JSON' }, 400)
  }
  if (event.event_type === 'transaction.completed') {
    if (await env.LICENSE_KV.get(`event:${event.event_id}`)) return json({ ok: true, duplicate: true })
    return handleTransactionCompleted(env, ctx, event)
  }
  if (
    event.event_type === 'subscription.created' ||
    event.event_type === 'subscription.activated' ||
    event.event_type === 'subscription.updated' ||
    event.event_type === 'subscription.paused' ||
    event.event_type === 'subscription.canceled'
  ) {
    return handleSubscriptionEvent(env, event)
  }
  if (event.event_type === 'adjustment.created' || event.event_type === 'adjustment.updated') {
    return handleAdjustment(env, event)
  }
  return json({ ok: true, ignored: event.event_type })
}

async function handleTrialStart(req: Request, env: Env): Promise<Response> {
  if (!(await rateLimit(env, 'trial', clientIp(req), 10, 3600))) return json({ error: 'RATE_LIMITED' }, 429)
  const body = await readJsonBody(req)
  const email = typeof body?.email === 'string' ? normalizeEmail(body.email) : ''
  const machineHash = typeof body?.machineHash === 'string' ? body.machineHash : ''
  if (!EMAIL_RE.test(email) || email.length > 254 || !HEX64.test(machineHash)) return json({ error: 'BAD_REQUEST' }, 400)

  const machineKey = `trial:m:${machineHash}`
  const emailHash = await sha256Hex(email)
  const emailKey = `trial:e:${emailHash}`
  const existingMachine = await getJson<{ createdAt: string; expiresAt: string; emailHash?: string }>(env, machineKey)
  if (existingMachine && existingMachine.emailHash === emailHash && (await env.LICENSE_KV.get(emailKey))) {
    const token = await signToken(env, { type: 'trial', tier: 'trial', machineHash, issuedAt: existingMachine.createdAt, expiresAt: existingMachine.expiresAt })
    return json({ token, expiresAt: existingMachine.expiresAt })
  }
  if (existingMachine || (await env.LICENSE_KV.get(emailKey))) {
    return json({ error: 'TRIAL_ALREADY_USED' }, 409)
  }
  const now = Date.now()
  const createdAt = new Date(now).toISOString()
  const expiresAt = new Date(now + TRIAL_DAYS * DAY_MS).toISOString()
  const trial: { createdAt: string; expiresAt: string; reminderEmailId?: string } = { createdAt, expiresAt }
  const token = await signToken(env, { type: 'trial', tier: 'trial', machineHash, issuedAt: createdAt, expiresAt })
  await putJson(env, machineKey, { createdAt, expiresAt, emailHash })
  await putJson(env, emailKey, trial)

  try {
    if (!(await rateLimit(env, 'trial-reminder', 'global', TRIAL_REMINDER_DAILY_CAP, 86400))) {
      log('warn', 'trial_reminder_daily_cap_reached')
      return json({ token, expiresAt })
    }
    const sent = await resendFetch(env, '/emails', {
      from: env.EMAIL_FROM,
      to: [email],
      subject: 'Your Ferry Pro trial ends in 2 days',
      text: 'Your 7-day Ferry Pro trial ends in about two days. Ferry keeps working on the Free plan afterwards.\n\nBuy Ferry Pro: https://ferryssh.com/#pricing\n\nYou get this single reminder because you opted in when starting the trial. To stop it, reply "unsubscribe".',
      scheduled_at: new Date(now + TRIAL_REMINDER_DAY * DAY_MS).toISOString(),
      headers: { 'List-Unsubscribe': `<${SUPPORT_UNSUBSCRIBE}>` }
    })
    if (typeof sent.id === 'string') {
      trial.reminderEmailId = sent.id
      await putJson(env, emailKey, trial)
    }
  } catch (e) {
    log('warn', 'trial_reminder_schedule_failed', { error: e instanceof Error ? e.message : String(e) })
  }

  return json({ token, expiresAt })
}

async function handleActivate(req: Request, env: Env): Promise<Response> {
  if (!(await rateLimit(env, 'activate', clientIp(req), 20, 600))) return json({ error: 'RATE_LIMITED' }, 429)
  const body = await readJsonBody(req)
  const licenseKey = typeof body?.licenseKey === 'string' ? body.licenseKey.trim().toUpperCase() : ''
  const machineHash = typeof body?.machineHash === 'string' ? body.machineHash : ''
  const deviceLabel = typeof body?.deviceLabel === 'string' ? body.deviceLabel.slice(0, 64) : ''
  if (!KEY_RE.test(licenseKey) || !HEX64.test(machineHash)) return json({ error: 'BAD_REQUEST' }, 400)

  const licenseId = await sha256Hex(licenseKey)
  const result = await recordOp(env, licenseId, { op: 'activate', machineHash, deviceLabel })
  if (result.error === 'NOT_FOUND' || !result.record) return json({ error: 'NOT_FOUND' }, 404)
  if (result.error) return json({ error: result.error }, 403)
  const { record, activation } = result as { record: KeyRecord; activation: Activation }
  const token = await signToken(env, {
    type: 'pro',
    tier: record.tier,
    machineHash,
    issuedAt: new Date().toISOString(),
    updatesUntil: record.updatesUntil,
    licenseId,
    activationId: activation.activationId
  })
  return json({ token, activationId: activation.activationId, maskedKey: record.maskedKey, tier: record.tier, updatesUntil: record.updatesUntil })
}

async function handleDeactivate(req: Request, env: Env): Promise<Response> {
  if (!(await rateLimit(env, 'deactivate', clientIp(req), 20, 600))) return json({ error: 'RATE_LIMITED' }, 429)
  const body = await readJsonBody(req)
  const payload = typeof body?.token === 'string' ? await verifyOwnToken(env, body.token) : null
  if (!payload || payload.type !== 'pro' || typeof payload.licenseId !== 'string' || typeof payload.activationId !== 'string') {
    return json({ error: 'BAD_TOKEN' }, 400)
  }
  await recordOp(env, payload.licenseId, { op: 'deactivate', activationId: payload.activationId })
  return json({ ok: true })
}

async function handleValidate(req: Request, env: Env): Promise<Response> {
  if (!(await rateLimit(env, 'validate', clientIp(req), 30, 600))) return json({ error: 'RATE_LIMITED' }, 429)
  const body = await readJsonBody(req)
  const payload = typeof body?.token === 'string' ? await verifyOwnToken(env, body.token) : null
  if (!payload || payload.type !== 'pro' || typeof payload.licenseId !== 'string') return json({ error: 'BAD_TOKEN' }, 400)
  const record = await loadRecord(env, payload.licenseId)
  if (!record) return json({ ok: true })
  if (record.status !== 'active') return json({ error: 'REVOKED' }, 403)
  if (typeof payload.activationId === 'string' && !record.activations.some((a) => a.activationId === payload.activationId)) {
    return json({ error: 'DEACTIVATED' }, 403)
  }
  return json({ ok: true })
}

function corsHeaders(env: Env): Record<string, string> {
  return {
    'access-control-allow-origin': env.RESEND_ORIGIN_ALLOW,
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    vary: 'Origin'
  }
}

async function handleResend(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const cors = corsHeaders(env)
  if (req.method === 'OPTIONS') {
    return req.headers.get('origin') === env.RESEND_ORIGIN_ALLOW ? new Response(null, { status: 204, headers: cors }) : new Response(null, { status: 403 })
  }
  const origin = req.headers.get('origin')
  if (origin && origin !== env.RESEND_ORIGIN_ALLOW) return json({ error: 'FORBIDDEN_ORIGIN' }, 403)
  const body = await readJsonBody(req)
  const email = typeof body?.email === 'string' ? normalizeEmail(body.email) : ''
  if (!EMAIL_RE.test(email) || email.length > 254) return json({ error: 'BAD_REQUEST' }, 400, cors)
  const emailHash = await sha256Hex(email)
  if (!(await rateLimit(env, 'resend-ip', clientIp(req), 5, 3600)) || !(await rateLimit(env, 'resend-email', emailHash, 3, 3600))) {
    return json({ error: 'RATE_LIMITED' }, 429, cors)
  }
  ctx.waitUntil(
    (async () => {
      const ids = (await getJson<string[]>(env, `email:${emailHash}`)) ?? []
      const keys: { key: string; tier: string; maxDevices: number }[] = []
      for (const id of ids) {
        const r = await loadRecord(env, id)
        if (r?.status === 'active') keys.push({ key: await decryptKey(env, r.encryptedKey), tier: r.tier, maxDevices: r.maxDevices })
      }
      if (keys.length) await sendKeyEmail(env, email, keys)
    })().catch((e) => log('warn', 'resend_failed', { error: e instanceof Error ? e.message : String(e) }))
  )
  return json({ ok: true }, 200, cors)
}

async function handleAdminReset(req: Request, env: Env): Promise<Response> {
  const auth = req.headers.get('authorization') ?? ''
  if (!env.ADMIN_API_SECRET || !safeEqual(auth, `Bearer ${env.ADMIN_API_SECRET}`)) return json({ error: 'UNAUTHORIZED' }, 401)
  const body = await readJsonBody(req)
  if (!body) return json({ error: 'BAD_REQUEST' }, 400)
  let licenseId = typeof body.licenseId === 'string' ? body.licenseId : null
  if (!licenseId && typeof body.txnId === 'string') licenseId = await env.LICENSE_KV.get(`txn:${body.txnId}`)
  if (
    body.maxDevices !== undefined &&
    (typeof body.maxDevices !== 'number' || !Number.isInteger(body.maxDevices) || body.maxDevices < 1 || body.maxDevices > 3000)
  ) {
    return json({ error: 'BAD_MAX_DEVICES' }, 400)
  }
  const result = licenseId
    ? await recordOp(env, licenseId, {
        op: 'admin',
        resetActivations: body.resetActivations === true,
        resendKey: body.resendKey === true,
        maxDevices: body.maxDevices as number | undefined
      })
    : null
  const record = result?.record
  if (!record) return json({ error: 'NOT_FOUND' }, 404)
  let emailed: boolean | undefined
  if (body.resendKey === true) {
    await deliverKey(env, record.licenseId)
    emailed = Boolean((await loadRecord(env, record.licenseId))?.emailedAt)
  }
  return json({ ok: true, licenseId: record.licenseId, activations: record.activations.length, maxDevices: record.maxDevices, ...(emailed === undefined ? {} : { emailed }) })
}

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const { pathname } = new URL(req.url)
  if (pathname === '/health' && req.method === 'GET') return json({ ok: true })
  if (pathname === '/license/resend' && (req.method === 'POST' || req.method === 'OPTIONS')) return handleResend(req, env, ctx)
  if (req.method !== 'POST') return json({ error: 'NOT_FOUND' }, 404)
  switch (pathname) {
    case '/paddle/webhook':
      return handleWebhook(req, env, ctx)
    case '/trial/start':
      return handleTrialStart(req, env)
    case '/license/activate':
      return handleActivate(req, env)
    case '/license/deactivate':
      return handleDeactivate(req, env)
    case '/license/validate':
      return handleValidate(req, env)
    case '/admin/reset-devices':
      return handleAdminReset(req, env)
    default:
      return json({ error: 'NOT_FOUND' }, 404)
  }
}

export async function runPendingRetry(env: Env): Promise<void> {
  let cursor: string | undefined
  do {
    const page = await env.LICENSE_KV.list({ prefix: 'pending:', cursor })
    for (const { name } of page.keys) {
      const marker = await getJson<PendingMarker>(env, name)
      if (!marker) continue
      if (Date.now() - marker.createdAtMs > PENDING_GIVE_UP_MS) {
        log('error', 'key_delivery_gave_up', { licenseId: marker.licenseId, attempts: marker.attempts, lastError: marker.lastError })
        await env.LICENSE_KV.delete(name)
        continue
      }
      await deliverKey(env, marker.licenseId)
    }
    cursor = page.list_complete ? undefined : page.cursor
  } while (cursor)
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return await route(req, env, ctx)
    } catch (e) {
      log('error', 'unhandled', { error: e instanceof Error ? e.message : String(e) })
      return json({ error: 'INTERNAL' }, 500)
    }
  },
  async scheduled(_controller: unknown, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runPendingRetry(env))
  }
}
